import * as vscode from 'vscode';
import { categoryLabels, levelLabels } from './core/labels';
import type { ExplanationProvider, KnowledgeCategory, ProjectOverview, ReaderLevel } from './core/types';
import { ProjectScanner } from './project/scanner';
import { ReaderController } from './reader/controller';
import { ExplanationRenderer } from './reader/renderer';
import { ExplanationCache } from './services/cache';
import { readConfiguration, workspaceIdentity } from './services/configuration';
import { PreferenceStore, type PreferenceContext, type PreferenceScope } from './services/preferences';
import { LocalExplanationProvider, OpenAICompatibleProvider, ProviderError } from './services/providers';
import { OverviewTreeProvider } from './ui/overviewTree';
import { CodettaStatusBar } from './ui/statusBar';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const output = vscode.window.createOutputChannel('Codetta', { log: true });
  const renderer = new ExplanationRenderer(context.extensionUri);
  const preferences = new PreferenceStore(context.globalState);
  const cache = new ExplanationCache(context.workspaceState);
  const localProvider = new LocalExplanationProvider();
  const openAIProvider = new OpenAICompatibleProvider(context.secrets, () => {
    const config = readConfiguration();
    return { baseUrl: config.baseUrl, model: config.model, timeoutMs: config.timeoutMs };
  });
  const providers = new Map<string, ExplanationProvider>([
    [localProvider.id, localProvider],
    [openAIProvider.id, openAIProvider],
  ]);
  const controller = new ReaderController(
    renderer,
    preferences,
    cache,
    (id) => providers.get(id) ?? localProvider,
    output,
  );
  const scanner = new ProjectScanner();
  const tree = new OverviewTreeProvider(preferences, renderer);
  const status = new CodettaStatusBar();

  context.subscriptions.push(
    output,
    renderer,
    preferences,
    controller,
    tree,
    status,
    vscode.window.registerTreeDataProvider('codetta.overview', tree),
    vscode.languages.registerCodeLensProvider({ scheme: 'file' }, renderer),
    controller.onDidChangeState((state) => {
      status.setState(state);
      tree.refresh();
    }),
    vscode.window.onDidChangeActiveTextEditor(() => tree.refresh()),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('codetta')) {
        status.update();
        tree.refresh();
        void updateEnabledContext();
      }
    }),
  );

  register(context, 'codetta.toggle', async () => {
    const config = vscode.workspace.getConfiguration('codetta');
    const enabled = !config.get<boolean>('enabled', true);
    await config.update('enabled', enabled, vscode.ConfigurationTarget.Global);
    if (enabled) await controller.refresh({ forceProvider: true });
    else renderer.clear();
  });
  register(context, 'codetta.refresh', () => controller.refresh({ manual: true, forceProvider: true }));
  register(context, 'codetta.explainHere', () => controller.explainHere());
  register(context, 'codetta.explainSelection', () => controller.explainSelection());
  register(context, 'codetta.deeper', (id?: string) => controller.adjustDepth(id, 1));
  register(context, 'codetta.simpler', (id?: string) => controller.adjustDepth(id, -1));
  register(context, 'codetta.moreLikeThis', (id?: string) => controller.adjustPreference(id, 1));
  register(context, 'codetta.lessLikeThis', (id?: string) => controller.adjustPreference(id, -1));
  register(context, 'codetta.alwaysCategory', (id?: string) => controller.setCategoryRule(id, 'always'));
  register(context, 'codetta.hideCategory', (id?: string) => controller.setCategoryRule(id, 'never'));
  register(context, 'codetta.hideThis', (id?: string) => controller.hide(id));
  register(context, 'codetta.undoPreference', () => controller.undoPreference());
  register(context, 'codetta.selectLevel', async () => selectLevel());
  register(context, 'codetta.selectLanguage', async () => selectLanguage());
  register(context, 'codetta.resetPreferences', async () => resetPreferences(preferences));
  register(context, 'codetta.openPreferences', async () => openPreferences(preferences));
  register(context, 'codetta.configureProvider', async () => configureProvider(openAIProvider));
  register(context, 'codetta.testConnection', async () => testConnection(openAIProvider));
  register(context, 'codetta.generateOverview', async () => {
    await vscode.window.withProgress({
      location: vscode.ProgressLocation.Window,
      title: 'Codetta 正在建立本地项目地图…',
      cancellable: false,
    }, async () => {
      const result = await scanner.scan();
      tree.setOverview(result.overview);
      await context.workspaceState.update('codetta.projectOverview.v1', result.overview);
    });
  });
  register(context, 'codetta.openFile', async (relativePath: string) => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) return;
    const uri = vscode.Uri.joinPath(folder.uri, ...relativePath.split('/'));
    await vscode.window.showTextDocument(uri, { preview: true });
  });

  const savedOverview = context.workspaceState.get<ProjectOverview>('codetta.projectOverview.v1');
  if (savedOverview) tree.setOverview(savedOverview);
  await updateEnabledContext();
  await controller.refresh();
}

