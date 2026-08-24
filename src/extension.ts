import * as vscode from 'vscode';
import { categoryLabels, levelLabels } from './core/labels';
import type { ExplanationProvider, KnowledgeCategory, ProjectOverview, ProviderId, ReaderLevel } from './core/types';
import { ProjectScanner, type ProjectScanResult } from './project/scanner';
import { ReaderController } from './reader/controller';
import { ExplanationRenderer } from './reader/renderer';
import { ExplanationCache } from './services/cache';
import { readConfiguration, workspaceIdentity } from './services/configuration';
import { FilePolicyStore, policyExtension } from './services/filePolicy';
import { PreferenceStore, type PreferenceContext } from './services/preferences';
import { providerPresets } from './services/providerPresets';
import { AnthropicCompatibleProvider, EditorAIProvider, OpenAICompatibleProvider, ProviderError } from './services/providers';
import { LocalExplanationProvider } from './services/localProvider';
import { DashboardProvider } from './ui/dashboard';
import { ProjectMapProvider } from './ui/projectMap';
import { CodettaStatusBar } from './ui/statusBar';

const onboardingCompleteKey = 'codetta.onboarding.complete.v2';
const onboardingPromptedKey = 'codetta.onboarding.prompted.v2';
const projectConsentKey = 'codetta.projectAiConsent.v1';
const projectConsentPromptedKey = 'codetta.projectAiConsentPrompted.v1';
let projectScanGeneration = 0;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  if (!context.globalState.get<boolean>(onboardingCompleteKey, false) && !hasExplicitProviderSetting()) {
    // The manifest recommends Editor AI, but no code leaves the device until the user
    // has seen the provider choice. The first (recommended) onboarding choice enables it.
    await vscode.workspace.getConfiguration('codetta').update('provider', 'local', vscode.ConfigurationTarget.Global);
  }
  const output = vscode.window.createOutputChannel('Codetta', { log: true });
  const renderer = new ExplanationRenderer(context.extensionUri);
  const preferences = new PreferenceStore(context.globalState);
  const cache = new ExplanationCache(context.workspaceState);
  const filePolicy = new FilePolicyStore(context.globalState, context.workspaceState);
  const localProvider = new LocalExplanationProvider();
  const editorAIProvider = new EditorAIProvider();
  const openAIProvider = new OpenAICompatibleProvider(context.secrets, () => {
    const config = readConfiguration();
    return { baseUrl: config.baseUrl, model: config.model, timeoutMs: config.timeoutMs };
  });
  const anthropicProvider = new AnthropicCompatibleProvider(context.secrets, () => {
    const config = readConfiguration();
    return { baseUrl: config.anthropicBaseUrl, model: config.anthropicModel, timeoutMs: config.timeoutMs };
  });
  const providers = new Map<string, ExplanationProvider>([
    [localProvider.id, localProvider], [editorAIProvider.id, editorAIProvider],
    [openAIProvider.id, openAIProvider], [anthropicProvider.id, anthropicProvider],
  ]);
  const providerFor = (id: string): ExplanationProvider => {
    const aiSelectionIsExplicit = context.globalState.get<boolean>(onboardingCompleteKey, false)
      || hasExplicitProviderSetting();
    if (id !== 'local' && !aiSelectionIsExplicit) return localProvider;
    return providers.get(id) ?? localProvider;
  };
  const controller = new ReaderController(
    renderer,
    preferences,
    cache,
    filePolicy,
    providerFor,
    output,
    () => context.workspaceState.get<ProjectOverview>('codetta.projectOverview.v2'),
  );
  const scanner = new ProjectScanner();
  const dashboard = new DashboardProvider(preferences, renderer, filePolicy);
  const projectMap = new ProjectMapProvider();
  const status = new CodettaStatusBar();

  context.subscriptions.push(
    output, renderer, preferences, filePolicy, controller, dashboard, projectMap, status,
    vscode.window.registerWebviewViewProvider('codetta.dashboard', dashboard, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.window.registerTreeDataProvider('codetta.projectMap', projectMap),
    vscode.languages.registerCodeLensProvider({ scheme: 'file' }, renderer),
    controller.onDidChangeState((state) => { status.setState(state); dashboard.refresh(); }),
    vscode.window.onDidChangeActiveTextEditor(() => dashboard.refresh()),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration('codetta')) return;
      status.update();
      dashboard.refresh();
      void updateEnabledContext();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      void generateOverview(context, scanner, dashboard, projectMap, providerFor, true);
    }),
  );

  register(context, 'codetta.toggle', async () => {
    const config = vscode.workspace.getConfiguration('codetta');
    const enabled = !config.get<boolean>('enabled', true);
    await config.update('enabled', enabled, vscode.ConfigurationTarget.Global);
    if (enabled) await controller.refresh({ forceProvider: true });
    else renderer.clear();
  });
  register(context, 'codetta.toggleAutoShow', async () => {
    const config = vscode.workspace.getConfiguration('codetta');
    const autoExplainAll = !config.get<boolean>('autoExplainAll', true);
    await config.update('autoExplainAll', autoExplainAll, vscode.ConfigurationTarget.Global);
    if (autoExplainAll) await controller.refresh({ forceProvider: true });
    else renderer.clear();
    void vscode.window.showInformationMessage(autoExplainAll
      ? '“默认全部自动讲解”已开启：所有可安全读取的代码文本类型都会自动显示理解层。'
      : '“默认全部自动讲解”已关闭：现在仅自动讲解你按文件或扩展名明确开启的类型。');
  });
  register(context, 'codetta.toggleAutoProjectOverview', async () => {
    const config = vscode.workspace.getConfiguration('codetta');
    const enabled = !config.get<boolean>('autoProjectOverview', true);
    await config.update('autoProjectOverview', enabled, vscode.ConfigurationTarget.Global);
    if (enabled) void vscode.commands.executeCommand('codetta.refreshProjectMap');
    void vscode.window.showInformationMessage(enabled ? '自动项目导览已开启。' : '自动项目导览已关闭；现有导览会保留到窗口关闭。');
  });
  register(context, 'codetta.toggleAutoProjectAiEnhancement', async () => {
    const config = vscode.workspace.getConfiguration('codetta');
    const enabled = !config.get<boolean>('autoProjectAiEnhancement', true);
    await config.update('autoProjectAiEnhancement', enabled, vscode.ConfigurationTarget.Global);
    if (enabled) void vscode.commands.executeCommand('codetta.refreshProjectMap');
    void vscode.window.showInformationMessage(enabled ? '项目导览 AI 自动增强已开启；首次发送前仍会询问。' : '项目导览 AI 自动增强已关闭。');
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
  register(context, 'codetta.selectLevel', selectLevel);
  register(context, 'codetta.selectLanguage', selectLanguage);
  register(context, 'codetta.selectAppearance', selectAppearance);
  register(context, 'codetta.selectAccent', selectAccent);
  register(context, 'codetta.resetPreferences', () => resetPreferences(preferences));
  register(context, 'codetta.openPreferences', () => openPreferences(preferences));
  register(context, 'codetta.configureProvider', () => configureProvider(context, editorAIProvider, openAIProvider, anthropicProvider));
  register(context, 'codetta.testConnection', () => testConnection(providerFor(readConfiguration().provider)));
  register(context, 'codetta.deleteApiKey', async () => {
    const selected = await vscode.window.showQuickPick([
      { label: 'OpenAI-compatible Key', provider: openAIProvider },
      { label: 'Claude / Anthropic-compatible Key', provider: anthropicProvider },
    ], { title: '选择要从 VS Code Secret Storage 删除的凭据' });
    if (!selected) return;
    await selected.provider.deleteApiKey();
    void vscode.window.showInformationMessage(`Codetta 已安全删除 ${selected.label}。`);
  });
  register(context, 'codetta.generateOverview', () => generateOverview(context, scanner, dashboard, projectMap, providerFor, false));
  register(context, 'codetta.refreshProjectMap', () => generateOverview(context, scanner, dashboard, projectMap, providerFor, false));
  register(context, 'codetta.openFile', openFile);
  register(context, 'codetta.configureCurrentFile', () => configureCurrentFile(filePolicy));
  register(context, 'codetta.clearCache', async () => {
    await cache.clear();
    void vscode.window.showInformationMessage('Codetta 解释缓存已清除；源码和个人偏好没有变化。');
  });
  register(context, 'codetta.openSettings', () => vscode.commands.executeCommand('workbench.action.openSettings', '@ext:xuwenqin-max.codetta'));
  register(context, 'codetta.openUserGuide', async () => {
    const guide = vscode.Uri.joinPath(context.extensionUri, '用户使用手册.md');
    await vscode.commands.executeCommand('markdown.showPreview', guide);
  });
  register(context, 'codetta.runOnboarding', () => runOnboarding(context, editorAIProvider, openAIProvider, anthropicProvider));
  register(context, 'codetta.quickActions', quickActions);

  const savedOverview = context.workspaceState.get<ProjectOverview>('codetta.projectOverview.v2');
  if (savedOverview) dashboard.setOverview(normalizeOverview(savedOverview));
  await updateEnabledContext();
  void controller.refresh();
  if (readConfiguration().autoProjectOverview) {
    void generateOverview(context, scanner, dashboard, projectMap, providerFor, true);
  }
  void offerOnboarding(context, editorAIProvider, openAIProvider, anthropicProvider);
}

export function deactivate(): void {}

function hasExplicitProviderSetting(): boolean {
  const inspected = vscode.workspace.getConfiguration('codetta').inspect<ProviderId>('provider');
  return inspected?.globalValue !== undefined
    || inspected?.workspaceValue !== undefined
    || inspected?.workspaceFolderValue !== undefined
    || inspected?.globalLanguageValue !== undefined
    || inspected?.workspaceLanguageValue !== undefined
    || inspected?.workspaceFolderLanguageValue !== undefined;
}

async function generateOverview(
  context: vscode.ExtensionContext,
  scanner: ProjectScanner,
  dashboard: DashboardProvider,
  projectMap: ProjectMapProvider,
  providerFor: (id: string) => ExplanationProvider,
  automatic: boolean,
): Promise<void> {
  const scanRun = ++projectScanGeneration;
  projectMap.setLoading();
  let result: ProjectScanResult | undefined;
  try {
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'Codetta 正在建立本地项目地图…', cancellable: false }, async () => {
      result = await scanner.scan();
    });
  } catch (error) {
    if (scanRun !== projectScanGeneration) return;
    const message = `本地项目扫描失败：${safeMessage(error)}`;
    projectMap.setError(message);
    if (!automatic) void vscode.window.showWarningMessage(message);
    return;
  }
  if (!result || scanRun !== projectScanGeneration) return;
  dashboard.setOverview(result.overview);
  projectMap.setProject(result.files, result.overview);
  await context.workspaceState.update('codetta.projectOverview.v2', result.overview);

  const config = readConfiguration();
  if (config.provider === 'local' || !result.evidence.length) {
    if (!automatic) void vscode.window.showInformationMessage('本地项目速览已生成；没有上传代码。');
    return;
  }
  const provider = providerFor(config.provider);
  if (!provider.enrichProject) return;
  let consented = context.workspaceState.get<Readonly<Record<string, boolean>>>(projectConsentKey, {});
  if (automatic) {
    if (!config.autoProjectAiEnhancement) return;
    if (!consented[provider.id]) {
      const prompted = context.workspaceState.get<Readonly<Record<string, boolean>>>(projectConsentPromptedKey, {});
      if (prompted[provider.id]) return;
      await context.workspaceState.update(projectConsentPromptedKey, { ...prompted, [provider.id]: true });
      const choice = await vscode.window.showInformationMessage(
        `Codetta 已在资源管理器生成本地项目导览。是否允许 ${provider.label} 自动增强文件职责和阅读顺序？只发送筛选、脱敏后的高价值片段。`,
        '允许自动增强', '仅使用本地导览',
      );
      if (choice !== '允许自动增强') return;
      consented = { ...consented, [provider.id]: true };
      await context.workspaceState.update(projectConsentKey, consented);
    }
  } else {
    const choice = await vscode.window.showInformationMessage(
      `本地地图已完成。是否使用 ${provider.label} 增强项目目的、核心流程和每个高价值文件的职责？只会发送筛选、脱敏后的片段。`,
      'AI 增强', '仅保留本地结果',
    );
    if (choice !== 'AI 增强') return;
  }
  if (!consented[provider.id]) {
    const confirmation = await vscode.window.showWarningMessage(
      `本次项目分析将使用 ${provider.label}。Codetta 不发送敏感文件、Vendor、构建产物或完整仓库，但选中的源码片段会离开本机。`,
      { modal: true }, '继续 AI 分析',
    );
    if (confirmation !== '继续 AI 分析') return;
    await context.workspaceState.update(projectConsentKey, { ...consented, [provider.id]: true });
  }
  try {
    let enriched: ProjectOverview | undefined;
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Codetta 正在使用 ${provider.label} 增强项目地图…`, cancellable: false }, async () => {
      enriched = await provider.enrichProject!({ targetLanguage: config.language, projectType: result!.overview.projectType, localOverview: result!.overview, evidence: result!.evidence });
    });
    if (!enriched || scanRun !== projectScanGeneration) return;
    enriched = { ...enriched, providerLabel: provider.label };
    dashboard.setOverview(enriched);
    projectMap.setProject(result.files, enriched);
    await context.workspaceState.update('codetta.projectOverview.v2', enriched);
  } catch (error) {
    const message = error instanceof ProviderError ? error.message : 'AI 项目分析失败。';
    void vscode.window.showWarningMessage(`${message} 已保留本地项目地图。`);
  }
}

async function offerOnboarding(
  context: vscode.ExtensionContext,
  editorAI: EditorAIProvider,
  byok: OpenAICompatibleProvider,
  anthropic: AnthropicCompatibleProvider,
): Promise<void> {
  if (context.globalState.get<boolean>(onboardingCompleteKey, false) || context.globalState.get<boolean>(onboardingPromptedKey, false)) return;
  await context.globalState.update(onboardingPromptedKey, true);
  const choice = await vscode.window.showInformationMessage('欢迎使用 Codetta。用不到一分钟设置解释程度、语言和 AI。', '开始设置', '稍后');
  const configured = choice === '开始设置' ? await runOnboarding(context, editorAI, byok, anthropic) : false;
  if (!configured) {
    await vscode.workspace.getConfiguration('codetta').update('provider', 'local', vscode.ConfigurationTarget.Global);
    if (choice === '稍后') {
      void vscode.window.showInformationMessage('已暂时使用本地结构模式；准备好后可运行“Codetta: Configure AI Provider”开启语义解释。');
    }
  }
}

async function runOnboarding(
  context: vscode.ExtensionContext,
  editorAI: EditorAIProvider,
  byok: OpenAICompatibleProvider,
  anthropic: AnthropicCompatibleProvider,
): Promise<boolean> {
  const level = await vscode.window.showQuickPick(([1, 2, 3, 4, 5] as ReaderLevel[]).map((value) => ({
    label: `L${value} · ${levelLabels[value].zh}`, description: value === 4 ? '推荐给第一次阅读陌生项目的用户' : levelLabels[value].en, value,
  })), { title: 'Codetta 设置 1/3 · 你希望解释到什么程度？', placeHolder: '随时可以更改，L4 是新手友好的默认值。' });
  if (!level) return false;
  await vscode.workspace.getConfiguration('codetta').update('level', level.value, vscode.ConfigurationTarget.Global);

  const language = await pickLanguage('Codetta 设置 2/3 · 解释使用什么语言？');
  if (!language) return false;
  await vscode.workspace.getConfiguration('codetta').update('explanationLanguage', language, vscode.ConfigurationTarget.Global);

  const choices: Array<{ label: string; description: string; detail?: string; value: ProviderId | 'byok' | 'anthropic' }> = [];
  if (editorAI.isAvailable()) {
    choices.push({
      label: '$(sparkle) 使用编辑器已有 AI（推荐）',
      description: '无需另填 Key，使用编辑器账户提供的模型与配额。',
      detail: '会把当前可见、已脱敏且非敏感文件的代码片段交给编辑器 AI。',
      value: 'editor-ai',
    });
  }
  choices.push({
    label: `${editorAI.isAvailable() ? '' : '$(sparkle) '}配置自己的 AI（BYOK）${editorAI.isAvailable() ? '' : '（推荐）'}`,
    description: 'OpenAI、DeepSeek、Qwen 或其他兼容服务。',
    detail: 'Key 只进入 VS Code Secret Storage；模型费用由相应服务商账户承担。',
    value: 'byok',
  });
  choices.push({
    label: '配置 Claude / Anthropic API',
    description: 'Anthropic 官方 API 或兼容的 Claude Code 中转服务。',
    detail: 'Key 只进入 VS Code Secret Storage；请仅使用你信任的服务商。',
    value: 'anthropic',
  });
  choices.push({
    label: '暂时使用本地结构模式',
    description: '完全离线，但更偏结构、语法和工程风险，项目意图能力有限。',
    value: 'local',
  });
  const selected = await vscode.window.showQuickPick(choices, {
    title: 'Codetta 设置 3/3 · 选择语义解释引擎',
    placeHolder: 'AI 负责解释项目意图和“为什么”；本地分析始终作为安全降级。',
  });
  if (!selected) return false;
  if (selected.value === 'byok') {
    const configured = await configureByok(byok, context);
    if (!configured) return false;
  } else if (selected.value === 'anthropic') {
    const configured = await configureAnthropic(anthropic, context);
    if (!configured) return false;
  } else if (selected.value === 'editor-ai') {
    try {
      await testConnection(editorAI, false);
      await vscode.workspace.getConfiguration('codetta').update('provider', 'editor-ai', vscode.ConfigurationTarget.Global);
    } catch {
      return false;
    }
  } else {
    await vscode.workspace.getConfiguration('codetta').update('provider', 'local', vscode.ConfigurationTarget.Global);
  }
  await context.globalState.update(onboardingCompleteKey, true);
  void vscode.commands.executeCommand('codetta.refreshProjectMap');
  void vscode.window.showInformationMessage('Codetta 已就绪。打开代码即可看到理解层；悬停解释可调整深浅、频率或隐藏规则。');
  return true;
}

async function configureProvider(
  context: vscode.ExtensionContext,
  editorAI: EditorAIProvider,
  byok: OpenAICompatibleProvider,
  anthropic: AnthropicCompatibleProvider,
): Promise<void> {
  const current = readConfiguration().provider;
  const choices: Array<{ label: string; description: string; value: ProviderId | 'byok' | 'anthropic' | 'delete-openai-key' | 'delete-anthropic-key' }> = [];
  if (editorAI.isAvailable()) choices.push({ label: `${current === 'editor-ai' ? '$(check) ' : ''}Editor AI（推荐）`, description: '使用编辑器向扩展开放的模型能力，解释项目意图和数据流。', value: 'editor-ai' });
  choices.push({ label: `${current === 'openai-compatible' ? '$(check) ' : ''}自己的 AI（BYOK）`, description: 'OpenAI-compatible API，模型费用由服务商账户承担。', value: 'byok' });
  choices.push({ label: `${current === 'anthropic-compatible' ? '$(check) ' : ''}Claude / Anthropic API`, description: 'Anthropic 官方 API 或兼容的 Claude Code 中转服务。', value: 'anthropic' });
  choices.push({ label: `${current === 'local' ? '$(check) ' : ''}本地结构模式`, description: '完全离线；项目意图能力有限，主要作为隐私和故障降级。', value: 'local' });
  if (await byok.hasApiKey()) choices.push({ label: '$(trash) 删除 OpenAI-compatible Key', description: '只删除 Secret Storage 中的对应 Key。', value: 'delete-openai-key' });
  if (await anthropic.hasApiKey()) choices.push({ label: '$(trash) 删除 Claude / Anthropic Key', description: '只删除 Secret Storage 中的对应 Key。', value: 'delete-anthropic-key' });
  const selected = await vscode.window.showQuickPick(choices, { title: 'Codetta AI Provider' });
  if (!selected) return;
  if (selected.value === 'delete-openai-key') {
    await byok.deleteApiKey();
    if (current === 'openai-compatible') await vscode.workspace.getConfiguration('codetta').update('provider', 'local', vscode.ConfigurationTarget.Global);
    void vscode.window.showInformationMessage('已安全删除 BYOK API Key，并在必要时切回本地模式。');
  } else if (selected.value === 'delete-anthropic-key') {
    await anthropic.deleteApiKey();
    if (current === 'anthropic-compatible') await vscode.workspace.getConfiguration('codetta').update('provider', 'local', vscode.ConfigurationTarget.Global);
    void vscode.window.showInformationMessage('已安全删除 Claude / Anthropic API Key，并在必要时切回本地模式。');
  } else if (selected.value === 'byok') {
    const configured = await configureByok(byok, context);
    if (configured) void vscode.commands.executeCommand('codetta.refreshProjectMap');
  } else if (selected.value === 'anthropic') {
    const configured = await configureAnthropic(anthropic, context);
    if (configured) void vscode.commands.executeCommand('codetta.refreshProjectMap');
  } else if (selected.value === 'editor-ai') {
    try {
      await testConnection(editorAI, false);
      await vscode.workspace.getConfiguration('codetta').update('provider', 'editor-ai', vscode.ConfigurationTarget.Global);
      void vscode.window.showInformationMessage('已切换到 Editor AI。模型调用可能计入编辑器账户的配额。');
    } catch {
      // testConnection already displayed a human-readable error.
    }
  } else {
    await vscode.workspace.getConfiguration('codetta').update('provider', 'local', vscode.ConfigurationTarget.Global);
    void vscode.window.showInformationMessage('已切换为本地模式；代码不会发送到外部 AI。');
  }
}

async function configureAnthropic(provider: AnthropicCompatibleProvider, context?: vscode.ExtensionContext): Promise<boolean> {
  const existing = readConfiguration();
  const service = await vscode.window.showQuickPick([
    {
      label: 'Anthropic 官方 API',
      description: 'https://api.anthropic.com · claude-sonnet-4-6',
      baseUrl: 'https://api.anthropic.com',
      model: 'claude-sonnet-4-6',
      custom: false,
    },
    {
      label: 'Claude Code 中转 / 其他 Anthropic-compatible',
      description: '手动填写服务商给出的 Base URL 和模型 ID',
      baseUrl: existing.anthropicBaseUrl,
      model: existing.anthropicModel,
      custom: true,
    },
  ], {
    title: 'Codetta Claude API 设置 1/4 · 选择服务类型',
    placeHolder: '第三方中转能看到发送给它的代码片段，请只使用你信任的服务。',
  });
  if (!service) return false;
  let baseUrl = service.baseUrl;
  let model = service.model;
  if (service.custom) {
    const customBaseUrl = await vscode.window.showInputBox({
      title: 'Codetta Claude API 设置 2/4 · Base URL',
      value: baseUrl,
      prompt: '填写服务商给出的根地址；Codetta 会自动调用 /v1/messages。远程地址必须使用 HTTPS。',
      ignoreFocusOut: true,
      validateInput: (value) => validateProviderUrl(value),
    });
    if (customBaseUrl === undefined) return false;
    const customModel = await vscode.window.showInputBox({
      title: 'Codetta Claude API 设置 3/4 · 模型 ID',
      value: model,
      prompt: '填写服务商明确支持的 Claude 模型 ID。',
      ignoreFocusOut: true,
      validateInput: (value) => value.trim() ? undefined : '模型 ID 不能为空。',
    });
    if (customModel === undefined) return false;
    baseUrl = customBaseUrl;
    model = customModel;
  }
  const apiKey = await vscode.window.showInputBox({
    title: service.custom ? 'Codetta Claude API 设置 4/4 · API Key' : 'Codetta Claude API 设置 2/2 · API Key',
    password: true,
    prompt: 'Key 只保存到 VS Code Secret Storage，不写入设置、项目文件、日志或 Git；留空会保留已有 Key。',
    ignoreFocusOut: true,
  });
  if (apiKey === undefined) return false;
  if (apiKey.trim()) await provider.storeApiKey(apiKey);
  else if (!(await provider.hasApiKey())) {
    void vscode.window.showWarningMessage('尚未保存 Claude / Anthropic API Key，配置没有生效。');
    return false;
  }
  const config = vscode.workspace.getConfiguration('codetta');
  await config.update('anthropicBaseUrl', baseUrl.trim(), vscode.ConfigurationTarget.Global);
  await config.update('anthropicModel', model.trim(), vscode.ConfigurationTarget.Global);
  try {
    await testConnection(provider, false);
    await config.update('provider', 'anthropic-compatible', vscode.ConfigurationTarget.Global);
    if (context) await offerAutomaticProjectConsent(context, provider);
    void vscode.window.showInformationMessage(`Claude 连接成功，当前模型：${model.trim()}。`);
    return true;
  } catch {
    const choice = await vscode.window.showWarningMessage(
      '连接测试失败，但地址、模型和 Key 已安全保存。可以仍切换到该 Provider，等服务或网络恢复后直接重试。Codetta 不会关闭 TLS 证书校验。',
      '仍保存并切换', '保持当前 Provider',
    );
    if (choice !== '仍保存并切换') return false;
    await config.update('provider', 'anthropic-compatible', vscode.ConfigurationTarget.Global);
    void vscode.window.showInformationMessage(`已保存 Claude 配置并切换 Provider；当前模型：${model.trim()}。连接恢复后运行“Codetta: Test AI Connection”。`);
    return true;
  }
}

async function configureByok(provider: OpenAICompatibleProvider, context?: vscode.ExtensionContext): Promise<boolean> {
  const preset = await vscode.window.showQuickPick(providerPresets.map((item) => ({ label: item.label, description: item.description, item })), {
    title: 'Codetta API 设置 1/2 · 选择服务商',
    placeHolder: '常用服务商会自动填写接口地址和推荐模型；只有“其他”需要高级参数。',
  });
  if (!preset) return false;
  const existing = readConfiguration();
  let baseUrl = preset.item.baseUrl;
  let model = preset.item.model;
  if (preset.item.id === 'custom') {
    const customBaseUrl = await vscode.window.showInputBox({
      title: 'Codetta 高级 API 设置 2/4 · Base URL',
      value: existing.baseUrl,
      prompt: '请和服务商控制台显示的地域、计费方案保持一致；远程地址必须使用 HTTPS。',
      ignoreFocusOut: true,
      validateInput: (value) => validateProviderUrl(value),
    });
    if (customBaseUrl === undefined) return false;
    const customModel = await vscode.window.showInputBox({
      title: 'Codetta 高级 API 设置 3/4 · 模型 ID',
      value: existing.model,
      prompt: '填写服务商控制台中可调用的精确模型 ID。',
      ignoreFocusOut: true,
      validateInput: (value) => value.trim() ? undefined : '模型 ID 不能为空。',
    });
    if (customModel === undefined) return false;
    baseUrl = customBaseUrl;
    model = customModel;
  }
  const apiKey = await vscode.window.showInputBox({
    title: preset.item.id === 'custom'
      ? `Codetta 高级 API 设置 4/4 · ${preset.item.label} API Key`
      : `Codetta API 设置 2/2 · ${preset.item.label} API Key`,
    password: true,
    prompt: preset.item.id === 'custom'
      ? 'Key 只保存到 VS Code Secret Storage，不写入设置、项目文件或 Git。留空会保留已有 Key。'
      : `将自动使用 ${model}。Key 只保存到 VS Code Secret Storage；留空会保留已有 Key。`,
    ignoreFocusOut: true,
  });
  if (apiKey === undefined) return false;
  if (apiKey.trim()) await provider.storeApiKey(apiKey);
  else if (!(await provider.hasApiKey())) {
    void vscode.window.showWarningMessage('尚未保存 API Key，配置没有生效。');
    return false;
  }
  const config = vscode.workspace.getConfiguration('codetta');
  await config.update('providerBaseUrl', baseUrl.trim(), vscode.ConfigurationTarget.Global);
  await config.update('providerModel', model.trim(), vscode.ConfigurationTarget.Global);
  try {
    await testConnection(provider, false);
    await config.update('provider', 'openai-compatible', vscode.ConfigurationTarget.Global);
    if (context) await offerAutomaticProjectConsent(context, provider);
    void vscode.window.showInformationMessage('AI 连接成功。调用可能计入服务商账户的模型费用。');
    return true;
  } catch {
    return false;
  }
}

function validateProviderUrl(value: string): string | undefined {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return '请输入完整地址，例如 https://api.example.com/v1。';
  }
  const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return '远程 API 必须使用 HTTPS。';
  if (url.username || url.password || url.search || url.hash) return '地址中不能包含账号、密码、查询参数或 # 片段。';
  return undefined;
}

async function offerAutomaticProjectConsent(context: vscode.ExtensionContext, provider: ExplanationProvider): Promise<void> {
  const choice = await vscode.window.showInformationMessage(
    `是否允许 Codetta 在打开项目后自动使用 ${provider.label} 增强“项目导览”？代码逐句讲解会按当前 AI 设置自动工作；项目导览只发送筛选、脱敏后的高价值片段。`,
    '允许自动增强项目导览', '暂不允许',
  );
  const consented = context.workspaceState.get<Readonly<Record<string, boolean>>>(projectConsentKey, {});
  const prompted = context.workspaceState.get<Readonly<Record<string, boolean>>>(projectConsentPromptedKey, {});
  await context.workspaceState.update(projectConsentPromptedKey, { ...prompted, [provider.id]: true });
  if (choice === '允许自动增强项目导览') {
    await context.workspaceState.update(projectConsentKey, { ...consented, [provider.id]: true });
  }
}

async function testConnection(provider: ExplanationProvider, swallow = true): Promise<void> {
  try {
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Codetta 正在测试 ${provider.label}…`, cancellable: false }, () => provider.testConnection());
    if (swallow) void vscode.window.showInformationMessage(`${provider.label} 连接成功。`);
  } catch (error) {
    const message = error instanceof ProviderError ? error.message : 'AI 连接失败。';
    void vscode.window.showWarningMessage(message);
    throw error;
  }
}

