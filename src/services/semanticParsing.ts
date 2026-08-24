import { createHash } from 'node:crypto';
import type {
  Explanation,
  ExplanationCandidate,
  ExplanationKind,
  ExplanationRequest,
  KnowledgeCategory,
} from '../core/types';
import { ProviderPayloadError } from './providerParsing';

export const knowledgeCategories: readonly KnowledgeCategory[] = [
  'syntax', 'language-semantics', 'control-flow', 'data-flow', 'api-framework',
  'side-effect', 'error-handling', 'architecture', 'domain-logic', 'project-convention',
  'performance', 'concurrency', 'correctness-risk', 'embedded', 'scientific-computing',
  'database', 'build-deployment',
];

const categorySet = new Set<string>(knowledgeCategories);
const kindSet = new Set<string>(['function', 'block', 'line']);

/**
 * Convert a model response into editor-safe, evidence-anchored explanations.
 * The model may choose new high-value locations, but it cannot invent a line,
 * file location, warning flag, category, or source excerpt outside the supplied window.
 */
export function parseSemanticExplanationResponse(
  content: string,
  request: ExplanationRequest,
): readonly Explanation[] {
  const clean = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(clean) as unknown;
  } catch {
    throw new ProviderPayloadError('AI 没有返回 Codetta 可识别的结构化解释。');
  }
  const items = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.explanations) ? parsed.explanations : undefined;
  if (!items) {
    throw new ProviderPayloadError('AI 返回的数据不是解释列表。');
  }

  const lines = request.context.split(/\r?\n/);
  const candidatesById = new Map(request.candidates.map((candidate) => [candidate.id, candidate]));
  const candidatesByLine = new Map<number, ExplanationCandidate>();
  for (const candidate of request.candidates) {
    const current = candidatesByLine.get(candidate.line);
    if (!current || candidate.warning) candidatesByLine.set(candidate.line, candidate);
  }
  const maxExplanations = Math.max(1, Math.min(160, request.maxExplanations ?? 8));
  const result: Explanation[] = [];
  const usedLines = new Set<number>();
  const usedIds = new Set<string>();

  for (const item of items) {
    if (!isRecord(item) || typeof item.summary !== 'string') continue;
    const candidate = typeof item.id === 'string' ? candidatesById.get(item.id) : undefined;
    const requestedLine = finiteInteger(item.line);
    const absoluteLine = candidate?.line ?? (requestedLine === undefined ? undefined : requestedLine - 1);
    if (absoluteLine === undefined) continue;
    const relativeLine = absoluteLine - request.contextStartLine;
    if (relativeLine < 0 || relativeLine >= lines.length) continue;
    const code = lines[relativeLine] ?? '';
    if (!code.trim()) continue;

    const rawCategory = candidate?.category ?? item.category;
    if (typeof rawCategory !== 'string' || !categorySet.has(rawCategory)) continue;
    const category = rawCategory as KnowledgeCategory;
    const rawKind = item.kind;
    const kind = candidate?.kind ?? (typeof rawKind === 'string' && kindSet.has(rawKind)
      ? rawKind as ExplanationKind
      : inferKind(code));
    const endLine = validatedEndLine(item.endLine, absoluteLine, request.contextStartLine, lines.length, candidate);
    const summary = item.summary.trim().slice(0, 240);
    if (!summary) continue;
    const detail = typeof item.detail === 'string' && item.detail.trim()
      ? item.detail.trim().slice(0, 1200)
      : summary;
    const id = candidate?.id ?? stableSemanticId(kind, category, code);
    if (usedLines.has(absoluteLine) || usedIds.has(id)) continue;

    result.push({
      id,
      line: absoluteLine,
      endLine,
      category,
      kind,
      summary,
      detail,
      evidence: candidate?.evidence ?? code.trim().slice(0, 240),
      confidence: item.confidence === 'high' || item.confidence === 'low' ? item.confidence : 'medium',
      warning: candidate?.warning,
      source: 'ai',
    });
    usedLines.add(absoluteLine);
    usedIds.add(id);
    if (result.length >= maxExplanations) break;
  }

  return result.sort((left, right) => left.line - right.line || left.id.localeCompare(right.id));
}

function validatedEndLine(
  value: unknown,
  startLine: number,
  contextStartLine: number,
  contextLineCount: number,
  candidate?: ExplanationCandidate,
): number {
  if (candidate) return candidate.endLine;
  const requested = finiteInteger(value);
  if (requested === undefined) return startLine;
  const zeroBased = requested - 1;
  const contextEnd = contextStartLine + contextLineCount - 1;
  return Math.max(startLine, Math.min(contextEnd, zeroBased));
}

function finiteInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) ? value : undefined;
}

function inferKind(code: string): ExplanationKind {
  if (/^\s*(?:export\s+)?(?:async\s+)?(?:function|class|interface|def\s+|public\s+class|private\s+|protected\s+)/.test(code)) {
    return 'function';
  }
  if (/^\s*(?:if|for|while|switch|try|catch|with)\b/.test(code)) return 'block';
  return 'line';
}

function stableSemanticId(kind: ExplanationKind, category: KnowledgeCategory, code: string): string {
  return createHash('sha1').update(`${kind}:${category}:${code.trim()}`).digest('hex').slice(0, 16);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
