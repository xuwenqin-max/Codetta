import * as vscode from 'vscode';
import type {
  Explanation,
  ExplanationProvider,
  ExplanationRequest,
  ProjectAnalysisRequest,
  ProjectOverview,
} from '../core/types';
import { redactPotentialSecrets } from './privacy';
import { parseProjectOverviewResponse, ProviderPayloadError } from './providerParsing';
import { knowledgeCategories, parseSemanticExplanationResponse } from './semanticParsing';

const openAIApiKeySecret = 'codetta.openaiCompatible.apiKey';
const anthropicApiKeySecret = 'codetta.anthropicCompatible.apiKey';

interface EditorChatModel {
  readonly id: string;
  readonly name: string;
  readonly vendor: string;
  sendRequest(messages: readonly unknown[], options: object, token: vscode.CancellationToken): Promise<{ readonly text: AsyncIterable<string> }>;
}

interface EditorLanguageModelRuntime {
  readonly lm?: { selectChatModels(selector?: object): Promise<readonly EditorChatModel[]> };
  readonly LanguageModelChatMessage?: { User(value: string): unknown };
}

export class EditorAIProvider implements ExplanationProvider {
  readonly id = 'editor-ai';
  private activeModelLabel: string | undefined;

  get label(): string {
    return this.activeModelLabel ? `Editor AI · ${this.activeModelLabel}` : 'Editor AI';
  }

  isAvailable(): boolean {
    const runtime = vscode as unknown as EditorLanguageModelRuntime;
    return Boolean(runtime.lm?.selectChatModels && runtime.LanguageModelChatMessage?.User);
  }

  async explain(request: ExplanationRequest, signal?: AbortSignal): Promise<readonly Explanation[]> {
    const content = await this.request([
      systemPrompt(request.targetLanguage, request.level, request.depth),
      userPrompt(request),
    ], signal);
    return parseExplanationResponse(content, request);
  }

  async enrichProject(request: ProjectAnalysisRequest, signal?: AbortSignal): Promise<ProjectOverview> {
    const content = await this.request([projectSystemPrompt(request.targetLanguage), projectUserPrompt(request)], signal);
    return parseProjectResponse(content, request);
  }

  async testConnection(signal?: AbortSignal): Promise<void> {
    await this.request(['Reply with exactly: OK'], signal);
  }

  private async request(prompts: readonly string[], signal?: AbortSignal): Promise<string> {
    const runtime = vscode as unknown as EditorLanguageModelRuntime;
    if (!runtime.lm || !runtime.LanguageModelChatMessage) {
      throw new ProviderError('当前编辑器没有开放可调用的 AI 模型接口；可以改用本地模式或 BYOK。');
    }
    let models: readonly EditorChatModel[];
    try {
      models = await runtime.lm.selectChatModels();
    } catch (error) {
      throw new ProviderError(`无法访问编辑器 AI：${safeErrorMessage(error)}`);
    }
    const model = models[0];
    if (!model) {
      throw new ProviderError('当前编辑器没有可供扩展使用的 AI 模型，或尚未授予模型访问权限。');
    }
    this.activeModelLabel = describeEditorModel(model);
    const cancellation = new vscode.CancellationTokenSource();
    const cancel = () => cancellation.cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      const messages = prompts.map((prompt) => runtime.LanguageModelChatMessage!.User(prompt));
      const response = await model.sendRequest(messages, {}, cancellation.token);
      let result = '';
      for await (const chunk of response.text) {
        if (signal?.aborted) throw new ProviderError('AI 请求已取消。');
        result += chunk;
      }
      if (!result.trim()) throw new ProviderError('编辑器 AI 没有返回内容。');
      return result;
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(`编辑器 AI 请求失败：${safeErrorMessage(error)}`);
    } finally {
      signal?.removeEventListener('abort', cancel);
      cancellation.dispose();
    }
  }
}

function describeEditorModel(model: EditorChatModel): string {
  const vendor = model.vendor.trim();
  const name = model.name.trim() || model.id.trim();
  if (!vendor) return name || '未命名模型';
  if (!name || name.toLowerCase().includes(vendor.toLowerCase())) return name || vendor;
  return `${vendor} · ${name}`;
}

export interface OpenAICompatibleSettings {
  readonly baseUrl: string;
  readonly model: string;
  readonly timeoutMs: number;
}

