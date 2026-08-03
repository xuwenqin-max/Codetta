export type ReaderLevel = 1 | 2 | 3 | 4 | 5;
export type ExplanationDepth = 1 | 2 | 3;
export type ProviderId = 'local' | 'editor-ai' | 'openai-compatible';

export type KnowledgeCategory =
  | 'syntax'
  | 'language-semantics'
  | 'control-flow'
  | 'data-flow'
  | 'api-framework'
  | 'side-effect'
  | 'error-handling'
  | 'architecture'
  | 'domain-logic'
  | 'project-convention'
  | 'performance'
  | 'concurrency'
  | 'correctness-risk'
  | 'embedded'
  | 'scientific-computing'
  | 'database'
  | 'build-deployment';

export type ExplanationKind = 'function' | 'block' | 'line' | 'warning';

export interface LocalizedText {
  readonly zh: string;
  readonly en: string;
}

export interface ExplanationCandidate {
  readonly id: string;
  readonly line: number;
  readonly endLine: number;
  readonly code: string;
  readonly category: KnowledgeCategory;
  readonly kind: ExplanationKind;
  readonly minLevel: ReaderLevel;
  readonly importance: number;
  readonly summary: LocalizedText;
  readonly detail: LocalizedText;
  readonly evidence: string;
  readonly warning?: boolean;
}

export interface Explanation {
  readonly id: string;
  readonly line: number;
  readonly endLine: number;
  readonly category: KnowledgeCategory;
  readonly kind: ExplanationKind;
  readonly summary: string;
  readonly detail: string;
  readonly evidence: string;
  readonly confidence: 'high' | 'medium' | 'low';
  readonly warning?: boolean;
  readonly source: 'local' | 'ai';
}

export interface AnalysisOptions {
  readonly level: ReaderLevel;
  readonly density: number;
  readonly categoryAdjustments?: Readonly<Partial<Record<KnowledgeCategory, number>>>;
  readonly alwaysCategories?: ReadonlySet<KnowledgeCategory>;
  readonly suppressedCategories?: ReadonlySet<KnowledgeCategory>;
  readonly forceLines?: ReadonlySet<number>;
  readonly hiddenIds?: ReadonlySet<string>;
}

export interface ExplanationRequest {
  readonly documentUri: string;
  readonly languageId: string;
  readonly documentVersion: number;
  readonly level: ReaderLevel;
  readonly depth: ExplanationDepth;
  readonly targetLanguage: string;
  readonly contextStartLine: number;
  readonly context: string;
  readonly candidates: readonly ExplanationCandidate[];
  readonly mode: 'reader' | 'selection' | 'project';
}

export interface ProjectEvidence {
  readonly relativePath: string;
  readonly reason: string;
  readonly line?: number;
  readonly excerpt?: string;
}

export interface ProjectModule {
  readonly name: string;
  readonly responsibility: string;
  readonly evidence: readonly ProjectLink[];
}

export interface ProjectCommand {
  readonly label: string;
  readonly command: string;
  readonly evidence?: ProjectLink;
}

export interface ProjectAnalysisRequest {
  readonly targetLanguage: string;
  readonly projectType: string;
  readonly localOverview: ProjectOverview;
  readonly evidence: readonly ProjectEvidence[];
}

export interface ExplanationProvider {
  readonly id: string;
  readonly label: string;
  explain(request: ExplanationRequest, signal?: AbortSignal): Promise<readonly Explanation[]>;
  enrichProject?(request: ProjectAnalysisRequest, signal?: AbortSignal): Promise<ProjectOverview>;
  testConnection(signal?: AbortSignal): Promise<void>;
}

export interface ProjectFile {
  readonly uri: string;
  readonly relativePath: string;
  readonly role: FileRole;
  readonly languageId?: string;
  readonly size?: number;
}

export type FileRole =
  | 'first-party'
  | 'test'
  | 'documentation'
  | 'configuration'
  | 'build'
  | 'generated'
  | 'vendor'
  | 'artifact'
  | 'sensitive'
  | 'binary';

export interface ProjectOverview {
  readonly projectType: string;
  readonly summary: string;
  readonly entryPoints: readonly ProjectLink[];
  readonly readingPath: readonly ProjectLink[];
  readonly coreFlow: readonly ProjectLink[];
  readonly modules: readonly ProjectModule[];
  readonly commands: readonly ProjectCommand[];
  readonly keyParameters: readonly ProjectLink[];
  readonly uncertainties: readonly string[];
  readonly excludedCounts: Readonly<Partial<Record<FileRole, number>>>;
  readonly generatedAt: number;
  readonly source: 'local' | 'ai';
  readonly providerLabel?: string;
}

export interface ProjectLink {
  readonly relativePath: string;
  readonly reason: string;
  readonly line?: number;
}
