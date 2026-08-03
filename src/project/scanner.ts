import * as path from 'node:path';
import * as vscode from 'vscode';
import type {
  FileRole,
  ProjectCommand,
  ProjectEvidence,
  ProjectFile,
  ProjectLink,
  ProjectModule,
  ProjectOverview,
} from '../core/types';
import { classifyFile, redactPotentialSecrets } from '../services/privacy';
import { decodeProjectText, detectProjectType } from './text';

const scanExclude = [
  '**/node_modules/**', '**/.git/**', '**/.hg/**', '**/.svn/**', '**/venv/**', '**/.venv/**',
  '**/dist/**', '**/build/**', '**/out/**', '**/target/**', '**/__pycache__/**', '**/.next/**',
  '**/coverage/**', '**/.cache/**',
].join(',');

const maximumFiles = 5_000;
const maximumEvidenceFiles = 72;
const maximumEvidenceBytes = 96 * 1024;

export interface ProjectScanResult {
  readonly overview: ProjectOverview;
  readonly files: readonly ProjectFile[];
  readonly evidence: readonly ProjectEvidence[];
}

interface TextEvidence extends ProjectEvidence {
  readonly text: string;
}

export class ProjectScanner {
  async scan(): Promise<ProjectScanResult> {
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (!workspace) return { overview: emptyOverview(), files: [], evidence: [] };

    const uris = await vscode.workspace.findFiles('**/*', `{${scanExclude}}`, maximumFiles);
    const files = uris.map((uri) => {
      const relativePath = path.relative(workspace.uri.fsPath, uri.fsPath).replace(/\\/g, '/');
      return {
        uri: uri.toString(),
        relativePath,
        role: classifyFile(relativePath),
        languageId: languageForPath(relativePath),
      } satisfies ProjectFile;
    });
    const projectType = detectProjectType(files);
    const entryPoints = findEntryPoints(files, projectType);
    const textEvidence = await readEvidence(workspace.uri, files, entryPoints, projectType);
    const commands = findCommands(textEvidence, projectType);
    const modules = findModules(files, textEvidence, projectType);
    const coreFlow = findCoreFlow(entryPoints, textEvidence, modules);
    const keyParameters = findKeyParameters(textEvidence);
    const readingPath = createReadingPath(files, entryPoints, modules, projectType);
    const uncertainties = findUncertainties(files, entryPoints, commands, textEvidence);
    const overview: ProjectOverview = {
      projectType,
      summary: projectSummary(projectType, files, textEvidence),
      entryPoints,
      readingPath,
      coreFlow,
      modules,
      commands,
      keyParameters,
      uncertainties,
      excludedCounts: countExcluded(files),
      generatedAt: Date.now(),
      source: 'local',
      providerLabel: 'Local structure analysis',
    };
    return {
      overview,
      files,
      evidence: textEvidence.map(({ relativePath, reason, line, excerpt }) => ({ relativePath, reason, line, excerpt })),
    };
  }
}

function projectSummary(projectType: string, files: readonly ProjectFile[], evidence: readonly TextEvidence[]): string {
  const firstParty = files.filter((file) => file.role === 'first-party' && isLikelySourceFile(file.relativePath)).length;
  const tests = files.filter((file) => file.role === 'test').length;
  const readme = evidence.find((item) => /^readme(?:\.|$)/i.test(path.posix.basename(item.relativePath)));
  const purpose = readme ? firstMeaningfulReadmeSentence(readme.text) : undefined;
  const inventory = `已识别为${projectType}，包含 ${firstParty} 个主要源码文件${tests ? `和 ${tests} 个测试文件` : ''}。`;
  return purpose ? `${purpose} ${inventory}` : `${inventory} 未从现有证据中确认项目的业务目的。`;
}

function findEntryPoints(files: readonly ProjectFile[], projectType: string): readonly ProjectLink[] {
  const patterns = projectType.includes('Python')
    ? [/^main\.py$/i, /(?:^|\/)(?:main|app|manage|train|run|cli)\.py$/i]
    : projectType === 'Java 工程'
      ? [/(?:Application|Main)\.java$/i, /(?:^|\/)src\/main\/.*(?:Application|Main)\.java$/i]
      : projectType.includes('C/C++')
        ? [/(?:^|\/)main\.(?:c|cc|cpp)$/i, /(?:^|\/)(?:app|application)\.(?:c|cc|cpp)$/i]
        : [/(?:^|\/)(?:main|index|app|server|extension)\.(?:js|jsx|ts|tsx)$/i, /(?:^|\/)src\/(?:main|index|extension)\./i];
  const matches = uniqueByPath(patterns.flatMap((pattern) => files
    .filter((file) => file.role === 'first-party' && pattern.test(file.relativePath))
    .map((file) => ({ relativePath: file.relativePath, reason: '可能的程序入口；从这里确认启动、初始化和第一条主流程。', line: 1 }))));
  return matches.slice(0, 5);
}

