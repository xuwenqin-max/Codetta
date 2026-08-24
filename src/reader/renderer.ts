import * as vscode from 'vscode';
import { categoryLabels } from '../core/labels';
import { mapExplanationsThroughChanges } from './changeMapping';
import type { Explanation } from '../core/types';

const hoverCommands = [
  'codetta.deeper',
  'codetta.simpler',
  'codetta.moreLikeThis',
  'codetta.lessLikeThis',
  'codetta.alwaysCategory',
  'codetta.hideCategory',
  'codetta.hideThis',
];

export class ExplanationRenderer implements vscode.Disposable, vscode.CodeLensProvider<vscode.CodeLens> {
  private readonly normalType = vscode.window.createTextEditorDecorationType({
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
  });
  private readonly warningType = vscode.window.createTextEditorDecorationType({
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
  });
  private readonly compactType: vscode.TextEditorDecorationType;
  private readonly explanations = new Map<string, readonly Explanation[]>();
  private readonly loadingLines = new Map<string, number>();
  private readonly depths = new Map<string, -1 | 0 | 1>();
  private readonly codeLensEmitter = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.codeLensEmitter.event;

  constructor(extensionUri: vscode.Uri) {
    this.compactType = vscode.window.createTextEditorDecorationType({
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
      gutterIconPath: vscode.Uri.joinPath(extensionUri, 'media', 'gutter.svg'),
      gutterIconSize: 'contain',
    });
  }

  dispose(): void {
    this.normalType.dispose();
    this.warningType.dispose();
    this.compactType.dispose();
    this.codeLensEmitter.dispose();
  }

  set(editor: vscode.TextEditor, items: readonly Explanation[]): void {
    const key = editor.document.uri.toString();
    this.loadingLines.delete(key);
    this.explanations.set(key, items);
    this.apply(editor, items);
    this.codeLensEmitter.fire();
  }

  setLoading(editor: vscode.TextEditor, line: number, replaceExisting: boolean): void {
    const key = editor.document.uri.toString();
    this.loadingLines.set(key, Math.max(0, Math.min(editor.document.lineCount - 1, line)));
    if (replaceExisting) {
      this.explanations.set(key, []);
      this.apply(editor, []);
    }
    this.codeLensEmitter.fire();
  }

  clearLoading(editor?: vscode.TextEditor): void {
    const changed = editor
      ? this.loadingLines.delete(editor.document.uri.toString())
      : this.loadingLines.size > 0;
    if (!editor) this.loadingLines.clear();
    if (changed) this.codeLensEmitter.fire();
  }

  clear(editor?: vscode.TextEditor): void {
    if (editor) {
      this.explanations.delete(editor.document.uri.toString());
      this.loadingLines.delete(editor.document.uri.toString());
      editor.setDecorations(this.normalType, []);
      editor.setDecorations(this.warningType, []);
      editor.setDecorations(this.compactType, []);
      this.codeLensEmitter.fire();
      return;
    }
    this.explanations.clear();
    this.loadingLines.clear();
    for (const visible of vscode.window.visibleTextEditors) {
      visible.setDecorations(this.normalType, []);
      visible.setDecorations(this.warningType, []);
      visible.setDecorations(this.compactType, []);
    }
    this.codeLensEmitter.fire();
  }

  removeLines(editor: vscode.TextEditor, startLine: number, endLine: number): void {
    const key = editor.document.uri.toString();
    const current = this.explanations.get(key) ?? [];
    const remaining = current.filter((item) => item.endLine < startLine || item.line > endLine);
    this.explanations.set(key, remaining);
    this.apply(editor, remaining);
    this.codeLensEmitter.fire();
  }

  applyDocumentChanges(editor: vscode.TextEditor, changes: readonly vscode.TextDocumentContentChangeEvent[]): void {
    const key = editor.document.uri.toString();
    const current = this.explanations.get(key) ?? [];
    const moved = mapExplanationsThroughChanges(current, changes.map((change) => ({
      startLine: change.range.start.line,
      endLine: change.range.end.line,
      insertedLineCount: change.text.split(/\r?\n/).length - 1,
      emptyRange: change.range.isEmpty,
    })));
    this.explanations.set(key, moved);
    this.apply(editor, moved);
    this.codeLensEmitter.fire();
  }

