import * as vscode from 'vscode';
import type {
  Explanation,
  ExplanationCandidate,
  ExplanationProvider,
  KnowledgeCategory,
  ProjectOverview,
} from '../core/types';
import { analyzeText, createInstantCandidate, isL5ExplainableLine } from './analyzer';
import { ExplanationRenderer } from './renderer';
import { ExplanationCache } from '../services/cache';
import { readConfiguration, workspaceIdentity } from '../services/configuration';
import { PreferenceStore, type PreferenceContext } from '../services/preferences';
import { canExplainInline, canSendToExternalProvider } from '../services/privacy';
import { ProviderError } from '../services/providers';
import { LocalExplanationProvider } from '../services/localProvider';
import { FilePolicyStore } from '../services/filePolicy';

interface RefreshOptions {
  readonly manual?: boolean;
  readonly forceProvider?: boolean;
  readonly lineRange?: vscode.Range;
}

export type ReaderState = 'idle' | 'analyzing' | 'ready' | 'disabled' | 'unavailable';

export class ReaderController implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private readonly hiddenByDocument = new Map<string, Set<string>>();
  private readonly stateEmitter = new vscode.EventEmitter<ReaderState>();
  private refreshTimer: NodeJS.Timeout | undefined;
  private currentAbort: AbortController | undefined;
  private readonly coveredByDocument = new Map<string, { readonly start: number; readonly end: number; readonly version: number }>();
  private readonly pendingByDocument = new Map<string, { readonly start: number; readonly end: number; readonly version: number }>();
  private generation = 0;
  private state: ReaderState = 'idle';

  readonly onDidChangeState = this.stateEmitter.event;

  constructor(
    private readonly renderer: ExplanationRenderer,
    private readonly preferences: PreferenceStore,
    private readonly cache: ExplanationCache,
    private readonly filePolicy: FilePolicyStore,
    private readonly providerFor: (id: string) => ExplanationProvider,
    private readonly output: vscode.OutputChannel,
    private readonly projectOverview?: () => ProjectOverview | undefined,
  ) {
    this.disposables.push(
      vscode.window.onDidChangeActiveTextEditor(() => void this.refresh()),
      vscode.window.onDidChangeTextEditorVisibleRanges(() => this.scheduleRefresh(450)),
      vscode.workspace.onDidChangeTextDocument((event) => this.onDocumentChanged(event)),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('codetta')) {
          this.coveredByDocument.clear();
          this.pendingByDocument.clear();
          void this.refresh({ forceProvider: true });
        }
      }),
      this.preferences.onDidChange(() => { this.coveredByDocument.clear(); this.pendingByDocument.clear(); void this.refresh({ forceProvider: true }); }),
      this.filePolicy.onDidChange(() => { this.coveredByDocument.clear(); this.pendingByDocument.clear(); void this.refresh({ forceProvider: true }); }),
      this.stateEmitter,
    );
  }

  dispose(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.currentAbort?.abort();
    for (const disposable of this.disposables) disposable.dispose();
  }

  get currentState(): ReaderState {
    return this.state;
  }

  async refresh(options: RefreshOptions = {}): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const config = readConfiguration();
    if (!editor || !config.enabled) {
      this.currentAbort?.abort();
      this.pendingByDocument.clear();
      this.renderer.clearLoading();
      this.renderer.clear(editor);
      this.setState(config.enabled ? 'idle' : 'disabled');
      return;
    }
    if (!this.filePolicy.canExplain(editor.document.uri.fsPath, editor.document.languageId, config, Boolean(options.manual))) {
      this.currentAbort?.abort();
      this.pendingByDocument.clear();
      this.renderer.clearLoading();
      this.renderer.clear(editor);
      this.setState('unavailable');
      return;
    }

    const document = editor.document;
    const requestedVersion = document.version;
    const visibleRange = options.lineRange ?? visibleDocumentRange(editor);
    const documentKey = document.uri.toString();
    const covered = this.coveredByDocument.get(documentKey);
    const pending = this.pendingByDocument.get(documentKey);
    if (!options.manual && !options.forceProvider && covered?.version === requestedVersion
      && visibleRange.start.line >= covered.start && visibleRange.end.line <= covered.end) return;
    if (!options.manual && !options.forceProvider && pending?.version === requestedVersion
      && visibleRange.start.line >= pending.start && visibleRange.end.line <= pending.end) return;
    const run = ++this.generation;
    this.currentAbort?.abort();
    this.pendingByDocument.clear();
    this.renderer.clearLoading();
    const abort = new AbortController();
    this.currentAbort = abort;
    this.setState('analyzing');

    const margin = config.level === 5 ? 4 : 12;
    const startLine = Math.max(0, visibleRange.start.line - margin);
    const endLine = config.level === 5
      ? Math.min(document.lineCount - 1, visibleRange.end.line + margin)
      : Math.min(document.lineCount - 1, visibleRange.end.line + margin, startLine + 219);
    this.pendingByDocument.set(documentKey, { start: startLine, end: endLine, version: requestedVersion });
    this.renderer.setLoading(editor, startLine, this.renderer.getItems(document.uri).length === 0);
    const contextRange = new vscode.Range(startLine, 0, endLine, document.lineAt(endLine).text.length);
    const context = document.getText(contextRange);
    const preferenceContext = this.preferenceContext(document);
    const hidden = this.hiddenByDocument.get(document.uri.toString());
    const forcedLines = options.lineRange ? lineSet(options.lineRange) : undefined;
    const categoryAdjustments = this.preferences.getAdjustments(preferenceContext);
    const alwaysCategories = this.preferences.getAlwaysCategories();
    const suppressedCategories = this.preferences.getSuppressedCategories();
    let candidates = [...analyzeText(context, document.languageId, {
      level: config.level,
      density: config.density,
      categoryAdjustments,
      alwaysCategories,
      suppressedCategories,
      forceLines: forcedLines,
      hiddenIds: hidden,
    }, startLine)];

    if (config.level === 5) {
      candidates = addL5StatementCandidates(document, candidates, startLine, endLine, hidden);
    }

    if (forcedLines) {
      candidates = addInstantFallbacks(document, candidates, forcedLines, hidden);
    }
    let provider = this.providerFor(config.provider);
    if (provider.id !== 'local' && !canSendToExternalProvider(document.uri.fsPath)) {
      provider = new LocalExplanationProvider();
      if (options.manual) {
        void vscode.window.showInformationMessage('此文件可能包含敏感信息，Codetta 已自动改用本地解释。');
      }
    }
    if (candidates.length === 0 && provider.id === 'local') {
      this.renderer.set(editor, replaceExplanationRange(this.renderer.getItems(document.uri), [], startLine, endLine));
      this.pendingByDocument.delete(documentKey);
      this.coveredByDocument.set(documentKey, { start: startLine, end: endLine, version: requestedVersion });
      this.setState('ready');
      return;
    }
    const request = {
      documentUri: document.uri.toString(),
      languageId: document.languageId,
      documentVersion: requestedVersion,
      level: config.level,
      depth: config.depth,
      targetLanguage: config.language,
      contextStartLine: startLine,
      context,
      candidates,
      mode: options.lineRange ? 'selection' as const : 'reader' as const,
      maxExplanations: semanticExplanationLimit(config.level, config.density, Boolean(options.lineRange), candidates.length),
      categoryAdjustments,
      alwaysCategories: [...alwaysCategories],
      suppressedCategories: [...suppressedCategories],
      projectContext: this.projectOverview?.(),
    };
    const cacheKey = this.cache.keyFor(request, provider.id);

    try {
      let explanations = config.cacheEnabled && !options.forceProvider ? this.cache.get(cacheKey) : undefined;
      if (!explanations) {
        try {
          explanations = await provider.explain(request, abort.signal);
          if (provider.id !== 'local' && explanations.length === 0 && candidates.length > 0) {
            throw new ProviderError('AI 没有返回适合当前代码窗口的高价值解释。');
          }
          if (provider.id !== 'local') {
            if (config.level === 5) {
              const localCoverage = await new LocalExplanationProvider().explain(request, abort.signal);
              explanations = completeL5Coverage(explanations, localCoverage);
            }
            const protectedWarnings = candidates.filter((candidate) => candidate.warning);
            if (protectedWarnings.length) {
              const warningExplanations = await new LocalExplanationProvider().explain(
                { ...request, candidates: protectedWarnings },
                abort.signal,
              );
              explanations = mergeProtectedExplanations(explanations, warningExplanations);
            }
          }
        } catch (error) {
          if (abort.signal.aborted || provider.id === 'local') throw error;
          explanations = await new LocalExplanationProvider().explain(request, abort.signal);
          if (options.manual) {
            const message = error instanceof ProviderError ? error.message : safeMessage(error);
            void vscode.window.showWarningMessage(`${message} Codetta 已保留编辑体验并改用本地解释。`);
          }
        }
        if (config.cacheEnabled && !abort.signal.aborted) await this.cache.set(cacheKey, explanations);
      }
      if (abort.signal.aborted || run !== this.generation || document.version !== requestedVersion) return;
      const visibleExplanations = explanations.filter((item) => (
        !hidden?.has(item.id) && (item.warning || !suppressedCategories.has(item.category))
      ));
      const merged = options.lineRange
        ? mergeExplanations(this.renderer.getItems(document.uri), visibleExplanations)
        : replaceExplanationRange(this.renderer.getItems(document.uri), visibleExplanations, startLine, endLine);
      this.renderer.set(editor, merged);
      this.pendingByDocument.delete(documentKey);
      this.coveredByDocument.set(documentKey, { start: startLine, end: endLine, version: requestedVersion });
      this.setState('ready');
    } catch (error) {
      if (abort.signal.aborted || run !== this.generation) return;
      this.pendingByDocument.delete(documentKey);
      this.renderer.clearLoading(editor);
      this.setState(this.renderer.getItems(document.uri).length ? 'ready' : 'unavailable');
      const message = error instanceof ProviderError ? error.message : `解释生成失败：${safeMessage(error)}`;
      this.output.appendLine(`[${new Date().toISOString()}] ${message}`);
      if (options.manual) void vscode.window.showWarningMessage(message, '配置 AI').then((choice) => {
        if (choice) void vscode.commands.executeCommand('codetta.configureProvider');
      });
    }
  }

  async explainHere(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const line = editor.selection.active.line;
    await this.refresh({ manual: true, forceProvider: true, lineRange: new vscode.Range(line, 0, line, editor.document.lineAt(line).text.length) });
  }

  async explainSelection(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const range = editor.selection.isEmpty
      ? new vscode.Range(editor.selection.active.line, 0, editor.selection.active.line, editor.document.lineAt(editor.selection.active.line).text.length)
      : editor.selection;
    await this.refresh({ manual: true, forceProvider: true, lineRange: range });
  }

  adjustDepth(id: string | undefined, delta: -1 | 1): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const explanation = this.findCurrent(editor, id);
    if (!explanation) {
      void vscode.window.showInformationMessage('当前行还没有 Codetta 解释。可先运行“解释这一处”。');
      return;
    }
    this.renderer.setDepth(editor, explanation.id, delta);
  }

  async adjustPreference(id: string | undefined, delta: -1 | 1): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const explanation = this.findCurrent(editor, id);
    if (!explanation) {
      void vscode.window.showInformationMessage('当前行还没有可用于学习偏好的解释。');
      return;
    }
    const value = await this.preferences.adjust(
      explanation.category,
      delta,
      'global',
      this.preferenceContext(editor.document),
    );
    const action = delta > 0 ? '多讲' : '少讲';
    const undo = await vscode.window.showInformationMessage(`已设置：${action}这类（当前权重 ${value > 0 ? '+' : ''}${value}）`, '撤销');
    if (undo) await this.undoPreference();
  }

  async setCategoryRule(id: string | undefined, rule: 'always' | 'never'): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const explanation = this.findCurrent(editor, id);
    if (!explanation) {
      void vscode.window.showInformationMessage('当前行还没有可用于设置类别规则的解释。');
      return;
    }
    await this.preferences.setRule(explanation.category, rule);
    const label = rule === 'always' ? '始终解释这类' : '不再解释这类';
    const undo = await vscode.window.showInformationMessage(`已设置：${label}。`, '撤销');
    if (undo) await this.undoPreference();
  }

  hide(id: string | undefined): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const explanation = this.findCurrent(editor, id);
    if (!explanation) return;
    const key = editor.document.uri.toString();
    const hidden = this.hiddenByDocument.get(key) ?? new Set<string>();
    hidden.add(explanation.id);
    this.hiddenByDocument.set(key, hidden);
    this.renderer.set(editor, this.renderer.getItems(editor.document.uri).filter((item) => item.id !== explanation.id));
  }

  async undoPreference(): Promise<void> {
    const description = await this.preferences.undo();
    void vscode.window.showInformationMessage(description ? '已撤销最近一次长期阅读偏好调整。' : '没有可撤销的阅读偏好调整。');
  }

  private findCurrent(editor: vscode.TextEditor, id?: string): Explanation | undefined {
    return this.renderer.findAt(editor, editor.selection.active.line, id);
  }

  private preferenceContext(document: vscode.TextDocument): PreferenceContext {
    return {
      languageId: document.languageId,
      projectKey: workspaceIdentity(),
      fileUri: document.uri.toString(),
    };
  }

  private onDocumentChanged(event: vscode.TextDocumentChangeEvent): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor || event.document !== editor.document) return;
    this.coveredByDocument.delete(event.document.uri.toString());
    this.pendingByDocument.delete(event.document.uri.toString());
    this.renderer.applyDocumentChanges(editor, event.contentChanges);
    this.scheduleRefresh(650);
  }

  private scheduleRefresh(delay: number): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.refresh(), delay);
  }

  private setState(state: ReaderState): void {
    if (state === this.state) return;
    this.state = state;
    this.stateEmitter.fire(state);
  }
}