export function deactivate(): void {}

function register(
  context: vscode.ExtensionContext,
  command: string,
  callback: (...args: any[]) => unknown,
): void {
  context.subscriptions.push(vscode.commands.registerCommand(command, callback));
}

async function updateEnabledContext(): Promise<void> {
  await vscode.commands.executeCommand('setContext', 'codetta.enabled', readConfiguration().enabled);
}

async function selectLevel(): Promise<void> {
  const current = readConfiguration().level;
  const options = ([1, 2, 3, 4, 5] as ReaderLevel[]).map((level) => ({
    label: `${level === current ? '$(check) ' : ''}L${level} · ${levelLabels[level].zh}`,
    description: levelLabels[level].en,
    level,
  }));
  const selected = await vscode.window.showQuickPick(options, {
    title: 'Codetta 解释程度',
    placeHolder: '基础等级只是起点，长期偏好会继续适配你。',
  });
  if (!selected) return;
  await vscode.workspace.getConfiguration('codetta').update('level', selected.level, vscode.ConfigurationTarget.Global);
}

async function selectLanguage(): Promise<void> {
  const options: Array<{ label: string; value: string }> = [
    { value: 'zh-CN', label: '简体中文' },
    { value: 'en', label: 'English' },
    { value: 'auto', label: '跟随编辑器' },
    { value: 'zh-TW', label: '繁體中文' },
    { value: 'ja', label: '日本語' },
    { value: 'ko', label: '한국어' },
    { value: 'es', label: 'Español' },
    { value: 'fr', label: 'Français' },
    { value: 'de', label: 'Deutsch' },
  ];
  const selected = await vscode.window.showQuickPick(options, { title: 'Codetta 解释语言' });
  if (!selected) return;
  await vscode.workspace.getConfiguration('codetta').update('explanationLanguage', selected.value, vscode.ConfigurationTarget.Global);
}

async function configureProvider(provider: OpenAICompatibleProvider): Promise<void> {
  const current = readConfiguration().provider;
  const selected = await vscode.window.showQuickPick([
    {
      label: `${current === 'local' ? '$(check) ' : ''}本地预览`,
      description: '无需账号，代码不离开设备；解释能力适合体验与离线降级。',
      value: 'local' as const,
    },
    {
      label: `${current === 'openai-compatible' ? '$(check) ' : ''}OpenAI-compatible`,
      description: '使用你自己的服务商、模型和 API Key。',
      value: 'openai-compatible' as const,
    },
  ], { title: 'Codetta AI Provider' });
  if (!selected) return;
  const config = vscode.workspace.getConfiguration('codetta');
  if (selected.value === 'local') {
    await config.update('provider', 'local', vscode.ConfigurationTarget.Global);
    void vscode.window.showInformationMessage('已切换为本地预览；代码不会发送到外部 AI。');
    return;
  }

  const existing = readConfiguration();
  const baseUrl = await vscode.window.showInputBox({
    title: 'Provider Base URL',
    value: existing.baseUrl,
    prompt: '示例：https://api.openai.com/v1。远程地址必须使用 HTTPS。',
    ignoreFocusOut: true,
  });
  if (baseUrl === undefined) return;
  const model = await vscode.window.showInputBox({
    title: 'Model ID',
    value: existing.model,
    prompt: '填写服务商提供的模型 ID。',
    ignoreFocusOut: true,
  });
  if (model === undefined) return;
  const apiKey = await vscode.window.showInputBox({
    title: 'API Key',
    password: true,
    prompt: 'Key 会保存到 VS Code Secret Storage，不写入项目或普通设置。留空可保留已有 Key。',
    ignoreFocusOut: true,
  });
  if (apiKey === undefined) return;
  if (apiKey.trim()) await provider.storeApiKey(apiKey);
  else if (!(await provider.hasApiKey())) {
    void vscode.window.showWarningMessage('尚未保存 API Key，Provider 暂时无法使用。');
    return;
  }
  await config.update('providerBaseUrl', baseUrl.trim(), vscode.ConfigurationTarget.Global);
  await config.update('providerModel', model.trim(), vscode.ConfigurationTarget.Global);
  await config.update('provider', 'openai-compatible', vscode.ConfigurationTarget.Global);
  const test = await vscode.window.showInformationMessage('Provider 已保存。源码只会在使用该 Provider 生成解释时发送。', '测试连接');
  if (test) await testConnection(provider);
}