async function configureCurrentFile(store: FilePolicyStore): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return;
  const pathLabel = vscode.workspace.asRelativePath(editor.document.uri, false);
  const extension = policyExtension(editor.document.uri.fsPath);
  const selected = await vscode.window.showQuickPick([
    { label: readConfiguration().autoExplainAll ? '$(check) 默认全部自动讲解：已开启' : '默认全部自动讲解：已关闭', description: '总开关；开启时无需逐类配置', scope: 'all' as const, decision: undefined },
    { label: '只为当前文件开启解释', description: pathLabel, scope: 'file' as const, decision: 'allow' as const },
    { label: '只为当前文件关闭解释', description: pathLabel, scope: 'file' as const, decision: 'deny' as const },
    { label: '恢复当前文件默认规则', description: pathLabel, scope: 'file' as const, decision: undefined },
    { label: `以后所有 ${extension} 文件都开启`, description: '全局规则', scope: 'extension' as const, decision: 'allow' as const },
    { label: `以后所有 ${extension} 文件都关闭`, description: '全局规则', scope: 'extension' as const, decision: 'deny' as const },
    { label: `恢复 ${extension} 的默认规则`, description: '全局规则', scope: 'extension' as const, decision: undefined },
  ], { title: 'Codetta 当前文件规则' });
  if (!selected) return;
  if (selected.scope === 'all') {
    await vscode.commands.executeCommand('codetta.toggleAutoShow');
    return;
  }
  if (selected.scope === 'file') await store.setCurrentFile(editor.document.uri.fsPath, selected.decision);
  else await store.setExtension(extension, selected.decision);
  void vscode.window.showInformationMessage('文件解释规则已更新；源码内容没有变化。');
}

