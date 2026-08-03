import type { Explanation } from '../core/types';

export interface LineChange {
  readonly startLine: number;
  readonly endLine: number;
  readonly insertedLineCount: number;
  readonly emptyRange: boolean;
}

export function mapExplanationsThroughChanges(
  current: readonly Explanation[],
  changes: readonly LineChange[],
): readonly Explanation[] {
  const ordered = [...changes].sort((left, right) => left.startLine - right.startLine || left.endLine - right.endLine);
  const moved: Explanation[] = [];
  for (const item of current) {
    let removed = false;
    let lineDelta = 0;
    for (const change of ordered) {
      const delta = change.insertedLineCount - (change.endLine - change.startLine);
      if (item.endLine < change.startLine) continue;
      if (item.line > change.endLine || (change.emptyRange && item.line > change.startLine)) {
        lineDelta += delta;
        continue;
      }
      removed = true;
      break;
    }
    if (!removed) moved.push({ ...item, line: item.line + lineDelta, endLine: item.endLine + lineDelta });
  }
  return moved;
}
