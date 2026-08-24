import type { ProjectAnalysisRequest, ProjectFileSummary, ProjectLink, ProjectModule, ProjectOverview } from '../core/types';

export class ProviderPayloadError extends Error {
  override readonly name = 'ProviderPayloadError';
}

export function parseProjectOverviewResponse(content: string, request: ProjectAnalysisRequest): ProjectOverview {
  const clean = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(clean) as unknown;
  } catch {
    throw new ProviderPayloadError('AI 没有返回 Codetta 可识别的项目速览。');
  }
  if (!isRecord(parsed)) throw new ProviderPayloadError('AI 返回的项目速览格式无效。');
  const allowedPaths = new Set([
    ...request.evidence.map((item) => item.relativePath),
    ...request.localOverview.entryPoints.map((item) => item.relativePath),
    ...request.localOverview.readingPath.map((item) => item.relativePath),
  ]);
  const coreFlow = parseLinks(parsed.coreFlow, allowedPaths, 6);
  const keyParameters = parseLinks(parsed.keyParameters, allowedPaths, 8);
  const modules = parseModules(parsed.modules, allowedPaths);
  const commands = parseCommands(parsed.commands, allowedPaths, request);
  const uncertainties = parseStrings(parsed.uncertainties, 6);
  const fileSummaries = parseFileSummaries(parsed.fileSummaries, allowedPaths);
  const summary = typeof parsed.summary === 'string' && parsed.summary.trim()
    ? parsed.summary.trim().slice(0, 600)
    : request.localOverview.summary;
  return {
    ...request.localOverview,
    summary,
    coreFlow: coreFlow.length ? coreFlow : request.localOverview.coreFlow,
    modules: modules.length ? modules : request.localOverview.modules,
    commands: commands.length ? commands : request.localOverview.commands,
    keyParameters: keyParameters.length ? keyParameters : request.localOverview.keyParameters,
    uncertainties: [...new Set([...uncertainties, ...request.localOverview.uncertainties])].slice(0, 8),
    generatedAt: Date.now(),
    source: 'ai',
    providerLabel: 'AI',
    fileSummaries: fileSummaries.length ? fileSummaries : request.localOverview.fileSummaries,
  };
}

function parseFileSummaries(value: unknown, allowedPaths: ReadonlySet<string>): ProjectFileSummary[] {
  if (!Array.isArray(value)) return [];
  const result: ProjectFileSummary[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.relativePath !== 'string'
      || typeof item.summary !== 'string' || typeof item.detail !== 'string') continue;
    if (!allowedPaths.has(item.relativePath)) continue;
    const summary = item.summary.trim().replace(/\s+/g, ' ').slice(0, 90);
    const detail = item.detail.trim().slice(0, 600);
    if (!summary || !detail) continue;
    result.push({ relativePath: item.relativePath, summary, detail });
    if (result.length >= 72) break;
  }
  return result;
}

function parseLinks(value: unknown, allowedPaths: ReadonlySet<string>, limit: number): ProjectLink[] {
  if (!Array.isArray(value)) return [];
  const result: ProjectLink[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.relativePath !== 'string' || typeof item.reason !== 'string') continue;
    if (!allowedPaths.has(item.relativePath)) continue;
    const line = typeof item.line === 'number' && Number.isInteger(item.line) && item.line > 0 ? item.line : undefined;
    result.push({ relativePath: item.relativePath, reason: item.reason.trim().slice(0, 320), line });
    if (result.length >= limit) break;
  }
  return result;
}

function parseModules(value: unknown, allowedPaths: ReadonlySet<string>): ProjectModule[] {
  if (!Array.isArray(value)) return [];
  const result: ProjectModule[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.name !== 'string' || typeof item.responsibility !== 'string') continue;
    const evidence = parseLinks(item.evidence, allowedPaths, 4);
    if (!evidence.length) continue;
    result.push({ name: item.name.trim().slice(0, 100), responsibility: item.responsibility.trim().slice(0, 360), evidence });
    if (result.length >= 8) break;
  }
  return result;
}

function parseCommands(
  value: unknown,
  allowedPaths: ReadonlySet<string>,
  request: ProjectAnalysisRequest,
): ProjectOverview['commands'] {
  if (!Array.isArray(value)) return [];
  const result: Array<ProjectOverview['commands'][number]> = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.label !== 'string' || typeof item.command !== 'string') continue;
    const evidence = parseLinks(item.evidence ? [item.evidence] : [], allowedPaths, 1)[0];
    if (!evidence) continue;
    const command = item.command.trim().slice(0, 240);
    const locallyKnown = request.localOverview.commands.some((known) => known.command === command);
    const supportedByExcerpt = request.evidence.some((known) => known.relativePath === evidence.relativePath && known.excerpt?.includes(command));
    if (!locallyKnown && !supportedByExcerpt) continue;
    result.push({ label: item.label.trim().slice(0, 120), command, evidence });
    if (result.length >= 6) break;
  }
  return result;
}

function parseStrings(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
    .map((item) => item.trim().slice(0, 360)).slice(0, limit);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