async function selectLevel(): Promise<void> {
  const current = readConfiguration().level;
  const selected = await vscode.window.showQuickPick(([1, 2, 3, 4, 5] as ReaderLevel[]).map((level) => ({
    label: `${level === current ? '$(check) ' : ''}L${level} · ${levelLabels[level].zh}`, description: levelLabels[level].en, level,
  })), { title: 'Codetta 解释程度', placeHolder: '基础等级只是起点，长期偏好会继续适配你。' });
  if (selected) await vscode.workspace.getConfiguration('codetta').update('level', selected.level, vscode.ConfigurationTarget.Global);
}

async function selectLanguage(): Promise<void> {
  const value = await pickLanguage('Codetta 解释语言');
  if (value) await vscode.workspace.getConfiguration('codetta').update('explanationLanguage', value, vscode.ConfigurationTarget.Global);
}

async function pickLanguage(title: string): Promise<string | undefined> {
  return (await vscode.window.showQuickPick([
    { value: 'zh-CN', label: '简体中文' }, { value: 'en', label: 'English' }, { value: 'auto', label: '跟随编辑器' },
    { value: 'zh-TW', label: '繁體中文' }, { value: 'ja', label: '日本語' }, { value: 'ko', label: '한국어' },
    { value: 'es', label: 'Español' }, { value: 'fr', label: 'Français' }, { value: 'de', label: 'Deutsch' },
  ], { title }))?.value;
}

