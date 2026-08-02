import * as vscode from 'vscode';
import type {
  Explanation,
  ExplanationCandidate,
  ExplanationProvider,
  ExplanationRequest,
} from '../core/types';
import { isChineseLanguage } from '../core/labels';
import { redactPotentialSecrets } from './privacy';

const apiKeySecret = 'codetta.openaiCompatible.apiKey';

export class LocalExplanationProvider implements ExplanationProvider {
  readonly id = 'local';
  readonly label = 'Local Preview';

  async explain(request: ExplanationRequest): Promise<readonly Explanation[]> {
    const useChinese = isChineseLanguage(request.targetLanguage);
    return request.candidates.map((candidate) => ({
      id: candidate.id,
      line: candidate.line,
      endLine: candidate.endLine,
      category: candidate.category,
      kind: candidate.kind,
      summary: useChinese ? candidate.summary.zh : candidate.summary.en,
      detail: useChinese ? candidate.detail.zh : candidate.detail.en,
      evidence: candidate.evidence,
      confidence: 'high',
      warning: candidate.warning,
      source: 'local',
    }));
  }

  async testConnection(): Promise<void> {
    return Promise.resolve();
  }
}

export interface OpenAICompatibleSettings {
  readonly baseUrl: string;
  readonly model: string;
  readonly timeoutMs: number;
}

export class OpenAICompatibleProvider implements ExplanationProvider {
  readonly id = 'openai-compatible';
  readonly label = 'OpenAI-compatible';

  constructor(
    private readonly secrets: vscode.SecretStorage,
    private readonly settings: () => OpenAICompatibleSettings,
  ) {}

  async hasApiKey(): Promise<boolean> {
    return Boolean(await this.secrets.get(apiKeySecret));
  }

  async storeApiKey(value: string): Promise<void> {
    const trimmed = value.trim();
    if (!trimmed) {
      throw new ProviderError('API Key 不能为空。');
    }
    await this.secrets.store(apiKeySecret, trimmed);
  }

  async deleteApiKey(): Promise<void> {
    await this.secrets.delete(apiKeySecret);
  }

  async explain(request: ExplanationRequest, signal?: AbortSignal): Promise<readonly Explanation[]> {
    const key = await this.requireKey();
    const settings = this.validateSettings();
    const body = {
      model: settings.model,
      temperature: 0.15,
      max_tokens: Math.max(500, Math.min(2600, request.candidates.length * 190)),
      messages: [
        { role: 'system', content: systemPrompt(request.targetLanguage, request.level) },
        { role: 'user', content: userPrompt(request) },
      ],
    };
    const payload = await this.postJson(chatCompletionsUrl(settings.baseUrl), key, body, settings.timeoutMs, signal);
    const content = readResponseText(payload);
    return parseExplanations(content, request.candidates);
  }

  async testConnection(signal?: AbortSignal): Promise<void> {
    const key = await this.requireKey();
    const settings = this.validateSettings();
    const body = {
      model: settings.model,
      temperature: 0,
      max_tokens: 8,
      messages: [
        { role: 'system', content: 'Reply with exactly: OK' },
        { role: 'user', content: 'Connection test.' },
      ],
    };
    await this.postJson(chatCompletionsUrl(settings.baseUrl), key, body, settings.timeoutMs, signal);
  }

  private async requireKey(): Promise<string> {
    const key = await this.secrets.get(apiKeySecret);
    if (!key) {
      throw new ProviderError('尚未配置 API Key。请运行“Codetta: Configure AI Provider”。');
    }
    return key;
  }

  private validateSettings(): OpenAICompatibleSettings {
    const settings = this.settings();
    if (!settings.model) {
      throw new ProviderError('模型 ID 不能为空。');
    }
    let url: URL;
    try {
      url = new URL(settings.baseUrl);
    } catch {
      throw new ProviderError('Provider Base URL 格式无效。');
    }
    const isLocal = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal)) {
      throw new ProviderError('远程 Provider 必须使用 HTTPS；本机 localhost 可以使用 HTTP。');
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new ProviderError('Provider URL 不应包含账号、密码、查询参数或片段。');
    }
    return settings;
  }

  private async postJson(
    url: string,
    apiKey: string,
    body: unknown,
    timeoutMs: number,
    externalSignal?: AbortSignal,
  ): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const abortFromOutside = () => controller.abort();
    externalSignal?.addEventListener('abort', abortFromOutside, { once: true });
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();
      if (!response.ok) {
        throw new ProviderError(humanizeHttpFailure(response.status, text));
      }
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new ProviderError('AI 返回了无法解析的响应。');
      }
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      if (controller.signal.aborted) {
        throw new ProviderError(externalSignal?.aborted ? 'AI 请求已取消。' : 'AI 请求超时，请稍后重试。');
      }
      throw new ProviderError(`AI 连接失败：${safeErrorMessage(error)}`);
    } finally {
      clearTimeout(timeout);
      externalSignal?.removeEventListener('abort', abortFromOutside);
    }
  }
}

