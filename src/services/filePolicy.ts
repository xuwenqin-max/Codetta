import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ReaderConfiguration } from './configuration';
import { canExplainAllCode, canExplainInline } from './privacy';

type PolicyDecision = 'allow' | 'deny';

interface GlobalPolicyState {
  readonly version: 1;
  readonly extensions: Readonly<Record<string, PolicyDecision>>;
}

interface WorkspacePolicyState {
  readonly version: 1;
  readonly files: Readonly<Record<string, PolicyDecision>>;
}

const globalKey = 'codetta.filePolicy.global.v1';
const workspaceKey = 'codetta.filePolicy.workspace.v1';
const emptyGlobal: GlobalPolicyState = { version: 1, extensions: {} };
const emptyWorkspace: WorkspacePolicyState = { version: 1, files: {} };

export class FilePolicyStore implements vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;

  constructor(
    private readonly globalState: vscode.Memento,
    private readonly workspaceState: vscode.Memento,
  ) {}

  dispose(): void {
    this.emitter.dispose();
  }

  canExplain(filePath: string, languageId: string, config: ReaderConfiguration, manual = false): boolean {
    if (config.autoExplainAll && !manual) {
      return canExplainAllCode(filePath, languageId, config);
    }
    const relative = normalizeRelativePath(filePath);
    const fileDecision = this.workspaceState.get<WorkspacePolicyState>(workspaceKey, emptyWorkspace).files[relative];
    if (fileDecision) return fileDecision === 'allow' && canExplainAllCode(filePath, languageId, { ...config, explainDocumentation: true });
    const extension = policyExtension(filePath);
    const extensionDecision = this.globalState.get<GlobalPolicyState>(globalKey, emptyGlobal).extensions[extension];
    if (extensionDecision) return extensionDecision === 'allow' && canExplainAllCode(filePath, languageId, { ...config, explainDocumentation: true });
    return manual ? canExplainInline(filePath, languageId, config) : false;
  }

  async setCurrentFile(filePath: string, decision: PolicyDecision | undefined): Promise<void> {
    const state = this.workspaceState.get<WorkspacePolicyState>(workspaceKey, emptyWorkspace);
    const files = { ...state.files };
    const key = normalizeRelativePath(filePath);
    if (decision) files[key] = decision;
    else delete files[key];
    await this.workspaceState.update(workspaceKey, { version: 1, files } satisfies WorkspacePolicyState);
    this.emitter.fire();
  }

  async setExtension(filePathOrExtension: string, decision: PolicyDecision | undefined): Promise<void> {
    const state = this.globalState.get<GlobalPolicyState>(globalKey, emptyGlobal);
    const extensions = { ...state.extensions };
    const key = policyExtension(filePathOrExtension);
    if (decision) extensions[key] = decision;
    else delete extensions[key];
    await this.globalState.update(globalKey, { version: 1, extensions } satisfies GlobalPolicyState);
    this.emitter.fire();
  }

  describe(filePath: string): { readonly file?: PolicyDecision; readonly extension?: PolicyDecision } {
    const relative = normalizeRelativePath(filePath);
    return {
      file: this.workspaceState.get<WorkspacePolicyState>(workspaceKey, emptyWorkspace).files[relative],
      extension: this.globalState.get<GlobalPolicyState>(globalKey, emptyGlobal).extensions[policyExtension(filePath)],
    };
  }

  async resetWorkspace(): Promise<void> {
    await this.workspaceState.update(workspaceKey, undefined);
    this.emitter.fire();
  }

  async resetGlobal(): Promise<void> {
    await this.globalState.update(globalKey, undefined);
    this.emitter.fire();
  }
}

export function policyExtension(value: string): string {
  const normalized = value.toLowerCase().trim();
  if (normalized.startsWith('.') && !normalized.includes('/') && !normalized.includes('\\')) return normalized;
  const base = path.basename(normalized);
  if (base === 'dockerfile' || base === 'makefile') return base;
  return path.extname(base) || base;
}

function normalizeRelativePath(filePath: string): string {
  const relative = vscode.workspace.asRelativePath(filePath, false);
  return relative.replace(/\\/g, '/').toLowerCase();
}