export class OpenAICompatibleProvider implements ExplanationProvider {
  readonly id = 'openai-compatible';

  get label(): string {
    return `BYOK · ${this.settings().model || 'OpenAI-compatible'}`;
  }

  constructor(
    private readonly secrets: vscode.SecretStorage,
    private readonly settings: () => OpenAICompatibleSettings,
  ) {}

  async hasApiKey(): Promise<boolean> {
    return Boolean(await this.secrets.get(openAIApiKeySecret));
  }

  async storeApiKey(value: string): Promise<void> {
    const trimmed = value.trim();
    if (!trimmed) {
      throw new ProviderError('API Key 不能为空。');
    }
    await this.secrets.store(openAIApiKeySecret, trimmed);
  }

  async deleteApiKey(): Promise<void> {
    await this.secrets.delete(openAIApiKeySecret);
  }

  async explain(request: ExplanationRequest, signal?: AbortSignal): Promise<readonly Explanation[]> {
    const key = await this.requireKey();
    const settings = this.validateSettings();
    const body = {
      model: settings.model,
      temperature: 0.15,
      max_tokens: Math.max(900, Math.min(24000, (request.maxExplanations ?? 8) * 180)),
      messages: [
        { role: 'system', content: systemPrompt(request.targetLanguage, request.level, request.depth) },
        { role: 'user', content: userPrompt(request) },
      ],
    };
    const payload = await this.postJson(chatCompletionsUrl(settings.baseUrl), key, body, settings.timeoutMs, signal);
    const content = readResponseText(payload);
    return parseExplanationResponse(content, request);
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

  async enrichProject(request: ProjectAnalysisRequest, signal?: AbortSignal): Promise<ProjectOverview> {
    const key = await this.requireKey();
    const settings = this.validateSettings();
    const body = {
      model: settings.model,
      temperature: 0.1,
      max_tokens: 9000,
      messages: [
        { role: 'system', content: projectSystemPrompt(request.targetLanguage) },
        { role: 'user', content: projectUserPrompt(request) },
      ],
    };
    const payload = await this.postJson(chatCompletionsUrl(settings.baseUrl), key, body, settings.timeoutMs, signal);
    return parseProjectResponse(readResponseText(payload), request);
  }

  private async requireKey(): Promise<string> {
    const key = await this.secrets.get(openAIApiKeySecret);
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
    validateBaseUrl(settings.baseUrl);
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

export interface AnthropicCompatibleSettings {
  readonly baseUrl: string;
  readonly model: string;
  readonly timeoutMs: number;
}

export class AnthropicCompatibleProvider implements ExplanationProvider {
  readonly id = 'anthropic-compatible';

  get label(): string {
    return `Claude · ${this.settings().model || 'Anthropic-compatible'}`;
  }

  constructor(
    private readonly secrets: vscode.SecretStorage,
    private readonly settings: () => AnthropicCompatibleSettings,
  ) {}

  async hasApiKey(): Promise<boolean> {
    return Boolean(await this.secrets.get(anthropicApiKeySecret));
  }

  async storeApiKey(value: string): Promise<void> {
    const trimmed = value.trim();
    if (!trimmed) throw new ProviderError('API Key 不能为空。');
    await this.secrets.store(anthropicApiKeySecret, trimmed);
  }

  async deleteApiKey(): Promise<void> {
    await this.secrets.delete(anthropicApiKeySecret);
  }

  async explain(request: ExplanationRequest, signal?: AbortSignal): Promise<readonly Explanation[]> {
    const settings = this.validateSettings();
    const payload = await this.request({
      model: settings.model,
      max_tokens: Math.max(900, Math.min(24000, (request.maxExplanations ?? 8) * 180)),
      temperature: 0.15,
      system: systemPrompt(request.targetLanguage, request.level, request.depth),
      messages: [{ role: 'user', content: userPrompt(request) }],
    }, settings, signal);
    return parseExplanationResponse(readAnthropicResponseText(payload), request);
  }

  async testConnection(signal?: AbortSignal): Promise<void> {
    const settings = this.validateSettings();
    await this.request({
      model: settings.model,
      max_tokens: 8,
      temperature: 0,
      system: 'Reply with exactly: OK',
      messages: [{ role: 'user', content: 'Connection test.' }],
    }, settings, signal);
  }

  async enrichProject(request: ProjectAnalysisRequest, signal?: AbortSignal): Promise<ProjectOverview> {
    const settings = this.validateSettings();
    const payload = await this.request({
      model: settings.model,
      max_tokens: 9000,
      temperature: 0.1,
      system: projectSystemPrompt(request.targetLanguage),
      messages: [{ role: 'user', content: projectUserPrompt(request) }],
    }, settings, signal);
    return parseProjectResponse(readAnthropicResponseText(payload), request);
  }

  private async request(body: unknown, settings: AnthropicCompatibleSettings, signal?: AbortSignal): Promise<unknown> {
    const key = await this.requireKey();
    return this.postJson(anthropicMessagesUrl(settings.baseUrl), key, body, settings.timeoutMs, signal);
  }

  private async requireKey(): Promise<string> {
    const key = await this.secrets.get(anthropicApiKeySecret);
    if (!key) throw new ProviderError('尚未配置 Claude / Anthropic API Key。请运行“Codetta: Configure AI Provider”。');
    return key;
  }

  private validateSettings(): AnthropicCompatibleSettings {
    const settings = this.settings();
    if (!settings.model) throw new ProviderError('模型 ID 不能为空。');
    validateBaseUrl(settings.baseUrl);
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
          'anthropic-version': '2023-06-01',
          'x-api-key': apiKey,
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();
      if (!response.ok) throw new ProviderError(humanizeHttpFailure(response.status, text));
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

function systemPrompt(language: string, level: number, depth: number): string {
  return [
    'You are Codetta, a quiet code-understanding layer inside an editor.',
    `Write explanations in ${language}. The reader preset is L${level}; requested depth is D${depth}.`,
    'Your job is to reduce the reader\'s work of building a project mental model, not to translate syntax.',
    'Rank information in this exact order: intent, project/data impact, reason, runtime behavior, syntax.',
    'Prefer function or block purpose, domain rules, data flow, module boundaries, side effects, hidden constraints, and why the next step depends on this code.',
    'Only explain framework or language mechanics when they materially change project behavior.',
    'Do not mechanically restate names or operations. Do not invent business reasons, callers, files, or effects not supported by the supplied context.',
    'When context is insufficient, say so explicitly or use cautious wording. Keep summary to one short sentence; make detail 1-3 short concrete sentences.',
    'One fact, one home: avoid repeating the same fact across candidates.',
    level === 5
      ? 'L5 is exhaustive teaching mode. Return exactly one clear explanation for every supplied localStructuralSignal, in source order. Explain each meaningful statement separately; do not collapse a block into one vague summary.'
      : 'Choose the few locations that most help a newcomer understand what this code is doing. Do not produce one explanation per line.',
    level === 5
      ? 'For L5, each summary must say in plain concrete language what this exact statement does now, what data it reads or changes, and why the next code depends on it. Avoid abstract phrases such as "handles logic" or "manages state" unless immediately made concrete.'
      : 'Use concrete language and avoid vague phrases.',
    `Allowed categories: ${knowledgeCategories.join(', ')}. Allowed kinds: function, block, line.`,
    'Line numbers must come from the supplied numbered context. Never create a location outside it.',
    'Return only JSON: {"explanations":[{"line":number,"endLine":number optional,"category":string,"kind":string,"summary":string,"detail":string,"confidence":"high"|"medium"|"low"}]}.',
  ].join('\n');
}

function projectSystemPrompt(language: string): string {
  return [
    'You are Codetta, producing a compact evidence-backed map of an unfamiliar software project.',
    `Write user-facing text in ${language}.`,
    'Use only the supplied evidence. Never invent a file, line, command, dependency, or business purpose.',
    'Mark every inference that is not directly proven as uncertain.',
    'Return only one JSON object with keys: summary, coreFlow, modules, commands, keyParameters, uncertainties, fileSummaries.',
    'coreFlow and keyParameters items: {"relativePath":string,"line":number optional,"reason":string}.',
    'modules items: {"name":string,"responsibility":string,"evidence":[same link shape]}.',
    'commands items: {"label":string,"command":string,"evidence":same link shape optional}.',
    'fileSummaries items: {"relativePath":string,"summary":string,"detail":string}. Write one concrete single-line summary and one evidence-backed hover detail for every supplied evidence file.',
    'Keep it scannable: at most 6 flow steps, 8 modules, 6 commands, 8 parameters and 6 uncertainties.',
  ].join('\n');
}

function userPrompt(request: ExplanationRequest): string {
  const localSignals = request.candidates.map((candidate) => ({
    id: candidate.id,
    line: candidate.line + 1,
    category: candidate.category,
    kind: candidate.kind,
    code: redactPotentialSecrets(candidate.code),
    structuralHint: candidate.summary.en,
    warning: candidate.warning ?? false,
  }));
  const contextLines = request.context.split(/\r?\n/).map((code, index) => ({
    line: request.contextStartLine + index + 1,
    code: redactPotentialSecrets(code),
  }));
  return JSON.stringify({
    languageId: request.languageId,
    fileName: safeFileName(request.documentUri),
    mode: request.mode,
    maxExplanations: request.maxExplanations ?? 8,
    numberedContext: contextLines,
    localStructuralSignals: localSignals,
    readerPreferences: {
      adjustments: request.categoryAdjustments ?? {},
      alwaysExplain: request.alwaysCategories ?? [],
      neverExplain: request.suppressedCategories ?? [],
    },
    projectContext: request.projectContext ? compactProjectContext(request.projectContext) : undefined,
  });
}

function projectUserPrompt(request: ProjectAnalysisRequest): string {
  return JSON.stringify({
    projectType: request.projectType,
    localOverview: request.localOverview,
    evidence: request.evidence.map((item) => ({
      relativePath: item.relativePath,
      line: item.line,
      reason: item.reason,
      excerpt: item.excerpt ? redactPotentialSecrets(item.excerpt) : undefined,
    })),
  });
}

function parseExplanationResponse(content: string, request: ExplanationRequest): readonly Explanation[] {
  try {
    return parseSemanticExplanationResponse(content, request);
  } catch (error) {
    if (error instanceof ProviderPayloadError) throw new ProviderError(error.message);
    throw error;
  }
}

function parseProjectResponse(content: string, request: ProjectAnalysisRequest): ProjectOverview {
  try {
    return parseProjectOverviewResponse(content, request);
  } catch (error) {
    if (error instanceof ProviderPayloadError) throw new ProviderError(error.message);
    throw error;
  }
}

function chatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  return trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}/chat/completions`;
}

function anthropicMessagesUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  return trimmed.endsWith('/v1/messages') ? trimmed : `${trimmed}/v1/messages`;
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

function readAnthropicResponseText(payload: unknown): string {
  if (!isRecord(payload) || !Array.isArray(payload.content)) {
    throw new ProviderError('Claude 响应缺少 content。');
  }
  const text = payload.content
    .filter((item): item is Record<string, unknown> => isRecord(item) && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text as string)
    .join('');
  if (!text.trim()) throw new ProviderError('Claude 响应缺少文本内容。');
  return text;
}

function validateBaseUrl(baseUrl: string): void {
  let url: URL;
  try {
    url = new URL(baseUrl);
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

function safeFileName(documentUri: string): string {
  const normalized = documentUri.replace(/\\/g, '/').replace(/\?.*$/, '').replace(/#.*$/, '');
  const name = normalized.split('/').pop();
  try {
    return decodeURIComponent(name || 'current-file');
  } catch {
    return name || 'current-file';
  }
}

function compactProjectContext(project: ProjectOverview): object {
  const clean = (value: string) => redactPotentialSecrets(value).slice(0, 400);
  return {
    projectType: clean(project.projectType),
    summary: clean(project.summary),
    entryPoints: project.entryPoints.slice(0, 5).map((item) => ({ relativePath: item.relativePath, reason: clean(item.reason) })),
    readingPath: project.readingPath.slice(0, 8).map((item) => ({ relativePath: item.relativePath, reason: clean(item.reason) })),
    coreFlow: project.coreFlow.slice(0, 6).map((item) => ({ relativePath: item.relativePath, reason: clean(item.reason) })),
    modules: project.modules.slice(0, 8).map((item) => ({ name: clean(item.name), responsibility: clean(item.responsibility) })),
    uncertainties: project.uncertainties.slice(0, 6).map(clean),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