  findAt(editor: vscode.TextEditor, line: number, id?: string): Explanation | undefined {
    const items = this.explanations.get(editor.document.uri.toString()) ?? [];
    return id ? items.find((item) => item.id === id) : items.find((item) => line >= item.line && line <= item.endLine);
  }

  setDepth(editor: vscode.TextEditor, explanationId: string, depth: -1 | 0 | 1): void {
    this.depths.set(explanationId, depth);
    this.apply(editor, this.explanations.get(editor.document.uri.toString()) ?? []);
    this.codeLensEmitter.fire();
  }

  getItems(uri: vscode.Uri): readonly Explanation[] {
    return this.explanations.get(uri.toString()) ?? [];
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (presentationMode() !== 'stacked') return [];
    const items = this.explanations.get(document.uri.toString()) ?? [];
    const lenses = items.map((item) => {
      const text = this.codeLensText(item);
      const command = this.effectiveDepth(item.id) >= 3 ? 'codetta.simpler' : 'codetta.deeper';
      const title = `${item.warning ? '⚠' : '⟡'} ${truncate(text.replace(/\s+/g, ' '), 190)}`;
      return new vscode.CodeLens(new vscode.Range(item.line, 0, item.line, 0), {
        title,
        command,
        arguments: [item.id],
        tooltip: `${item.detail}\n\n点击${command === 'codetta.deeper' ? '讲深一点' : '恢复简洁解释'}`,
      });
    });
    const loadingLine = this.loadingLines.get(document.uri.toString());
    if (loadingLine !== undefined) {
      lenses.unshift(new vscode.CodeLens(new vscode.Range(loadingLine, 0, loadingLine, 0), {
        title: '$(loading~spin) Codetta 正在生成稳定讲解…',
        command: '',
        tooltip: '讲解完成后会一次性显示，不会用临时内容反复替换。',
      }));
    }
    return lenses;
  }

  private apply(editor: vscode.TextEditor, items: readonly Explanation[]): void {
    const normal: vscode.DecorationOptions[] = [];
    const warnings: vscode.DecorationOptions[] = [];
    const compact: vscode.DecorationOptions[] = [];
    for (const item of items) {
      if (item.line < 0 || item.line >= editor.document.lineCount) continue;
      const textLine = editor.document.lineAt(item.line);
      if (textLine.text.length === 0) continue;
      const end = textLine.range.end;
      const start = new vscode.Position(end.line, Math.max(0, end.character - 1));
      const range = new vscode.Range(start, end);
      const stacked = presentationMode() === 'stacked';
      const longSourceLine = visualColumns(textLine.text) > 70;
      const option: vscode.DecorationOptions = {
        range,
        hoverMessage: this.hover(item),
        renderOptions: stacked || longSourceLine ? undefined : {
          after: {
            contentText: `  ⟡ ${this.displayText(item, textLine.text)}`,
             color: item.warning ? new vscode.ThemeColor('codetta.warningForeground') : accentColor(),
            fontStyle: item.warning ? 'normal' : 'italic',
            fontWeight: item.warning ? '600' : 'normal',
            margin: '0 0 0 1.35rem',
          },
        },
      };
      if (stacked) (item.warning ? warnings : normal).push(option);
      else if (longSourceLine) compact.push(option);
      else (item.warning ? warnings : normal).push(option);
    }
    editor.setDecorations(this.normalType, normal);
    editor.setDecorations(this.warningType, warnings);
    editor.setDecorations(this.compactType, compact);
  }

  private codeLensText(item: Explanation): string {
    const depth = this.effectiveDepth(item.id);
    if (depth >= 3) return item.detail;
    if (depth <= 1) return item.summary.split(/[；;。.!]/)[0] ?? item.summary;
    return item.summary;
  }

  private displayText(item: Explanation, sourceLine: string): string {
    const depth = this.effectiveDepth(item.id);
    const desired = depth >= 3
      ? item.detail.replace(/\s+/g, ' ')
      : depth <= 1
        ? item.summary.split(/[；;。.!]/)[0] ?? item.summary
        : item.summary.replace(/\s+/g, ' ');
    const availableColumns = Math.max(14, 84 - visualColumns(sourceLine) - 5);
    if (availableColumns <= 16) return item.warning ? '查看警告' : '查看解释';
    return truncateColumns(desired, availableColumns);
  }