async function selectAppearance(): Promise<void> {
  const current = readConfiguration().appearance;
  const selected = await vscode.window.showQuickPick([
    { label: `${current === 'auto' ? '$(check) ' : ''}Auto`, value: 'auto' },
    { label: `${current === 'light' ? '$(check) ' : ''}Light`, value: 'light' },
    { label: `${current === 'dark' ? '$(check) ' : ''}Dark`, value: 'dark' },
  ], { title: 'Codetta 外观模式' });
  if (selected) await vscode.workspace.getConfiguration('codetta').update('appearance', selected.value, vscode.ConfigurationTarget.Global);
}

async function selectAccent(): Promise<void> {
  const current = readConfiguration().accent;
  const selected = await vscode.window.showQuickPick([
    { label: `${current === 'rose-mist' ? '$(check) ' : ''}Rose Mist`, description: '柔和、温暖的低饱和粉', value: 'rose-mist' },
    { label: `${current === 'lilac-veil' ? '$(check) ' : ''}Lilac Veil`, description: '轻柔的浅紫', value: 'lilac-veil' },
    { label: `${current === 'azure-glass' ? '$(check) ' : ''}Azure Glass`, description: '清晰、专业的冷蓝', value: 'azure-glass' },
    { label: `${current === 'neutral' ? '$(check) ' : ''}Neutral`, description: '接近编辑器原生的中性灰', value: 'neutral' },
  ], { title: 'Codetta Accent' });
  if (selected) await vscode.workspace.getConfiguration('codetta').update('accent', selected.value, vscode.ConfigurationTarget.Global);
}

