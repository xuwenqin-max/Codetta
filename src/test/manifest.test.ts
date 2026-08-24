import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

interface Manifest {
  readonly version?: string;
  readonly icon?: string;
  readonly contributes?: {
    readonly commands?: Array<{ readonly command?: string; readonly title?: string; readonly category?: string }>;
    readonly views?: Record<string, Array<{ readonly id?: string; readonly name?: string; readonly type?: string; readonly visibility?: string }>>;
    readonly configuration?: { readonly properties?: Record<string, { readonly enum?: readonly string[]; readonly default?: unknown }> };
  };
}

test('release manifest exposes one dashboard and all provider modes without duplicate commands', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as Manifest;
  const contributions = manifest.contributes?.commands ?? [];
  const commands = contributions.map((item) => item.command).filter(Boolean);
  assert.equal(manifest.version, '1.2.1');
  assert.equal(new Set(commands).size, commands.length);
  assert.ok(contributions.every((item) => item.category === 'Codetta'));
  assert.ok(contributions.every((item) => !item.title?.startsWith('Codetta:')));
  assert.deepEqual(manifest.contributes?.views?.codetta, [{ id: 'codetta.dashboard', name: 'Code Understanding', type: 'webview' }]);
  assert.deepEqual(manifest.contributes?.views?.explorer, [{ id: 'codetta.projectMap', name: 'Codetta 项目导览', when: 'workspaceFolderCount > 0', visibility: 'visible' }]);
  assert.deepEqual(manifest.contributes?.configuration?.properties?.['codetta.provider']?.enum, ['local', 'editor-ai', 'openai-compatible', 'anthropic-compatible']);
  assert.equal(manifest.contributes?.configuration?.properties?.['codetta.provider']?.default, 'editor-ai');
  assert.equal(manifest.contributes?.configuration?.properties?.['codetta.autoExplainAll']?.default, true);
  assert.equal(manifest.contributes?.configuration?.properties?.['codetta.autoProjectOverview']?.default, true);
  assert.equal(manifest.contributes?.configuration?.properties?.['codetta.autoProjectAiEnhancement']?.default, true);
  assert.ok(manifest.icon && existsSync(manifest.icon));
  assert.ok(existsSync('用户使用手册.md'));
  assert.equal(existsSync('INSTALLATION.md'), false);
  assert.ok(commands.includes('codetta.openUserGuide'));
});

test('automatic explanations activate independently of the Codetta sidebar', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as Manifest & { readonly activationEvents?: readonly string[] };
  const extension = readFileSync('src/extension.ts', 'utf8');
  const controller = readFileSync('src/reader/controller.ts', 'utf8');
  assert.ok(manifest.activationEvents?.includes('onStartupFinished'));
  assert.ok(manifest.activationEvents?.includes('onLanguage:typescript'));
  assert.ok(manifest.activationEvents?.includes('onLanguage:python'));
  assert.ok(!manifest.activationEvents?.includes('onView:codetta.dashboard'));
  assert.match(extension, /void controller\.refresh\(\);/);
  assert.match(extension, /generateOverview\(context, scanner, dashboard, projectMap, providerFor, true\)/);
  assert.match(controller, /onDidChangeActiveTextEditor\(\(\) => void this\.refresh\(\)\)/);
  assert.match(controller, /filePolicy\.canExplain[\s\S]{0,160}Boolean\(options\.manual\)/);
  assert.match(controller, /pendingByDocument[\s\S]{0,900}renderer\.setLoading/);
});

test('dashboard uses a nonce-based content security policy', () => {
  const source = readFileSync('src/ui/dashboard.ts', 'utf8');
  assert.match(source, /Content-Security-Policy/);
  assert.match(source, /style-src 'nonce-\$\{nonce\}'/);
  assert.match(source, /script-src 'nonce-\$\{nonce\}'/);
});

test('beginner user guide stays discoverable and covers the release-critical workflow', () => {
  const guide = readFileSync('用户使用手册.md', 'utf8');
  const ignore = readFileSync('.vscodeignore', 'utf8');
  assert.match(guide, /不要直接双击/);
  assert.match(guide, /默认全部自动讲解/);
  assert.match(guide, /Editor AI/);
  assert.match(guide, /BYOK/);
  assert.match(guide, /Claude \/ Anthropic/);
  assert.match(guide, /打开代码后没有解释/);
  assert.match(guide, /隐私、数据和费用/);
  assert.doesNotMatch(ignore, /^用户使用手册\.md$/m);
});

test('extension source contains no API that writes into an opened workspace', () => {
  const sourceFiles = [
    'src/extension.ts', 'src/project/scanner.ts', 'src/reader/controller.ts', 'src/reader/renderer.ts',
    'src/services/cache.ts', 'src/services/filePolicy.ts', 'src/services/preferences.ts', 'src/services/providers.ts',
  ];
  const combined = sourceFiles.map((file) => readFileSync(file, 'utf8')).join('\n');
  assert.doesNotMatch(combined, /workspace\.fs\.writeFile|new\s+vscode\.WorkspaceEdit|workspace\.applyEdit|writeFileSync|createWriteStream/);
});

test('onboarding is AI-first without blocking extension activation or pre-consent upload', () => {
  const source = readFileSync('src/extension.ts', 'utf8');
  assert.match(source, /使用编辑器已有 AI（推荐）/);
  assert.match(source, /void controller\.refresh\(\);[\s\S]{0,300}void offerOnboarding/);
  assert.match(source, /if \(id !== 'local' && !aiSelectionIsExplicit\) return localProvider/);
  assert.match(source, /!hasExplicitProviderSetting\(\)[\s\S]{0,500}update\('provider', 'local'/);
});