export class ProviderError extends Error {
  override readonly name = 'ProviderError';
}

function systemPrompt(language: string, level: number): string {
  return [
    'You are Codetta, a quiet code-understanding layer inside an editor.',
    `Write explanations in ${language}. The reader preset is L${level}.`,
    'Explain intent and project impact before behavior, and behavior before syntax.',
    'Do not restate the code mechanically. Do not invent business reasons.',
    'When context is insufficient, explicitly hedge. Keep summary to one short sentence.',
    'One fact, one home: avoid repeating the same fact across candidates.',
    'Return only a JSON array. Each item: {"id":string,"summary":string,"detail":string,"confidence":"high"|"medium"|"low"}.',
  ].join('\n');
}

function userPrompt(request: ExplanationRequest): string {
  const candidates = request.candidates.map((candidate) => ({
    id: candidate.id,
    line: candidate.line + 1,
    category: candidate.category,
    kind: candidate.kind,
    code: redactPotentialSecrets(candidate.code),
    localHint: candidate.summary.en,
  }));
  return JSON.stringify({
    languageId: request.languageId,
    contextStartLine: request.contextStartLine + 1,
    context: redactPotentialSecrets(request.context),
    candidates,
  });
}

function parseExplanations(
  content: string,
  candidates: readonly ExplanationCandidate[],
): readonly Explanation[] {
  const clean = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(clean) as unknown;
  } catch {
    throw new ProviderError('AI 没有返回 Codetta 可识别的结构化解释。');
  }
  if (!Array.isArray(parsed)) {
    throw new ProviderError('AI 返回的数据不是解释列表。');
  }
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const result: Explanation[] = [];
  for (const item of parsed) {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.summary !== 'string') continue;
    const candidate = byId.get(item.id);
    if (!candidate) continue;
    const summary = item.summary.trim();
    if (!summary) continue;
    result.push({
      id: candidate.id,
      line: candidate.line,
      endLine: candidate.endLine,
      category: candidate.category,
      kind: candidate.kind,
      summary: summary.slice(0, 240),
      detail: typeof item.detail === 'string' && item.detail.trim()
        ? item.detail.trim().slice(0, 1200)
        : summary,
      evidence: candidate.evidence,
      confidence: item.confidence === 'high' || item.confidence === 'low' ? item.confidence : 'medium',
      warning: candidate.warning,
      source: 'ai',
    });
  }
  if (result.length === 0 && candidates.length > 0) {
    throw new ProviderError('AI 响应中没有可匹配到当前代码的解释。');
  }
  return result;
}

function chatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  return trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}/chat/completions`;
}

function readResponseText(payload: unknown): string {
  if (!isRecord(payload) || !Array.isArray(payload.choices)) {
    throw new ProviderError('AI 响应缺少 choices。');
  }
  const first = payload.choices[0];
  if (!isRecord(first) || !isRecord(first.message) || typeof first.message.content !== 'string') {
    throw new ProviderError('AI 响应缺少文本内容。');
  }
  return first.message.content;
}

function humanizeHttpFailure(status: number, rawBody: string): string {
  if (status === 401 || status === 403) return 'AI 连接失败：API Key 无效或没有模型权限。';
  if (status === 404) return 'AI 连接失败：Base URL 或模型端点不存在。';
  if (status === 408 || status === 504) return 'AI 服务超时，请稍后重试。';
  if (status === 429) return 'AI 服务当前限流或配额不足。';
  const safeBody = rawBody.replace(/[A-Za-z0-9_-]{20,}/g, '<redacted>').slice(0, 180);
  return `AI 服务返回 HTTP ${status}${safeBody ? `：${safeBody}` : '。'}`;
}

function safeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message.replace(/[A-Za-z0-9_-]{20,}/g, '<redacted>') : '未知网络错误';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