  private effectiveDepth(id: string): number {
    const config = vscode.workspace.getConfiguration('codetta');
    const configuredDepth = config.get<number>('depth', 2);
    const configured = config.get<number>('level', 4) === 5 ? Math.max(3, configuredDepth) : configuredDepth;
    return Math.max(1, Math.min(3, configured + (this.depths.get(id) ?? 0)));
  }

  private hover(item: Explanation): vscode.MarkdownString {
    const label = categoryLabels[item.category];
    const confidence = item.confidence === 'high' ? '依据充分' : item.confidence === 'medium' ? '需要结合上下文' : '不确定';
    const markdown = new vscode.MarkdownString(undefined, true);
    markdown.isTrusted = { enabledCommands: hoverCommands };
    markdown.supportThemeIcons = true;
    markdown.appendMarkdown(`**${escapeMarkdown(item.summary)}**\n\n`);
    if (item.detail !== item.summary) markdown.appendMarkdown(`${escapeMarkdown(item.detail)}\n\n`);
    markdown.appendMarkdown(`---\n\n${label.zh} · ${confidence} · ${item.source === 'ai' ? 'AI' : '本地'}\n\n`);
    markdown.appendMarkdown(`依据：\`${escapeInlineCode(item.evidence)}\`\n\n`);
    markdown.appendMarkdown([
      commandLink('$(zoom-in) 讲深一点', 'codetta.deeper', item.id),
      commandLink('$(symbol-parameter) 讲简单一点', 'codetta.simpler', item.id),
      commandLink('$(add) 多讲这类', 'codetta.moreLikeThis', item.id),
      commandLink('$(remove) 少讲这类', 'codetta.lessLikeThis', item.id),
      commandLink('$(pin) 始终解释这类', 'codetta.alwaysCategory', item.id),
      commandLink('$(mute) 不再解释这类', 'codetta.hideCategory', item.id),
      commandLink('$(eye-closed) 隐藏这一条', 'codetta.hideThis', item.id),
    ].join('　'));
    return markdown;
  }
}

function commandLink(label: string, command: string, id: string): string {
  const args = encodeURIComponent(JSON.stringify([id]));
  return `[${label}](command:${command}?${args})`;
}

function escapeMarkdown(value: string): string {
  return value.replace(/[\\`*_{}\[\]()#+\-.!]/g, '\\$&');
}

function escapeInlineCode(value: string): string {
  return truncate(value.replace(/`/g, 'ˋ').replace(/\r?\n/g, ' '), 180);
}

function truncate(value: string, maximum: number): string {
  return value.length <= maximum ? value : `${value.slice(0, maximum - 1).trimEnd()}…`;
}

function truncateColumns(value: string, maximumColumns: number): string {
  if (visualColumns(value) <= maximumColumns) return value;
  let columns = 0;
  let result = '';
  for (const character of value) {
    const width = character.charCodeAt(0) > 0xff ? 2 : 1;
    if (columns + width > maximumColumns - 1) break;
    result += character;
    columns += width;
  }
  return `${result.trimEnd()}…`;
}

function visualColumns(value: string): number {
  let columns = 0;
  for (const character of value) {
    if (character === '\t') columns += 2;
    else columns += character.charCodeAt(0) > 0xff ? 2 : 1;
  }
  return columns;
}

function presentationMode(): 'stacked' | 'inline' {
  return vscode.workspace.getConfiguration('codetta').get<'stacked' | 'inline'>('presentation', 'stacked');
}

function accentColor(): string | vscode.ThemeColor {
  const kind = vscode.window.activeColorTheme.kind;
  if (kind === vscode.ColorThemeKind.HighContrast || kind === vscode.ColorThemeKind.HighContrastLight) {
    return new vscode.ThemeColor('codetta.inlineExplanationForeground');
  }
  const accent = vscode.workspace.getConfiguration('codetta').get<string>('accent', 'rose-mist');
  const dark = kind === vscode.ColorThemeKind.Dark;
  const palette: Readonly<Record<string, readonly [string, string]>> = {
    'rose-mist': ['#8B5369D8', '#E3A6B9C8'],
    'lilac-veil': ['#6F5B8DD8', '#C7AFE8C8'],
    'azure-glass': ['#3E688ED8', '#8BBDE5C8'],
    neutral: ['#5F6368D8', '#B8BCC2C8'],
  };
  const colors = palette[accent] ?? palette['rose-mist']!;
  return dark ? colors[1] : colors[0];
}