function semanticExplanationLimit(level: number, density: number, manual: boolean, candidateCount: number): number {
  if (level === 5) return Math.max(1, Math.min(160, candidateCount));
  const baseline = [3, 4, 6, 8, 10][Math.max(0, Math.min(4, level - 1))] ?? 8;
  const adjusted = Math.round(baseline * Math.max(0.6, Math.min(1.4, density)));
  return Math.max(manual ? 1 : 2, Math.min(manual ? 12 : 14, adjusted));
}

function addL5StatementCandidates(
  document: vscode.TextDocument,
  existing: readonly ExplanationCandidate[],
  startLine: number,
  endLine: number,
  hidden?: ReadonlySet<string>,
): ExplanationCandidate[] {
  const result = [...existing];
  const occupied = new Set(existing.map((candidate) => candidate.line));
  for (let line = startLine; line <= endLine; line += 1) {
    if (occupied.has(line)) continue;
    const code = document.lineAt(line).text;
    if (!isL5ExplainableLine(code, document.languageId)) continue;
    const candidate = createInstantCandidate(code, line);
    if (!hidden?.has(candidate.id)) result.push(candidate);
  }
  return result.sort((left, right) => left.line - right.line || right.importance - left.importance);
}

function mergeProtectedExplanations(
  semantic: readonly Explanation[],
  protectedItems: readonly Explanation[],
): readonly Explanation[] {
  const protectedLines = new Set(protectedItems.map((item) => item.line));
  return [
    ...semantic.filter((item) => !protectedLines.has(item.line)),
    ...protectedItems,
  ].sort((left, right) => left.line - right.line || left.id.localeCompare(right.id));
}

