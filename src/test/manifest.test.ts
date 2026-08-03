import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

interface Manifest {
  readonly version?: string;
  readonly icon?: string;
  readonly contributes?: {
    readonly commands?: Array<{ readonly command?: string; readonly title?: string; readonly category?: string }>;
    readonly views?: Record<string, Array<{ readonly id?: string; readonly type?: string }>>;
    readonly configuration?: { readonly properties?: Record<string, { readonly enum?: readonly string[] }> };
  };
}

test('release manifest exposes one dashboard and all provider modes without duplicate commands', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as Manifest;
  const contributions = manifest.contributes?.commands ?? [];
  const commands = contributions.map((item) => item.command).filter(Boolean);
  assert.equal(manifest.version, '1.0.0');
  assert.equal(new Set(commands).size, commands.length);
  assert.ok(contributions.every((item) => item.category === 'Codetta'));
  assert.ok(contributions.every((item) => !item.title?.startsWith('Codetta:')));
  assert.deepEqual(manifest.contributes?.views?.codetta, [{ id: 'codetta.dashboard', name: 'Code Understanding', type: 'webview' }]);
  assert.deepEqual(manifest.contributes?.configuration?.properties?.['codetta.provider']?.enum, ['local', 'editor-ai', 'openai-compatible']);
  assert.ok(manifest.icon && existsSync(manifest.icon));
});

test('dashboard uses a nonce-based content security policy', () => {
  const source = readFileSync('src/ui/dashboard.ts', 'utf8');
  assert.match(source, /Content-Security-Policy/);
  assert.match(source, /style-src 'nonce-\$\{nonce\}'/);
  assert.match(source, /script-src 'nonce-\$\{nonce\}'/);
});

test('extension source contains no API that writes into an opened workspace', () => {
  const sourceFiles = [
    'src/extension.ts', 'src/project/scanner.ts', 'src/reader/controller.ts', 'src/reader/renderer.ts',
    'src/services/cache.ts', 'src/services/filePolicy.ts', 'src/services/preferences.ts', 'src/services/providers.ts',
  ];
  const combined = sourceFiles.map((file) => readFileSync(file, 'utf8')).join('\n');
  assert.doesNotMatch(combined, /workspace\.fs\.writeFile|new\s+vscode\.WorkspaceEdit|workspace\.applyEdit|writeFileSync|createWriteStream/);
});
