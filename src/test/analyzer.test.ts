import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeText, createInstantCandidate, isL5ExplainableLine } from '../reader/analyzer';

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

test('Python analysis catches context-managed resources and mutable default state', () => {
  const result = analyzeText('def collect(items=[]):\n    with open(path) as stream:\n        return stream.read()', 'python', { level: 5, density: 1 });
  assert.ok(result.some((item) => item.warning && /可变默认参数/.test(item.summary.zh)));
  assert.ok(result.some((item) => item.category === 'language-semantics' && /资源/.test(item.summary.zh)));
});

test('C and C++ analysis prioritizes memory ownership and hardware effects', () => {
  const result = analyzeText('uint8_t *buffer = malloc(size);\nGPIOA->ODR |= MASK;\nfree(buffer);', 'c', { level: 1, density: 1 });
  assert.equal(result.length, 3);
  assert.ok(result.some((item) => item.category === 'embedded'));
  assert.ok(result.filter((item) => item.category === 'correctness-risk').length >= 2);
});

test('TypeScript analysis explains reactive state and long-lived event callbacks', () => {
  const result = analyzeText('setState(next);\nwindow.addEventListener("resize", updateLayout);', 'typescript', { level: 3, density: 1 });
  assert.ok(result.some((item) => item.category === 'data-flow'));
  assert.ok(result.some((item) => item.category === 'side-effect'));
});

test('Java analysis recognizes framework annotations and concurrency boundaries', () => {
  const result = analyzeText('@Transactional\npublic synchronized void transfer() {', 'java', { level: 2, density: 1 });
  assert.ok(result.some((item) => item.category === 'api-framework'));
  assert.ok(result.some((item) => item.category === 'concurrency'));
});

test('semantic explanation identity remains stable when code is moved', () => {
  const first = analyzeText('const user = await getUser(id);', 'typescript', { level: 5, density: 1 }, 2);
  const moved = analyzeText('const user = await getUser(id);', 'typescript', { level: 5, density: 1 }, 42);
  assert.equal(first[0]?.id, moved[0]?.id);
  assert.notEqual(first[0]?.line, moved[0]?.line);
});

test('L5 stays selective while showing materially more than L1', () => {
  const text = ['const value = 1;', 'for (const item of items) {', '  await save(item);', '}', 'return value;'].join('\n');
  const l1 = analyzeText(text, 'typescript', { level: 1, density: 1 });
  const l5 = analyzeText(text, 'typescript', { level: 5, density: 1 });
  assert.ok(l5.length > l1.length);
  assert.ok(l5.length < text.split('\n').length);
});

test('L5 exhaustive coverage includes every non-empty code line, including delimiters', () => {
  const lines = [
    "import { run } from './runner';",
    'if (ready) {',
    '  run();',
    '}',
    '  // human-written comment',
    '',
  ];
  assert.deepEqual(lines.map((line) => isL5ExplainableLine(line, 'typescript')), [true, true, true, true, false, false]);
});

test('local visible-region analysis stays fast on a large synthetic file', () => {
  const text = Array.from({ length: 10_000 }, (_, index) => index % 20 === 0 ? `const value${index} = await load(${index});` : `const value${index} = ${index};`).join('\n');
  const started = performance.now();
  const result = analyzeText(text, 'typescript', { level: 5, density: 1 });
  const elapsed = performance.now() - started;
  assert.ok(result.length > 100);
  assert.ok(elapsed < 1_500, `analysis took ${elapsed.toFixed(1)}ms`);
});
