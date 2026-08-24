import { createHash } from 'node:crypto';
import * as vscode from 'vscode';
import type { ExplanationDepth, ProviderId, ReaderLevel } from '../core/types';
import type { FilePolicyOptions } from './privacy';

export interface ReaderConfiguration extends FilePolicyOptions {
  readonly enabled: boolean;
  readonly autoExplainAll: boolean;
  readonly autoProjectOverview: boolean;
  readonly autoProjectAiEnhancement: boolean;
  readonly level: ReaderLevel;
  readonly depth: ExplanationDepth;
  readonly language: string;
  readonly uiLanguage: 'zh-CN' | 'en';
  readonly provider: ProviderId;
  readonly baseUrl: string;
  readonly model: string;
  readonly anthropicBaseUrl: string;
  readonly anthropicModel: string;
  readonly timeoutMs: number;
  readonly density: number;
  readonly presentation: 'stacked' | 'inline';
  readonly appearance: 'auto' | 'light' | 'dark';
  readonly accent: 'rose-mist' | 'lilac-veil' | 'azure-glass' | 'neutral';
  readonly cacheEnabled: boolean;
}

export function readConfiguration(): ReaderConfiguration {
  const config = vscode.workspace.getConfiguration('codetta');
  return {
    enabled: config.get<boolean>('enabled', true),
    autoExplainAll: config.get<boolean>('autoExplainAll', true),
    autoProjectOverview: config.get<boolean>('autoProjectOverview', true),
    autoProjectAiEnhancement: config.get<boolean>('autoProjectAiEnhancement', true),
    level: clampLevel(config.get<number>('level', 4)),
    depth: clampDepth(config.get<number>('depth', 2)),
    language: resolveExplanationLanguage(config.get<string>('explanationLanguage', 'zh-CN')),
    uiLanguage: resolveUiLanguage(config.get<string>('uiLanguage', 'auto')),
    provider: config.get<ProviderId>('provider', 'editor-ai'),
    baseUrl: config.get<string>('providerBaseUrl', 'https://api.openai.com/v1').trim(),
    model: config.get<string>('providerModel', 'gpt-4.1-mini').trim(),
    anthropicBaseUrl: config.get<string>('anthropicBaseUrl', 'https://api.anthropic.com').trim(),
    anthropicModel: config.get<string>('anthropicModel', 'claude-sonnet-4-6').trim(),
    timeoutMs: Math.max(3_000, Math.min(120_000, config.get<number>('providerTimeoutMs', 30_000))),
    density: Math.max(0.4, Math.min(1.6, config.get<number>('density', 1))),
    presentation: config.get<'stacked' | 'inline'>('presentation', 'stacked'),
    appearance: config.get<'auto' | 'light' | 'dark'>('appearance', 'auto'),
    accent: config.get<'rose-mist' | 'lilac-veil' | 'azure-glass' | 'neutral'>('accent', 'rose-mist'),
    cacheEnabled: config.get<boolean>('cacheEnabled', true),
    explainTests: config.get<boolean>('explainTests', true),
    explainDocumentation: config.get<boolean>('explainDocumentation', false),
    explainVendor: config.get<boolean>('explainVendor', false),
  };
}

export function resolveUiLanguage(configured: string): 'zh-CN' | 'en' {
  if (configured === 'zh-CN' || configured === 'en') return configured;
  return vscode.env.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
}

export function resolveExplanationLanguage(configured: string): string {
  if (configured !== 'auto') {
    return configured;
  }
  return vscode.env.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
}

export function workspaceIdentity(): string {
  const roots = vscode.workspace.workspaceFolders?.map((folder) => folder.uri.toString()).sort() ?? [];
  return createHash('sha256').update(roots.join('|') || 'no-workspace').digest('hex').slice(0, 16);
}

function clampLevel(value: number): ReaderLevel {
  return Math.max(1, Math.min(5, Math.round(value))) as ReaderLevel;
}

function clampDepth(value: number): ExplanationDepth {
  return Math.max(1, Math.min(3, Math.round(value))) as ExplanationDepth;
}
