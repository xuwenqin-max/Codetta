import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeText, createInstantCandidate } from '../reader/analyzer';

test('L1 keeps high-value embedded concurrency but filters basic await teaching', () => {
  const text = [
    '__disable_irq();',
    'const user = await getUser(id);',
    '__enable_irq();',
  ].join('\n');
  const result = analyzeText(text, 'c', { level: 1, density: 1 });
  assert.equal(result.length, 2);
  assert.ok(result.every((item) => item.category === 'embedded'));
});

test('L5 explains worthwhile async and guards without explaining braces or imports', () => {
  const text = [
    "import { getUser } from './users';",
    'const user = await getUser(id);',
    'if (!user) {',
    '  return unauthorized();',
    '}',
  ].join('\n');
  const result = analyzeText(text, 'typescript', { level: 5, density: 1 });
  assert.ok(result.some((item) => item.category === 'language-semantics'));
  assert.ok(result.some((item) => item.category === 'control-flow'));
  assert.ok(!result.some((item) => item.code.startsWith('import')));
  assert.ok(!result.some((item) => item.code === '}'));
});

test('an existing substantial comment suppresses a duplicate teaching explanation', () => {
  const text = [
    '// Wait for the user lookup before checking permissions.',
    'const user = await getUser(id);',
  ].join('\n');
  const result = analyzeText(text, 'typescript', { level: 5, density: 1 });
  assert.deepEqual(result, []);
});

test('a numeric code-comment mismatch remains visible at every reader level', () => {
  const text = [
    '// Retry the request 3 times before giving up.',
    'if (attempts >= 5) {',
  ].join('\n');
  const result = analyzeText(text, 'typescript', {
    level: 1,
    density: 0.4,
    categoryAdjustments: { 'correctness-risk': -2 },
  });
  assert.equal(result.length, 1);
  assert.equal(result[0]?.kind, 'warning');
  assert.match(result[0]?.summary.zh ?? '', /3/);
  assert.match(result[0]?.summary.zh ?? '', /5/);
});

test('Instant Explain creates an honest temporary fallback for ordinary assignments', () => {
  const candidate = createInstantCandidate('const total = price * quantity;', 7);
  assert.equal(candidate.line, 7);
  assert.equal(candidate.category, 'data-flow');
  assert.match(candidate.summary.zh, /total/);
  assert.match(candidate.detail.zh, /临时解释/);
});

test('network effects take precedence over generic await mechanics on the same line', () => {
  const result = analyzeText('const data = await fetch(url);', 'typescript', { level: 5, density: 1 });
  assert.equal(result.length, 1);
  assert.equal(result[0]?.category, 'side-effect');
});

test('explicit category rules can always show or suppress teaching explanations', () => {
  const always = analyzeText('const user = await getUser(id);', 'typescript', {
    level: 1,
    density: 1,
    alwaysCategories: new Set(['language-semantics']),
  });
  assert.equal(always.length, 1);

  const suppressed = analyzeText('const data = await fetch(url);', 'typescript', {
    level: 5,
    density: 1,
    suppressedCategories: new Set(['side-effect']),
  });
  assert.deepEqual(suppressed, []);
});

test('important correctness warnings survive a never-explain teaching rule', () => {
  const result = analyzeText('// Retry 3 times.\nif (attempts >= 5) {', 'typescript', {
    level: 1,
    density: 0.4,
    suppressedCategories: new Set(['correctness-risk']),
  });
  assert.equal(result.length, 1);
  assert.equal(result[0]?.warning, true);
});