async function readEvidence(
  workspace: vscode.Uri,
  files: readonly ProjectFile[],
  entryPoints: readonly ProjectLink[],
  projectType: string,
): Promise<TextEvidence[]> {
  const entrySet = new Set(entryPoints.map((item) => item.relativePath));
  const candidates = files
    .filter((file) => ['first-party', 'test', 'documentation', 'configuration', 'build'].includes(file.role))
    .filter((file) => isTextEvidenceFile(file.relativePath))
    .sort((left, right) => evidencePriority(left, entrySet, projectType) - evidencePriority(right, entrySet, projectType))
    .slice(0, maximumEvidenceFiles);
  const result: TextEvidence[] = [];
  for (const file of candidates) {
    try {
      const uri = vscode.Uri.joinPath(workspace, ...file.relativePath.split('/'));
      const bytes = await vscode.workspace.fs.readFile(uri);
      if (looksBinary(bytes)) continue;
      const text = decodeProjectText(bytes.subarray(0, maximumEvidenceBytes));
      const excerpt = redactPotentialSecrets(selectEvidenceExcerpt(text, file.relativePath));
      result.push({
        relativePath: file.relativePath,
        reason: evidenceReason(file, entrySet),
        line: 1,
        excerpt,
        text,
      });
    } catch {
      // A single unreadable file must not make the project map unavailable.
    }
  }
  return result;
}

function findCommands(evidence: readonly TextEvidence[], projectType: string): readonly ProjectCommand[] {
  const result: ProjectCommand[] = [];
  const packageFile = evidence.find((item) => item.relativePath.toLowerCase() === 'package.json');
  if (packageFile) {
    try {
      const parsed = JSON.parse(packageFile.text) as { scripts?: Record<string, unknown> };
      for (const [name, value] of Object.entries(parsed.scripts ?? {})) {
        if (typeof value !== 'string') continue;
        result.push({ label: `npm ${name}`, command: `npm run ${name}`, evidence: { relativePath: packageFile.relativePath, reason: `package.json scripts.${name}`, line: lineOf(packageFile.text, `"${name}"`) } });
      }
    } catch {
      // Invalid package.json is reported through uncertainties instead of throwing.
    }
  }
  const makefile = evidence.find((item) => /(?:^|\/)makefile$/i.test(item.relativePath));
  if (makefile) {
    for (const match of makefile.text.matchAll(/^([A-Za-z][\w.-]*):(?:\s|$)/gm)) {
      const target = match[1];
      if (!target || target.startsWith('.')) continue;
      result.push({ label: `Make target ${target}`, command: `make ${target}`, evidence: { relativePath: makefile.relativePath, reason: `Makefile target ${target}`, line: lineAtOffset(makefile.text, match.index ?? 0) } });
    }
  }
  if (!result.length && evidence.some((item) => /pom\.xml$/i.test(item.relativePath))) {
    result.push({ label: 'Maven verify', command: 'mvn verify', evidence: linkFor(evidence.find((item) => /pom\.xml$/i.test(item.relativePath))!, 'Maven project descriptor') });
  }
  if (!result.length && projectType.includes('Python')) {
    const entry = evidence.find((item) => /(?:^|\/)(?:main|app|train|run)\.py$/i.test(item.relativePath));
    if (entry) result.push({ label: 'Run Python entry', command: `python ${entry.relativePath}`, evidence: linkFor(entry, 'Detected Python entry point') });
  }
  return uniqueCommands(result).slice(0, 8);
}

function findModules(files: readonly ProjectFile[], evidence: readonly TextEvidence[], projectType: string): readonly ProjectModule[] {
  const sourceFiles = files.filter((file) => file.role === 'first-party' && isLikelySourceFile(file.relativePath));
  const groups = new Map<string, ProjectFile[]>();
  for (const file of sourceFiles) {
    const segments = file.relativePath.split('/');
    const sourceIndex = segments.findIndex((segment) => /^(?:src|lib|app|core)$/i.test(segment));
    const name = segments[sourceIndex >= 0 ? sourceIndex + 1 : 0] ?? path.posix.basename(file.relativePath, path.posix.extname(file.relativePath));
    const normalized = segments.length === 1 ? path.posix.basename(file.relativePath, path.posix.extname(file.relativePath)) : name;
    const list = groups.get(normalized) ?? [];
    list.push(file);
    groups.set(normalized, list);
  }
  return [...groups.entries()]
    .sort((left, right) => right[1].length - left[1].length)
    .slice(0, 8)
    .map(([name, moduleFiles]) => ({
      name,
      responsibility: inferResponsibility(name, moduleFiles, projectType),
      evidence: moduleFiles.slice(0, 3).map((file) => {
        const text = evidence.find((item) => item.relativePath === file.relativePath);
        return { relativePath: file.relativePath, reason: `${name} 模块中的代表文件`, line: text ? firstSymbolLine(text.text) : 1 };
      }),
    }));
}

