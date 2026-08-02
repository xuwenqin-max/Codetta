import { createHash } from 'node:crypto';
import * as vscode from 'vscode';
import type { KnowledgeCategory } from '../core/types';

type AdjustmentMap = Partial<Record<KnowledgeCategory, number>>;
export type CategoryRule = 'always' | 'never';
type CategoryRuleMap = Partial<Record<KnowledgeCategory, CategoryRule>>;

interface PreferenceState {
  readonly version: 1;
  readonly global: AdjustmentMap;
  readonly rules?: CategoryRuleMap;
  readonly languages: Readonly<Record<string, AdjustmentMap>>;
  readonly projects: Readonly<Record<string, AdjustmentMap>>;
  readonly files: Readonly<Record<string, AdjustmentMap>>;
}

interface HistoryEntry {
  readonly state: PreferenceState;
  readonly description: string;
  readonly at: number;
}

export type PreferenceScope = 'global' | 'language' | 'project' | 'file';

export interface PreferenceContext {
  readonly languageId: string;
  readonly projectKey: string;
  readonly fileUri: string;
}

const stateKey = 'codetta.readerProfile.v1';
const historyKey = 'codetta.readerProfile.history.v1';
const emptyState: PreferenceState = {
  version: 1,
  global: {},
  rules: {},
  languages: {},
  projects: {},
  files: {},
};

export class PreferenceStore implements vscode.Disposable {
  private readonly changedEmitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changedEmitter.event;

  constructor(private readonly storage: vscode.Memento) {}

  dispose(): void {
    this.changedEmitter.dispose();
  }

  getAdjustments(context: PreferenceContext): AdjustmentMap {
    const state = this.readState();
    return mergeAdjustments(
      state.global,
      state.languages[context.languageId],
      state.projects[context.projectKey],
      state.files[fileKey(context.fileUri)],
    );
  }

  getGlobalProfile(): AdjustmentMap {
    return { ...this.readState().global };
  }

  getGlobalRules(): CategoryRuleMap {
    return { ...(this.readState().rules ?? {}) };
  }

  getAlwaysCategories(): ReadonlySet<KnowledgeCategory> {
    return categoriesWithRule(this.readState().rules, 'always');
  }

  getSuppressedCategories(): ReadonlySet<KnowledgeCategory> {
    return categoriesWithRule(this.readState().rules, 'never');
  }

  async adjust(
    category: KnowledgeCategory,
    delta: -1 | 1,
    scope: PreferenceScope,
    context: PreferenceContext,
  ): Promise<number> {
    const state = this.readState();
    await this.pushHistory(state, `${delta > 0 ? 'more' : 'less'}:${category}:${scope}`);
    const target = { ...this.scopeMap(state, scope, context) };
    const nextValue = Math.max(-2, Math.min(2, (target[category] ?? 0) + delta));
    if (nextValue === 0) {
      delete target[category];
    } else {
      target[category] = nextValue;
    }
    await this.writeState(this.replaceScope(state, scope, context, target));
    return nextValue;
  }

  async setRule(category: KnowledgeCategory, rule: CategoryRule | undefined): Promise<void> {
    const state = this.readState();
    await this.pushHistory(state, `rule:${category}:${rule ?? 'default'}`);
    const rules = { ...(state.rules ?? {}) };
    if (rule) rules[category] = rule;
    else delete rules[category];
    await this.writeState({ ...state, rules });
  }

  async reset(scope: PreferenceScope, context: PreferenceContext, category?: KnowledgeCategory): Promise<void> {
    const state = this.readState();
    await this.pushHistory(state, `reset:${scope}${category ? `:${category}` : ''}`);
    const target = { ...this.scopeMap(state, scope, context) };
    if (category) {
      delete target[category];
    } else {
      for (const key of Object.keys(target) as KnowledgeCategory[]) {
        delete target[key];
      }
    }
    const replaced = this.replaceScope(state, scope, context, target);
    if (scope !== 'global') {
      await this.writeState(replaced);
      return;
    }
    const rules = { ...(state.rules ?? {}) };
    if (category) {
      delete rules[category];
    } else {
      for (const key of Object.keys(rules) as KnowledgeCategory[]) delete rules[key];
    }
    await this.writeState({ ...replaced, rules });
  }

  async undo(): Promise<string | undefined> {
    const history = [...this.storage.get<readonly HistoryEntry[]>(historyKey, [])];
    const last = history.pop();
    if (!last) {
      return undefined;
    }
    await this.storage.update(stateKey, last.state);
    await this.storage.update(historyKey, history);
    this.changedEmitter.fire();
    return last.description;
  }

  private readState(): PreferenceState {
    return this.storage.get<PreferenceState>(stateKey, emptyState);
  }

  private async writeState(state: PreferenceState): Promise<void> {
    await this.storage.update(stateKey, state);
    this.changedEmitter.fire();
  }

  private async pushHistory(state: PreferenceState, description: string): Promise<void> {
    const history = [...this.storage.get<readonly HistoryEntry[]>(historyKey, [])];
    history.push({ state, description, at: Date.now() });
    await this.storage.update(historyKey, history.slice(-30));
  }

  private scopeMap(state: PreferenceState, scope: PreferenceScope, context: PreferenceContext): AdjustmentMap {
    switch (scope) {
      case 'global': return state.global;
      case 'language': return state.languages[context.languageId] ?? {};
      case 'project': return state.projects[context.projectKey] ?? {};
      case 'file': return state.files[fileKey(context.fileUri)] ?? {};
    }
  }

  private replaceScope(
    state: PreferenceState,
    scope: PreferenceScope,
    context: PreferenceContext,
    value: AdjustmentMap,
  ): PreferenceState {
    switch (scope) {
      case 'global':
        return { ...state, global: value };
      case 'language':
        return { ...state, languages: { ...state.languages, [context.languageId]: value } };
      case 'project':
        return { ...state, projects: { ...state.projects, [context.projectKey]: value } };
      case 'file':
        return { ...state, files: { ...state.files, [fileKey(context.fileUri)]: value } };
    }
  }
}

function mergeAdjustments(...maps: readonly (AdjustmentMap | undefined)[]): AdjustmentMap {
  const merged: AdjustmentMap = {};
  for (const map of maps) {
    if (!map) continue;
    for (const [category, value] of Object.entries(map) as [KnowledgeCategory, number][]) {
      merged[category] = Math.max(-2, Math.min(2, (merged[category] ?? 0) + value));
    }
  }
  return merged;
}

function categoriesWithRule(rules: CategoryRuleMap | undefined, wanted: CategoryRule): ReadonlySet<KnowledgeCategory> {
  return new Set((Object.entries(rules ?? {}) as [KnowledgeCategory, CategoryRule][])
    .filter(([, rule]) => rule === wanted)
    .map(([category]) => category));
}

function fileKey(uri: string): string {
  return createHash('sha256').update(uri).digest('hex').slice(0, 20);
}
