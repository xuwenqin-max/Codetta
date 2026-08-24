import * as vscode from 'vscode';
import type { ProjectLink, ProjectOverview } from '../core/types';
import { categoryLabels, levelLabels } from '../core/labels';
import { readConfiguration } from '../services/configuration';
import type { FilePolicyStore } from '../services/filePolicy';
import type { PreferenceStore } from '../services/preferences';
import type { ExplanationRenderer } from '../reader/renderer';

interface DashboardMessage {
  readonly type?: unknown;
  readonly command?: unknown;
  readonly path?: unknown;
  readonly line?: unknown;
}

const allowedCommands = new Set([
  'codetta.toggle', 'codetta.toggleAutoShow', 'codetta.selectLevel', 'codetta.selectLanguage', 'codetta.configureProvider',
  'codetta.generateOverview', 'codetta.explainHere', 'codetta.openPreferences', 'codetta.runOnboarding',
  'codetta.toggleAutoProjectOverview', 'codetta.toggleAutoProjectAiEnhancement',
  'codetta.configureCurrentFile', 'codetta.clearCache', 'codetta.resetPreferences', 'codetta.openSettings',
  'codetta.openUserGuide',
]);

export class DashboardProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  private view: vscode.WebviewView | undefined;
  private overview: ProjectOverview | undefined;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly preferences: PreferenceStore,
    private readonly renderer: ExplanationRenderer,
    private readonly filePolicy: FilePolicyStore,
  ) {
    this.disposables.push(
      vscode.window.onDidChangeActiveColorTheme(() => this.refresh()),
      vscode.window.onDidChangeActiveTextEditor(() => this.refresh()),
      this.preferences.onDidChange(() => this.refresh()),
      this.filePolicy.onDidChange(() => this.refresh()),
    );
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true };
    this.disposables.push(
      view.webview.onDidReceiveMessage((message: DashboardMessage) => void this.handleMessage(message)),
      view.onDidChangeVisibility(() => { if (view.visible) this.refresh(); }),
    );
    this.refresh();
  }

  setOverview(overview: ProjectOverview): void {
    this.overview = overview;
    this.refresh();
  }

  getOverview(): ProjectOverview | undefined {
    return this.overview;
  }

  refresh(): void {
    if (!this.view) return;
    this.view.webview.html = this.html(this.view.webview);
  }

  private async handleMessage(message: DashboardMessage): Promise<void> {
    if (message.type === 'command' && typeof message.command === 'string' && allowedCommands.has(message.command)) {
      await vscode.commands.executeCommand(message.command);
      return;
    }
    if (message.type === 'openFile' && typeof message.path === 'string') {
      const line = typeof message.line === 'number' ? message.line : undefined;
      await vscode.commands.executeCommand('codetta.openFile', message.path, line);
    }
  }

  private html(webview: vscode.Webview): string {
    const config = readConfiguration();
    const zh = config.uiLanguage === 'zh-CN';
    const editor = vscode.window.activeTextEditor;
    const explanations = editor ? this.renderer.getItems(editor.document.uri) : [];
    const profile = this.preferences.getGlobalProfile();
    const rules = this.preferences.getGlobalRules();
    const preferenceCategories = new Set([...Object.keys(profile), ...Object.keys(rules)] as Array<keyof typeof categoryLabels>);
    const nonce = randomNonce();
    const appearance = resolveAppearance(config.appearance);
    const palette = accentPalette(config.accent, appearance);
    const project = this.overview;
    const currentPath = editor ? vscode.workspace.asRelativePath(editor.document.uri, false) : undefined;
    const filePolicy = editor ? this.filePolicy.describe(editor.document.uri.fsPath) : {};
    const provider = config.provider === 'local' ? (zh ? '本地结构分析' : 'Local structural analysis')
      : config.provider === 'editor-ai' ? 'Editor AI' : `${config.model} · BYOK`;
    const projectHtml = project ? renderProject(project, zh) : emptyProject(zh);
    const preferencesHtml = preferenceCategories.size
      ? [...preferenceCategories].map((category) => {
          const value = profile[category];
          const rule = rules[category];
          const description = rule === 'always' ? (zh ? '始终解释' : 'Always explain')
            : rule === 'never' ? (zh ? '不再解释' : 'Never explain')
              : `${value && value > 0 ? '+' : ''}${value ?? 0}`;
          return `<div class="chip"><span>${escapeHtml(zh ? categoryLabels[category].zh : categoryLabels[category].en)}</span><b>${escapeHtml(description)}</b></div>`;
        }).join('')
      : `<p class="muted">${zh ? '使用“多讲/少讲这类”后，个人偏好会显示在这里。' : 'Your profile appears here after using More/Less like this.'}</p>`;

    return `<!doctype html>
<html lang="${zh ? 'zh-CN' : 'en'}" data-appearance="${appearance}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
  <style nonce="${nonce}">
    :root { color-scheme: ${appearance}; --accent:${palette.accent}; --accent-soft:${palette.soft}; --accent-line:${palette.line}; --surface:${palette.surface}; --surface-2:${palette.surface2}; --text:${palette.text}; --muted:${palette.muted}; --border:${palette.border}; }
    * { box-sizing:border-box; }
    body { margin:0; padding:14px 12px 28px; color:var(--text); background:var(--surface); font:13px/1.5 var(--vscode-font-family, system-ui); }
    button { font:inherit; }
    .hero { padding:15px; border:1px solid var(--border); border-radius:14px; background:linear-gradient(145deg,var(--accent-soft),var(--surface-2)); }
    .brand { display:flex; align-items:center; gap:9px; margin-bottom:8px; }
    .mark { width:27px; height:27px; display:grid; place-items:center; border-radius:9px; color:var(--accent); background:var(--surface); border:1px solid var(--accent-line); font-size:17px; }
    h1,h2,h3,p { margin:0; }
    h1 { font-size:17px; letter-spacing:.2px; }
    h2 { margin-top:20px; margin-bottom:9px; font-size:11px; color:var(--muted); text-transform:uppercase; letter-spacing:1.1px; }
    h3 { font-size:13px; margin-bottom:5px; }
    .muted { color:var(--muted); }
    .row { display:flex; gap:7px; align-items:center; flex-wrap:wrap; }
    .metric { margin-top:9px; display:flex; gap:7px; flex-wrap:wrap; }
    .pill,.chip { border:1px solid var(--border); border-radius:999px; background:var(--surface-2); }
    .pill { padding:3px 8px; color:var(--muted); }
    .pill strong { color:var(--text); font-weight:600; }
    .actions { display:grid; grid-template-columns:1fr 1fr; gap:7px; margin-top:12px; }
    .button { border:1px solid var(--border); border-radius:8px; padding:7px 9px; color:var(--text); background:var(--surface-2); text-align:left; cursor:pointer; }
    .button:hover,.link:hover { border-color:var(--accent-line); background:var(--accent-soft); }
    .button.primary { color:${palette.primaryText}; background:var(--accent); border-color:var(--accent); font-weight:600; }
    .card { border:1px solid var(--border); border-radius:11px; background:var(--surface-2); padding:11px; margin-bottom:8px; }
    .link { width:100%; border:1px solid transparent; border-radius:8px; color:var(--text); background:transparent; padding:7px; text-align:left; cursor:pointer; display:block; }
    .link b { display:block; color:var(--accent); font-weight:600; overflow-wrap:anywhere; }
    .link small { display:block; color:var(--muted); margin-top:2px; }
    .number { display:inline-grid; place-items:center; width:20px; height:20px; margin-right:7px; border-radius:7px; color:var(--accent); background:var(--accent-soft); }
    .chip { display:flex; justify-content:space-between; gap:8px; padding:5px 8px; margin-bottom:5px; }
    .chip b { color:var(--accent); font-size:11px; }
    code { display:block; margin-top:5px; padding:7px 8px; overflow:auto; border-radius:7px; color:var(--text); background:var(--surface); border:1px solid var(--border); font-family:var(--vscode-editor-font-family, monospace); }
    .warning { border-left:3px solid var(--accent); }
    @media (max-width:260px) { .actions { grid-template-columns:1fr; } body { padding-left:8px; padding-right:8px; } }
    @media (prefers-reduced-motion:no-preference) { .button,.link { transition:background .12s ease,border-color .12s ease; } }
  </style>
</head>
<body>
  <section class="hero">
    <div class="brand"><span class="mark">⌁</span><div><h1>Codetta</h1><p class="muted">${zh ? '安静的代码理解层' : 'A quiet code-understanding layer'}</p></div></div>
    <div class="metric">
      <span class="pill"><strong>L${config.level}</strong> · ${escapeHtml(zh ? levelLabels[config.level].zh : levelLabels[config.level].en)}</span>
      <span class="pill">${escapeHtml(config.language)}</span>
      <span class="pill">${escapeHtml(provider)}</span>
    </div>
    <div class="actions">
      <button class="button primary" data-command="codetta.explainHere">${zh ? '解释当前行' : 'Explain current line'}</button>
      <button class="button" data-command="codetta.toggle">${config.enabled ? (zh ? '关闭阅读层' : 'Turn reader off') : (zh ? '开启阅读层' : 'Turn reader on')}</button>
      <button class="button" data-command="codetta.toggleAutoShow">${config.autoExplainAll ? (zh ? '默认全部自动讲解：开启' : 'Auto explain all: on') : (zh ? '默认全部自动讲解：关闭' : 'Auto explain all: off')}</button>
      <button class="button" data-command="codetta.toggleAutoProjectOverview">${config.autoProjectOverview ? (zh ? '自动项目导览：开启' : 'Auto project guide: on') : (zh ? '自动项目导览：关闭' : 'Auto project guide: off')}</button>
      <button class="button" data-command="codetta.toggleAutoProjectAiEnhancement">${config.autoProjectAiEnhancement ? (zh ? '项目导览 AI 增强：开启' : 'Project guide AI: on') : (zh ? '项目导览 AI 增强：关闭' : 'Project guide AI: off')}</button>
      <button class="button" data-command="codetta.selectLevel">${zh ? '解释程度' : 'Explanation level'}</button>
      <button class="button" data-command="codetta.selectLanguage">${zh ? '解释语言' : 'Explanation language'}</button>
      <button class="button" data-command="codetta.openUserGuide">${zh ? '中文使用手册' : 'Chinese user guide'}</button>
    </div>
  </section>

  <h2>${zh ? '当前阅读' : 'Current reading'}</h2>
  <div class="card">
    <h3>${escapeHtml(currentPath ?? (zh ? '尚未打开代码文件' : 'No code file open'))}</h3>
    <p class="muted">${editor ? `${explanations.length} ${zh ? '条可见解释' : 'visible explanations'}` : (zh ? '打开文件后会自动分析可见区域。' : 'Open a file to analyze the visible region.')}</p>
    ${editor ? `<div class="actions"><button class="button" data-command="codetta.configureCurrentFile">${zh ? '当前文件规则' : 'Current file policy'}</button><button class="button" data-command="codetta.openPreferences">${zh ? '阅读偏好' : 'Reader profile'}</button></div>
    ${(filePolicy.file || filePolicy.extension) ? `<p class="muted" style="margin-top:7px">${zh ? '自定义规则' : 'Overrides'} · ${escapeHtml(filePolicy.file ?? '—')} / ${escapeHtml(filePolicy.extension ?? '—')}</p>` : ''}` : ''}
  </div>

  <h2>${zh ? '项目地图' : 'Project map'}</h2>
  ${projectHtml}

  <h2>${zh ? '我的阅读器' : 'My reader'}</h2>
  <div class="card">${preferencesHtml}<div class="actions"><button class="button" data-command="codetta.openPreferences">${zh ? '管理偏好' : 'Manage profile'}</button><button class="button" data-command="codetta.resetPreferences">${zh ? '按范围重置' : 'Scoped reset'}</button></div></div>

  <h2>${zh ? '设置与维护' : 'Settings & maintenance'}</h2>
  <div class="actions">
    <button class="button" data-command="codetta.configureProvider">${zh ? '配置 AI' : 'Configure AI'}</button>
    <button class="button" data-command="codetta.runOnboarding">${zh ? '重新引导' : 'Run setup again'}</button>
    <button class="button" data-command="codetta.clearCache">${zh ? '清除缓存' : 'Clear cache'}</button>
    <button class="button" data-command="codetta.openSettings">${zh ? '全部设置' : 'All settings'}</button>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.addEventListener('click', (event) => {
      const target = event.target.closest('[data-command],[data-path]');
      if (!target) return;
      if (target.dataset.command) vscode.postMessage({ type:'command', command:target.dataset.command });
      else vscode.postMessage({ type:'openFile', path:target.dataset.path, line:Number(target.dataset.line || 1) });
    });
  </script>
</body></html>`;
  }
}