async function quickActions(): Promise<void> {
  const config = readConfiguration();
  const selected = await vscode.window.showQuickPick([
    { label: config.enabled ? '关闭 Codetta' : '开启 Codetta', command: 'codetta.toggle' },
    { label: config.autoExplainAll ? '默认全部自动讲解 · 已开启' : '默认全部自动讲解 · 已关闭', command: 'codetta.toggleAutoShow' },
    { label: config.autoProjectOverview ? '自动项目导览 · 已开启' : '自动项目导览 · 已关闭', command: 'codetta.toggleAutoProjectOverview' },
    { label: config.autoProjectAiEnhancement ? '项目导览 AI 增强 · 已开启' : '项目导览 AI 增强 · 已关闭', command: 'codetta.toggleAutoProjectAiEnhancement' },
    { label: `解释程度 · L${config.level}`, command: 'codetta.selectLevel' },
    { label: `解释语言 · ${config.language}`, command: 'codetta.selectLanguage' },
    { label: `AI · ${config.provider}`, command: 'codetta.configureProvider' },
    { label: `外观 · ${config.appearance}`, command: 'codetta.selectAppearance' },
    { label: `Accent · ${config.accent}`, command: 'codetta.selectAccent' },
    { label: '我的阅读偏好', command: 'codetta.openPreferences' },
    { label: '打开中文使用手册', command: 'codetta.openUserGuide' },
  ], { title: 'Codetta' });
  if (selected) await vscode.commands.executeCommand(selected.command);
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
  const categories = new Set<KnowledgeCategory>([...(Object.keys(profile) as KnowledgeCategory[]), ...(Object.keys(rules) as KnowledgeCategory[])]);
  if (!categories.size) {
    void vscode.window.showInformationMessage('尚未形成长期偏好。对解释使用“多讲这类”或“少讲这类”后会出现在这里。');
    return;
  }
  const selected = await vscode.window.showQuickPick([...categories].map((category) => ({
    label: categoryLabels[category].zh,
    description: rules[category] === 'always' ? '始终解释' : rules[category] === 'never' ? '不再解释' : (profile[category] ?? 0) > 0 ? `多讲 +${profile[category]}` : `少讲 ${profile[category]}`,
    category,
  })), { title: '我的阅读偏好 · 选择一项可恢复默认' });
  if (!selected) return;
  const reset = await vscode.window.showWarningMessage(`恢复“${selected.label}”的默认解释频率？`, { modal: false }, '恢复默认');
  if (reset) await preferences.reset('global', preferenceContext(vscode.window.activeTextEditor?.document), selected.category);
}

