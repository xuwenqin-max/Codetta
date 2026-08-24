import { createHash } from 'node:crypto';
import * as vscode from 'vscode';
import type { Explanation, ExplanationRequest } from '../core/types';

interface CacheEntry {
  readonly value: readonly Explanation[];
  readonly at: number;
}

type CacheState = Readonly<Record<string, CacheEntry>>;

const storageKey = 'codetta.explanationCache.v1';

export class ExplanationCache {
  private readonly memory = new Map<string, CacheEntry>();

  constructor(private readonly storage: vscode.Memento) {
    for (const [key, value] of Object.entries(storage.get<CacheState>(storageKey, {}))) {
      this.memory.set(key, value);
    }
  }

  keyFor(request: ExplanationRequest, providerId: string): string {
    return createHash('sha256')
      .update('codetta-semantic-v2')
      .update('\0')
      .update(providerId)
      .update('\0')
      .update(request.languageId)
      .update('\0')
      .update(String(request.level))
      .update('\0')
      .update(String(request.depth))
      .update('\0')
      .update(request.targetLanguage)
      .update('\0')
      .update(request.context)
      .update('\0')
      .update(request.candidates.map((candidate) => candidate.id).join(','))
      .update('\0')
      .update(String(request.maxExplanations ?? ''))
      .update('\0')
      .update(JSON.stringify(request.categoryAdjustments ?? {}))
      .update('\0')
      .update((request.alwaysCategories ?? []).slice().sort().join(','))
      .update('\0')
      .update((request.suppressedCategories ?? []).slice().sort().join(','))
      .update('\0')
      .update(JSON.stringify(request.projectContext ?? null))
      .digest('hex');
  }

  get(key: string): readonly Explanation[] | undefined {
    return this.memory.get(key)?.value;
  }

  async set(key: string, value: readonly Explanation[]): Promise<void> {
    this.memory.set(key, { value, at: Date.now() });
    const newest = [...this.memory.entries()]
      .sort((left, right) => right[1].at - left[1].at)
      .slice(0, 200);
    this.memory.clear();
    for (const [entryKey, entry] of newest) {
      this.memory.set(entryKey, entry);
    }
    await this.storage.update(storageKey, Object.fromEntries(this.memory));
  }

  async clear(): Promise<void> {
    this.memory.clear();
    await this.storage.update(storageKey, undefined);
  }
}