function renderProject(project: ProjectOverview, zh: boolean): string {
  const sections: string[] = [
    `<div class="card"><h3>${escapeHtml(project.projectType)}</h3><p>${escapeHtml(project.summary)}</p><p class="muted" style="margin-top:6px">${project.source === 'ai' ? 'AI + Local evidence' : (zh ? '仅本地分析 · 未上传代码' : 'Local only · no code uploaded')}</p></div>`,
  ];
  if (project.commands.length) sections.push(`<div class="card"><h3>${zh ? '运行 / 构建' : 'Run / build'}</h3>${project.commands.map((item) => `<div><span>${escapeHtml(item.label)}</span><code>${escapeHtml(item.command)}</code></div>`).join('')}</div>`);
  if (project.coreFlow.length) sections.push(`<div class="card"><h3>${zh ? '核心流程' : 'Core flow'}</h3>${renderLinks(project.coreFlow)}</div>`);
  if (project.readingPath.length) sections.push(`<div class="card"><h3>${zh ? '推荐阅读路径' : 'Reading path'}</h3>${renderLinks(project.readingPath, true)}</div>`);
  if (project.modules.length) sections.push(`<div class="card"><h3>${zh ? '核心模块' : 'Core modules'}</h3>${project.modules.map((item) => `<div style="margin-top:8px"><b>${escapeHtml(item.name)}</b><p class="muted">${escapeHtml(item.responsibility)}</p>${renderLinks(item.evidence)}</div>`).join('')}</div>`);
  if (project.keyParameters.length) sections.push(`<div class="card"><h3>${zh ? '关键参数' : 'Key parameters'}</h3>${renderLinks(project.keyParameters)}</div>`);
  if (project.uncertainties.length) sections.push(`<div class="card warning"><h3>${zh ? '尚未确认' : 'Uncertainties'}</h3>${project.uncertainties.map((item) => `<p class="muted">• ${escapeHtml(item)}</p>`).join('')}</div>`);
  sections.push(`<button class="button" style="width:100%" data-command="codetta.generateOverview">${zh ? '重新生成项目速览' : 'Regenerate project overview'}</button>`);
  return sections.join('');
}

