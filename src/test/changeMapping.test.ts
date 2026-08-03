import assert from 'node:assert/strict';
import test from 'node:test';
import type { Explanation } from '../core/types';
import { mapExplanationsThroughChanges } from '../reader/changeMapping';

function explanation(id: string, line: number): Explanation {
  return { id, line, endLine: line, category: 'data-flow', kind: 'line', summary: id, detail: id, evidence: id, confidence: 'high', source: 'local' };
}

test('editing one semantic unit removes only its explanation and shifts later stable items', () => {
  const result = mapExplanationsThroughChanges(
    [explanation('before', 2), explanation('changed', 5), explanation('after', 10)],
    [{ startLine: 5, endLine: 5, insertedLineCount: 2, emptyRange: false }],
  );
  assert.deepEqual(result.map((item) => [item.id, item.line]), [['before', 2], ['after', 12]]);
});

test('editing text without adding lines does not move unrelated explanations', () => {
  const result = mapExplanationsThroughChanges(
    [explanation('before', 1), explanation('after', 8)],
    [{ startLine: 4, endLine: 4, insertedLineCount: 0, emptyRange: false }],
  );
  assert.deepEqual(result.map((item) => item.line), [1, 8]);
});