function completeL5Coverage(
  semantic: readonly Explanation[],
  localCoverage: readonly Explanation[],
): readonly Explanation[] {
  const semanticLines = new Set(semantic.map((item) => item.line));
  return [
    ...semantic,
    ...localCoverage.filter((item) => !semanticLines.has(item.line)),
  ].sort((left, right) => left.line - right.line || left.id.localeCompare(right.id));
}

function visibleDocumentRange(editor: vscode.TextEditor): vscode.Range {
  const ranges = editor.visibleRanges;
  if (ranges.length === 0) {
    const end = Math.min(editor.document.lineCount - 1, 100);
    return new vscode.Range(0, 0, end, editor.document.lineAt(end).text.length);
  }
  const start = Math.min(...ranges.map((range) => range.start.line));
  const end = Math.max(...ranges.map((range) => range.end.line));
  return new vscode.Range(start, 0, end, editor.document.lineAt(end).text.length);
}

function lineSet(range: vscode.Range): ReadonlySet<number> {
  const result = new Set<number>();
  for (let line = range.start.line; line <= range.end.line; line += 1) result.add(line);
  return result;
}

function addInstantFallbacks(
  document: vscode.TextDocument,
  candidates: readonly ExplanationCandidate[],
  lines: ReadonlySet<number>,
  hidden?: ReadonlySet<string>,
): ExplanationCandidate[] {
  const result = [...candidates];
  for (const line of lines) {
    if (line < 0 || line >= document.lineCount || result.some((candidate) => candidate.line === line)) continue;
    const code = document.lineAt(line).text;
    if (!code.trim()) continue;
    const candidate = createInstantCandidate(code, line);
    if (!hidden?.has(candidate.id)) result.push(candidate);
  }
  return result;
}

function safeMessage(error: unknown): string {
  return error instanceof Error ? error.message : '未知错误';
}

function mergeExplanations(
  existing: readonly Explanation[],
  incoming: readonly Explanation[],
): readonly Explanation[] {
  const replacedLines = new Set(incoming.map((item) => item.line));
  return [
    ...existing.filter((item) => !replacedLines.has(item.line)),
    ...incoming,
  ].sort((left, right) => left.line - right.line || left.id.localeCompare(right.id));
}

function replaceExplanationRange(
  existing: readonly Explanation[],
  incoming: readonly Explanation[],
  startLine: number,
  endLine: number,
): readonly Explanation[] {
  return [
    ...existing.filter((item) => item.endLine < startLine || item.line > endLine),
    ...incoming,
  ].sort((left, right) => left.line - right.line || left.id.localeCompare(right.id));
}