function emptyProject(zh: boolean): string {
  return `<div class="card"><h3>${zh ? '正在等待项目导览' : 'Waiting for project guide'}</h3><p class="muted">${zh ? '打开项目后会自动完成本地扫描；AI 增强首次发送前仍会询问。' : 'A local scan runs automatically after opening a project; AI enhancement still asks before the first upload.'}</p><button class="button primary" style="width:100%;margin-top:9px" data-command="codetta.generateOverview">${zh ? '立即刷新项目导览' : 'Refresh project guide now'}</button></div>`;
}

function renderLinks(links: readonly ProjectLink[], numbered = false): string {
  return links.map((item, index) => `<button class="link" data-path="${escapeAttribute(item.relativePath)}" data-line="${item.line ?? 1}">${numbered ? `<span class="number">${index + 1}</span>` : ''}<b>${escapeHtml(item.relativePath)}${item.line ? `:${item.line}` : ''}</b><small>${escapeHtml(item.reason)}</small></button>`).join('');
}

function resolveAppearance(configured: 'auto' | 'light' | 'dark'): 'light' | 'dark' {
  if (configured !== 'auto') return configured;
  return vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Light || vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.HighContrastLight ? 'light' : 'dark';
}

function accentPalette(accent: string, appearance: 'light' | 'dark'): Record<string, string> {
  const accents: Readonly<Record<string, readonly [string, string]>> = {
    'rose-mist': ['#9A5E72', '#DFA6B9'], 'lilac-veil': ['#745E96', '#C1A9E4'],
    'azure-glass': ['#3E6F98', '#83B9E3'], neutral: ['#5E6268', '#B2B7BE'],
  };
  const color = (accents[accent] ?? accents['rose-mist']!)[appearance === 'dark' ? 1 : 0];
  return appearance === 'dark'
    ? { accent: color, soft: `${color}18`, line: `${color}68`, surface: '#18191C', surface2: '#202226', text: '#E8E8EA', muted: '#A6A8AD', border: '#36383D', primaryText: '#18191C' }
    : { accent: color, soft: `${color}14`, line: `${color}58`, surface: '#FBFAFB', surface2: '#FFFFFF', text: '#29272A', muted: '#6F6C72', border: '#E2DEE3', primaryText: '#FFFFFF' };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
}

function escapeAttribute(value: string): string {
  return escapeHtml(value).replace(/`/g, '&#96;');
}

function randomNonce(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from({ length: 24 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
}