async function openFile(relativePath: string, line?: number): Promise<void> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder || typeof relativePath !== 'string') return;
  const uri = vscode.Uri.joinPath(folder.uri, ...relativePath.split('/'));
  try {
    const document = await vscode.workspace.openTextDocument(uri);
    const safeLine = Math.max(0, Math.min(document.lineCount - 1, (line ?? 1) - 1));
    const editor = await vscode.window.showTextDocument(document, { preview: true, selection: new vscode.Range(safeLine, 0, safeLine, 0) });
    editor.revealRange(new vscode.Range(safeLine, 0, safeLine, 0), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  } catch {
    void vscode.window.showWarningMessage(`无法打开项目证据：${relativePath}`);
  }
}

function normalizeOverview(value: ProjectOverview): ProjectOverview {
  return { ...value, coreFlow: value.coreFlow ?? [], modules: value.modules ?? [], commands: value.commands ?? [], keyParameters: value.keyParameters ?? [], uncertainties: value.uncertainties ?? [] };
}

function preferenceContext(document?: vscode.TextDocument): PreferenceContext {
  return { languageId: document?.languageId ?? 'unknown', projectKey: workspaceIdentity(), fileUri: document?.uri.toString() ?? 'no-file' };
}

function register(context: vscode.ExtensionContext, command: string, callback: (...args: any[]) => unknown): void {
  context.subscriptions.push(vscode.commands.registerCommand(command, callback));
}

function safeMessage(error: unknown): string {
  return error instanceof Error ? error.message.replace(/[A-Za-z0-9_-]{20,}/g, '<redacted>').slice(0, 240) : '未知错误';
}

async function updateEnabledContext(): Promise<void> {
  await vscode.commands.executeCommand('setContext', 'codetta.enabled', readConfiguration().enabled);
}