function findCoreFlow(
  entryPoints: readonly ProjectLink[],
  evidence: readonly TextEvidence[],
  modules: readonly ProjectModule[],
): readonly ProjectLink[] {
  const result: ProjectLink[] = [...entryPoints.slice(0, 2)];
  for (const entry of entryPoints) {
    const source = evidence.find((item) => item.relativePath === entry.relativePath);
    if (!source) continue;
    const imports = extractDependencies(source.text);
    for (const dependency of imports) {
      const match = evidence.find((item) => dependencyMatchesPath(dependency, item.relativePath));
      if (!match || result.some((item) => item.relativePath === match.relativePath)) continue;
      result.push({ relativePath: match.relativePath, reason: `${entry.relativePath} 直接引用 ${dependency}，可能承接入口后的下一段流程。`, line: firstSymbolLine(match.text) });
      if (result.length >= 6) return result;
    }
  }
  for (const module of modules) {
    const link = module.evidence[0];
    if (link && !result.some((item) => item.relativePath === link.relativePath)) {
      result.push({ ...link, reason: `${module.name}：${module.responsibility}` });
    }
    if (result.length >= 6) break;
  }
  return result;
}

function findKeyParameters(evidence: readonly TextEvidence[]): readonly ProjectLink[] {
  const result: ProjectLink[] = [];
  const patterns = [
    /\b(?:learning_rate|batch_size|epochs?|timeout|port|baud(?:rate)?|frequency|sample_rate|threshold|max_retries)\b/i,
    /^\s*#define\s+[A-Z][A-Z0-9_]+\s+\S+/,
    /^\s*(?:const|static final)\s+.+\b[A-Z][A-Z0-9_]+\b/,
  ];
  for (const item of evidence) {
    const lines = item.text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? '';
      if (!patterns.some((pattern) => pattern.test(line))) continue;
      result.push({ relativePath: item.relativePath, line: index + 1, reason: `关键配置：${redactPotentialSecrets(line.trim()).slice(0, 150)}` });
      if (result.length >= 8) return result;
    }
  }
  return result;
}

function createReadingPath(
  files: readonly ProjectFile[],
  entryPoints: readonly ProjectLink[],
  modules: readonly ProjectModule[],
  projectType: string,
): readonly ProjectLink[] {
  const result: ProjectLink[] = [];
  const readme = files.find((file) => file.role === 'documentation' && /^readme(?:\.|$)/i.test(path.posix.basename(file.relativePath)));
  if (readme) result.push({ relativePath: readme.relativePath, reason: '先确认项目目的、运行方法和作者声明的边界。', line: 1 });
  result.push(...entryPoints.slice(0, 2));
  for (const module of modules) {
    const link = module.evidence[0];
    if (link && !result.some((item) => item.relativePath === link.relativePath)) {
      result.push({ ...link, reason: `再理解 ${module.name}：${module.responsibility}` });
    }
    if (result.length >= 6) break;
  }
  const test = files.find((file) => file.role === 'test');
  if (test && result.length < 7) result.push({ relativePath: test.relativePath, reason: '最后用测试确认系统预期行为和边界条件。', line: 1 });
  if (!result.length) {
    const fallback = files.find((file) => file.role === 'first-party' && isLikelySourceFile(file.relativePath));
    if (fallback) result.push({ relativePath: fallback.relativePath, reason: `${projectType}中最先发现的主要源码；入口尚未确认。`, line: 1 });
  }
  return uniqueByPath(result).slice(0, 7);
}

