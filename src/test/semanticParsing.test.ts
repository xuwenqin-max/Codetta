import assert from 'node:assert/strict';
import test from 'node:test';
import type { ExplanationRequest } from '../core/types';
import { createInstantCandidate } from '../reader/analyzer';
import { parseSemanticExplanationResponse } from '../services/semanticParsing';

function request(overrides: Partial<ExplanationRequest> = {}): ExplanationRequest {
  return {
    documentUri: 'file:///workspace/orders.ts',
    languageId: 'typescript',
    documentVersion: 1,
    level: 4,
    depth: 2,
    targetLanguage: 'zh-CN',
    contextStartLine: 9,
    context: [
      'export async function submitOrder(order: Order) {',
      '  const priced = await priceOrder(order);',
      '  await repository.save(priced);',
      '  return priced.id;',
      '}',
    ].join('\n'),
    candidates: [],
    mode: 'reader',
    maxExplanations: 4,
    ...overrides,
  };
}

test('AI may choose a function-level semantic explanation beyond local rule candidates', () => {
  const result = parseSemanticExplanationResponse(JSON.stringify({ explanations: [{
    line: 10,
    endLine: 14,
    category: 'domain-logic',
    kind: 'function',
    summary: '完成订单定价并持久化，返回的编号供后续流程引用。',
    detail: '函数把定价和保存串成一次提交过程；当前片段不足以证明失败后的补偿策略。',
    confidence: 'medium',
  }] }), request());
  assert.equal(result.length, 1);
  assert.equal(result[0]?.line, 9);
  assert.equal(result[0]?.endLine, 13);
  assert.equal(result[0]?.category, 'domain-logic');
  assert.equal(result[0]?.source, 'ai');
});

test('semantic parsing rejects invented lines and unknown categories', () => {
  const result = parseSemanticExplanationResponse(JSON.stringify({ explanations: [
    { line: 999, category: 'domain-logic', kind: 'line', summary: 'invented' },
    { line: 10, category: 'not-a-category', kind: 'function', summary: 'invalid' },
    { line: 12, category: 'data-flow', kind: 'line', summary: '保存定价结果，后续可以按编号读取。' },
  ] }), request());
  assert.deepEqual(result.map((item) => item.line), [11]);
});

test('only a local correctness candidate can carry warning authority', () => {
  const warning = { ...createInstantCandidate('return limit;', 11), warning: true, kind: 'warning' as const };
  const result = parseSemanticExplanationResponse(JSON.stringify({ explanations: [
    { line: 10, category: 'correctness-risk', kind: 'warning', summary: 'AI guessed a warning.' },
    { id: warning.id, line: 12, category: 'correctness-risk', kind: 'warning', summary: '本地证据确认这里需要复核。' },
  ] }), request({ candidates: [warning] }));
  assert.equal(result[0]?.warning, undefined);
  assert.equal(result[0]?.kind, 'function');
  assert.equal(result[1]?.warning, true);
  assert.equal(result[1]?.kind, 'warning');
});