async function testConnection(provider: OpenAICompatibleProvider): Promise<void> {
  try {
    await vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification,
      title: 'Codetta 正在测试 AI 连接…',
      cancellable: false,
    }, () => provider.testConnection());
    void vscode.window.showInformationMessage('AI 连接成功。');
  } catch (error) {
    const message = error instanceof ProviderError ? error.message : 'AI 连接失败。';
    void vscode.window.showWarningMessage(message);
  }
}

async function resetPreferences(preferences: PreferenceStore): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const context = preferenceContext(editor?.document);
  const selected = await vscode.window.showQuickPick([
    { label: '当前文件覆盖', scope: 'file' as const, description: editor ? vscode.workspace.asRelativePath(editor.document.uri) : '当前无文件' },
    { label: '当前项目偏好', scope: 'project' as const, description: '只重置这个 workspace' },
    { label: '当前语言偏好', scope: 'language' as const, description: editor?.document.languageId ?? '当前无语言' },
    { label: '全部个人画像', scope: 'global' as const, description: '可以立即撤销' },
  ], { title: '重置 Codetta 阅读偏好' });
  if (!selected) return;
  await preferences.reset(selected.scope, context);
  const undo = await vscode.window.showInformationMessage(`已重置${selected.label}。`, '撤销');
  if (undo) await preferences.undo();
}

async function openPreferences(preferences: PreferenceStore): Promise<void> {
  const profile = preferences.getGlobalProfile();
  const rules = preferences.getGlobalRules();
  const categories = new Set<KnowledgeCategory>([
    ...(Object.keys(profile) as KnowledgeCategory[]),
    ...(Object.keys(rules) as KnowledgeCategory[]),
  ]);
  if (categories.size === 0) {
    void vscode.window.showInformationMessage('尚未形成长期偏好。对解释使用“多讲这类”或“少讲这类”后会出现在这里。');
    return;
  }
  const selected = await vscode.window.showQuickPick([...categories].map((category) => ({
    label: categoryLabels[category].zh,
    description: rules[category] === 'always'
      ? '始终解释'
      : rules[category] === 'never'
        ? '不再解释'
        : (profile[category] ?? 0) > 0
          ? `多讲 +${profile[category]}`
          : `少讲 ${profile[category]}`,
    category,
  })), { title: '我的阅读偏好 · 选择一项可恢复默认' });
  if (!selected) return;
  const reset = await vscode.window.showWarningMessage(`恢复“${selected.label}”的默认解释频率？`, { modal: false }, '恢复默认');
  if (reset) await preferences.reset('global', preferenceContext(vscode.window.activeTextEditor?.document), selected.category);
}

function preferenceContext(document?: vscode.TextDocument): PreferenceContext {
  return {
    languageId: document?.languageId ?? 'unknown',
    projectKey: workspaceIdentity(),
    fileUri: document?.uri.toString() ?? 'no-file',
  };
}