function findUncertainties(
  files: readonly ProjectFile[],
  entryPoints: readonly ProjectLink[],
  commands: readonly ProjectCommand[],
  evidence: readonly TextEvidence[],
): readonly string[] {
  const result: string[] = [];
  if (!files.some((file) => /^readme(?:\.|$)/i.test(path.posix.basename(file.relativePath)))) result.push('未发现 README，项目目的和使用边界只能从目录结构推断。');
  if (!entryPoints.length) result.push('未从常见命名中确认唯一入口；项目可能由框架、脚本或硬件工具链启动。');
  if (!commands.length) result.push('未从受支持的构建文件中提取到可验证的运行或构建命令。');
  if (evidence.length >= maximumEvidenceFiles) result.push(`为保持响应速度，本次只读取了优先级最高的 ${maximumEvidenceFiles} 个文本文件。`);
  if (files.length >= maximumFiles) result.push(`仓库文件数达到扫描上限 ${maximumFiles}，低优先级文件未纳入本次地图。`);
  return result;
}

function countExcluded(files: readonly ProjectFile[]): Partial<Record<FileRole, number>> {
  const counts: Partial<Record<FileRole, number>> = {};
  for (const file of files) {
    if (['first-party', 'test', 'documentation', 'configuration'].includes(file.role)) continue;
    counts[file.role] = (counts[file.role] ?? 0) + 1;
  }
  return counts;
}

function languageForPath(relativePath: string): string | undefined {
  const extension = path.posix.extname(relativePath.toLowerCase());
  return ({ '.py': 'python', '.ipynb': 'jupyter', '.c': 'c', '.h': 'c', '.cc': 'cpp', '.cpp': 'cpp', '.hpp': 'cpp', '.java': 'java', '.js': 'javascript', '.jsx': 'javascriptreact', '.ts': 'typescript', '.tsx': 'typescriptreact', '.sql': 'sql' } as Record<string, string>)[extension];
}

function isLikelySourceFile(relativePath: string): boolean {
  return ['.c', '.cc', '.cpp', '.cxx', '.h', '.hpp', '.java', '.js', '.jsx', '.mjs', '.py', '.sql', '.ts', '.tsx']
    .includes(path.posix.extname(relativePath.toLowerCase()));
}

function isTextEvidenceFile(relativePath: string): boolean {
  const extension = path.posix.extname(relativePath.toLowerCase());
  const base = path.posix.basename(relativePath.toLowerCase());
  return isLikelySourceFile(relativePath)
    || ['.md', '.rst', '.txt', '.json', '.jsonc', '.yaml', '.yml', '.toml', '.xml', '.gradle', '.cmake', '.ipynb'].includes(extension)
    || ['makefile', 'dockerfile', 'cmakelists.txt'].includes(base);
}

function evidencePriority(file: ProjectFile, entrySet: ReadonlySet<string>, projectType: string): number {
  if (/^readme(?:\.|$)/i.test(path.posix.basename(file.relativePath))) return 0;
  if (entrySet.has(file.relativePath)) return 1;
  if (file.role === 'configuration' || file.role === 'build') return 2;
  if (projectType.includes('AI') && /(?:model|train|dataset|eval)\.py$/i.test(file.relativePath)) return 3;
  if (projectType.includes('嵌入式') && /(?:interrupt|it|dma|uart|control|state).*\.c$/i.test(file.relativePath)) return 3;
  if (/(?:service|controller|core|domain|model|repository)/i.test(file.relativePath)) return 4;
  if (file.role === 'test') return 6;
  return 5 + file.relativePath.split('/').length;
}

function evidenceReason(file: ProjectFile, entries: ReadonlySet<string>): string {
  if (entries.has(file.relativePath)) return 'Detected entry point';
  if (file.role === 'documentation') return 'Project documentation';
  if (file.role === 'configuration' || file.role === 'build') return 'Build or configuration evidence';
  if (file.role === 'test') return 'Expected behavior evidence';
  return 'High-priority first-party source';
}

function looksBinary(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, Math.min(bytes.length, 4096));
  let zeroes = 0;
  for (const value of sample) if (value === 0) zeroes += 1;
  return zeroes > sample.length * 0.02;
}

function selectEvidenceExcerpt(text: string, relativePath: string): string {
  const lines = text.split(/\r?\n/);
  if (relativePath.toLowerCase().endsWith('.ipynb')) {
    try {
      const notebook = JSON.parse(text) as { cells?: Array<{ cell_type?: unknown; source?: unknown }> };
      return (notebook.cells ?? []).slice(0, 24).map((cell, index) => {
        const source = Array.isArray(cell.source) ? cell.source.filter((value): value is string => typeof value === 'string').join('') : typeof cell.source === 'string' ? cell.source : '';
        return `# Cell ${index + 1} (${String(cell.cell_type ?? 'unknown')})\n${source}`;
      }).join('\n').slice(0, 8_000);
    } catch {
      return lines.slice(0, 60).join('\n').slice(0, 8_000);
    }
  }
  if (/^readme/i.test(path.posix.basename(relativePath))) return lines.slice(0, 80).join('\n').slice(0, 8_000);
  const selected = lines.filter((line, index) => index < 45 || /\b(?:class|def|function|main|import|include|route|controller|service|model|config|timeout|port|baud|train|loss)\b/i.test(line));
  return selected.slice(0, 100).join('\n').slice(0, 8_000);
}

