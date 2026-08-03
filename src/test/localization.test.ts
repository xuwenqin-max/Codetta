import assert from 'node:assert/strict';
import test from 'node:test';
import { localCandidateText } from '../core/localization';
import { createInstantCandidate } from '../reader/analyzer';

test('local provider has a non-empty deterministic path for every offered explanation language', () => {
  const candidate = createInstantCandidate('const total = price * quantity;', 0);
  for (const language of ['zh-CN', 'en', 'zh-TW', 'ja', 'ko', 'es', 'fr', 'de']) {
    const result = localCandidateText(candidate, language);
    assert.ok(result.summary.trim(), language);
    assert.ok(result.detail.trim(), language);
  }
});

test('secondary local languages do not silently claim to be English output', () => {
  const candidate = createInstantCandidate('runTask();', 0);
  assert.match(localCandidateText(candidate, 'ja').summary, /この行/);
  assert.match(localCandidateText(candidate, 'ko').summary, /이 줄/);
  assert.match(localCandidateText(candidate, 'es').summary, /Esta línea/);
  assert.match(localCandidateText(candidate, 'fr').summary, /Cette ligne/);
  assert.match(localCandidateText(candidate, 'de').summary, /Diese Zeile/);
});
