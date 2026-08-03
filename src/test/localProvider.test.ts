import assert from 'node:assert/strict';
import test from 'node:test';
import { createInstantCandidate } from '../reader/analyzer';
import { LocalExplanationProvider } from '../services/localProvider';

test('local provider emits Chinese and English without network access', async () => {
  const candidate = createInstantCandidate('const total = price * quantity;', 0);
  const provider = new LocalExplanationProvider();
  const base = {
    documentUri: 'file:///fixture.ts',
    languageId: 'typescript',
    documentVersion: 1,
    level: 4 as const,
    depth: 2 as const,
    contextStartLine: 0,
    context: candidate.code,
    candidates: [candidate],
    mode: 'selection' as const,
  };
  const chinese = await provider.explain({ ...base, targetLanguage: 'zh-CN' });
  const english = await provider.explain({ ...base, targetLanguage: 'en' });
  assert.match(chinese[0]?.summary ?? '', /更新/);
  assert.match(english[0]?.summary ?? '', /updates/i);
  assert.equal(chinese[0]?.source, 'local');
});
