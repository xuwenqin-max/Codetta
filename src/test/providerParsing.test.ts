import assert from 'node:assert/strict';
import test from 'node:test';
import type { ProjectAnalysisRequest, ProjectOverview } from '../core/types';
import { parseProjectOverviewResponse, ProviderPayloadError } from '../services/providerParsing';

const localOverview: ProjectOverview = {
  projectType: 'TypeScript 工程', summary: 'Local summary',
  entryPoints: [{ relativePath: 'src/main.ts', reason: 'entry', line: 1 }],
  readingPath: [{ relativePath: 'src/main.ts', reason: 'read', line: 1 }],
  coreFlow: [], modules: [],
  commands: [{ label: 'test', command: 'npm test', evidence: { relativePath: 'package.json', reason: 'script', line: 8 } }],
  keyParameters: [], uncertainties: ['Local uncertainty'], excludedCounts: {}, generatedAt: 1, source: 'local',
};

const request: ProjectAnalysisRequest = {
  targetLanguage: 'en', projectType: localOverview.projectType, localOverview,
  evidence: [
    { relativePath: 'src/main.ts', reason: 'entry', excerpt: 'export function main() {}' },
    { relativePath: 'package.json', reason: 'build', excerpt: '"test": "node --test"\nnpm test' },
  ],
};

test('AI project parsing rejects hallucinated files and unsupported commands', () => {
  const result = parseProjectOverviewResponse(JSON.stringify({
    summary: 'Evidence-backed summary',
    coreFlow: [
      { relativePath: 'src/main.ts', line: 1, reason: 'verified entry' },
      { relativePath: 'src/invented.ts', line: 5, reason: 'hallucinated' },
    ],
    modules: [
      { name: 'main', responsibility: 'starts app', evidence: [{ relativePath: 'src/main.ts', reason: 'function' }] },
      { name: 'ghost', responsibility: 'invented', evidence: [{ relativePath: 'ghost.ts', reason: 'none' }] },
    ],
    commands: [
      { label: 'test', command: 'npm test', evidence: { relativePath: 'package.json', reason: 'script' } },
      { label: 'destroy', command: 'rm -rf /', evidence: { relativePath: 'package.json', reason: 'invented' } },
    ],
    fileSummaries: [
      { relativePath: 'src/main.ts', summary: 'Starts the verified flow', detail: 'Defines the supplied main function.' },
      { relativePath: 'src/invented.ts', summary: 'Invented', detail: 'Must be rejected.' },
    ],
    keyParameters: [], uncertainties: ['AI uncertainty'],
  }), request);
  assert.deepEqual(result.coreFlow.map((item) => item.relativePath), ['src/main.ts']);
  assert.deepEqual(result.modules.map((item) => item.name), ['main']);
  assert.deepEqual(result.commands.map((item) => item.command), ['npm test']);
  assert.deepEqual(result.fileSummaries?.map((item) => item.relativePath), ['src/main.ts']);
  assert.ok(result.uncertainties.includes('Local uncertainty'));
});

test('malformed AI project payload fails closed with a human-readable error', () => {
  assert.throws(() => parseProjectOverviewResponse('not json', request), ProviderPayloadError);
});