function firstMeaningfulReadmeSentence(text: string): string | undefined {
  const lines = text.split(/\r?\n/).map((line) => line.trim())
    .filter((line) => line && !/^#/.test(line) && !/^[-*`![>|]/.test(line));
  const value = lines.find((line) => line.length >= 24 && line.length <= 420);
  return value?.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
}

function inferResponsibility(name: string, files: readonly ProjectFile[], projectType: string): string {
  const haystack = `${name} ${files.map((file) => file.relativePath).join(' ')}`.toLowerCase();
  const rules: readonly [RegExp, string][] = [
    [/(?:controller|route|api|handler)/, '接收外部请求或事件，并把它交给内部流程。'],
    [/(?:service|usecase|core)/, '承载主要业务流程或可复用的核心逻辑。'],
    [/(?:model|entity|domain|schema)/, '定义项目中的主要数据结构和领域概念。'],
    [/(?:repository|database|storage|dao)/, '负责持久化数据的读取、写入或映射。'],
    [/(?:component|view|page|ui)/, '组织用户界面以及界面交互。'],
    [/(?:config|setting)/, '集中保存会改变运行行为的配置。'],
    [/(?:driver|hal|bsp|peripheral)/, '封装硬件平台或外设访问。'],
    [/(?:interrupt|isr|irq)/, '处理硬件中断和实时事件。'],
    [/(?:train|model|network|dataset)/, '承载数据、模型或实验流程中的关键步骤。'],
  ];
  return rules.find(([pattern]) => pattern.test(haystack))?.[1]
    ?? `${projectType}中的一组相关源码；具体职责需结合调用位置继续确认。`;
}

function extractDependencies(text: string): string[] {
  const result: string[] = [];
  const patterns = [
    /(?:import|export)\s+(?:.+?\s+from\s+)?['"]([^'"]+)['"]/g,
    /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /^(?:from|import)\s+([\w.]+)/gm,
    /^\s*#include\s*[<"]([^>"]+)[>"]/gm,
    /^\s*import\s+([\w.]+);/gm,
  ];
  for (const pattern of patterns) for (const match of text.matchAll(pattern)) if (match[1]) result.push(match[1]);
  return [...new Set(result)];
}

function dependencyMatchesPath(dependency: string, relativePath: string): boolean {
  const normalizedDependency = dependency.replace(/^\.+\//, '').replace(/\./g, '/').toLowerCase();
  const normalizedPath = relativePath.toLowerCase().replace(/\.(?:py|c|cc|cpp|h|hpp|java|js|jsx|ts|tsx)$/, '');
  return normalizedPath.endsWith(normalizedDependency) || normalizedPath.endsWith(`/${path.posix.basename(normalizedDependency)}`);
}

function firstSymbolLine(text: string): number {
  const lines = text.split(/\r?\n/);
  const index = lines.findIndex((line) => /^\s*(?:export\s+)?(?:class|interface|function|def|int\s+main|void\s+\w+|public\s+(?:class|interface))\b/.test(line));
  return index >= 0 ? index + 1 : 1;
}

function lineOf(text: string, needle: string): number {
  const index = text.indexOf(needle);
  return index < 0 ? 1 : lineAtOffset(text, index);
}

function lineAtOffset(text: string, offset: number): number {
  return text.slice(0, offset).split(/\r?\n/).length;
}

function linkFor(item: TextEvidence, reason: string): ProjectLink {
  return { relativePath: item.relativePath, reason, line: 1 };
}

function uniqueByPath(values: readonly ProjectLink[]): ProjectLink[] {
  return [...new Map(values.map((value) => [value.relativePath, value])).values()];
}

function uniqueCommands(values: readonly ProjectCommand[]): ProjectCommand[] {
  return [...new Map(values.map((value) => [value.command, value])).values()];
}

function emptyOverview(): ProjectOverview {
  return {
    projectType: '未打开项目',
    summary: '打开一个文件夹后，Codetta 才能建立本地项目地图。',
    entryPoints: [], readingPath: [], coreFlow: [], modules: [], commands: [], keyParameters: [],
    uncertainties: ['当前没有 workspace。'], excludedCounts: {}, generatedAt: Date.now(), source: 'local',
  };
}
