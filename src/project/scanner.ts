import * as path from 'node:path';
import * as vscode from 'vscode';
import type { FileRole, ProjectFile, ProjectLink, ProjectOverview } from '../core/types';
import { classifyFile } from '../services/privacy';

const scanExclude = [
  '**/node_modules/**', '**/.git/**', '**/.hg/**', '**/.svn/**', '**/venv/**', '**/.venv/**',
  '**/dist/**', '**/build/**', '**/out/**', '**/target/**', '**/__pycache__/**', '**/.next/**',
].join(',');

export class ProjectScanner {
  async scan(): Promise<{ overview: ProjectOverview; files: readonly ProjectFile[] }> {
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (!workspace) {
      return {
        overview: emptyOverview(),
        files: [],
      };
    }
    const uris = await vscode.workspace.findFiles('**/*', `{${scanExclude}}`, 5_000);
    const files = uris.map((uri) => {
      const relativePath = path.relative(workspace.uri.fsPath, uri.fsPath).replace(/\\/g, '/');
      return {
        uri: uri.toString(),
        relativePath,
        role: classifyFile(relativePath),
      } satisfies ProjectFile;
    });
    const projectType = detectProjectType(files);
    const excludedCounts = countExcluded(files);
    const entryPoints = findEntryPoints(files, projectType);
    const readingPath = createReadingPath(files, entryPoints, projectType);
    const overview: ProjectOverview = {
      projectType,
      summary: projectSummary(projectType, files),
      entryPoints,
      readingPath,
      excludedCounts,
      generatedAt: Date.now(),
      source: 'local',
    };
    return { overview, files };
  }
}

function detectProjectType(files: readonly ProjectFile[]): string {
  const paths = files.map((file) => file.relativePath.toLowerCase());
  const extensions = countByExtension(paths);
  if (paths.some((value) => /(?:^|\/)stm32|\.ioc$|cmsis|keil|mdk-arm/.test(value))) return 'C/C++ 嵌入式工程';
  if (paths.includes('pyproject.toml') || paths.some((value) => /(?:train|model|dataset)\.py$/.test(value))) {
    return paths.some((value) => /(?:train|model|dataset)\.py$/.test(value)) ? 'Python / AI 科研工程' : 'Python 工程';
  }
  if (paths.includes('package.json')) {
    return paths.some((value) => /(?:^|\/)src\/(?:app|pages|components|routes?)\//.test(value))
      ? 'JavaScript / TypeScript 前端工程'
      : 'JavaScript / TypeScript 工程';
  }
  if (paths.includes('pom.xml') || paths.some((value) => value.endsWith('build.gradle'))) return 'Java 工程';
  if ((extensions.get('.c') ?? 0) + (extensions.get('.cpp') ?? 0) + (extensions.get('.h') ?? 0) > 3) return 'C/C++ 工程';
  return '通用软件工程';
}

function projectSummary(projectType: string, files: readonly ProjectFile[]): string {
  const firstParty = files.filter((file) => file.role === 'first-party' && isLikelySourceFile(file.relativePath)).length;
  const tests = files.filter((file) => file.role === 'test').length;
  return `已识别为${projectType}；找到 ${firstParty} 个主要源码文件${tests ? `和 ${tests} 个测试文件` : ''}。本地扫描未读取或上传敏感文件内容。`;
}

function findEntryPoints(files: readonly ProjectFile[], projectType: string): readonly ProjectLink[] {
  const patterns = projectType.includes('Python')
    ? [/^main\.py$/i, /(?:^|\/)(?:main|app|manage|train|run|cli)\.py$/i]
    : projectType === 'Java 工程'
      ? [/(?:Application|Main)\.java$/i, /(?:^|\/)src\/main\//i]
      : projectType.includes('C/C++')
        ? [/(?:^|\/)main\.(?:c|cc|cpp)$/i, /(?:^|\/)(?:app|application)\.(?:c|cc|cpp)$/i]
        : [/(?:^|\/)(?:main|index|app|server|extension)\.(?:js|jsx|ts|tsx)$/i, /(?:^|\/)src\/(?:main|index|extension)\./i];
  const matches = uniqueByPath(patterns.flatMap((pattern) => files
    .filter((file) => file.role === 'first-party' && pattern.test(file.relativePath))
    .map((file) => ({ relativePath: file.relativePath, reason: '可能的程序入口，建议先确认启动与初始化流程。' }))));
  return matches.slice(0, 5);
}

function createReadingPath(
  files: readonly ProjectFile[],
  entryPoints: readonly ProjectLink[],
  projectType: string,
): readonly ProjectLink[] {
  const result: ProjectLink[] = [];
  const readme = files.find((file) => file.role === 'documentation' && /^readme(?:\.|$)/i.test(path.posix.basename(file.relativePath)));
  if (readme) result.push({ relativePath: readme.relativePath, reason: '先了解项目目的、运行方法和作者给出的边界。' });
  result.push(...entryPoints.slice(0, 2));

  const preferred = projectType.includes('AI 科研')
    ? [/(?:model|network)\.py$/i, /(?:dataset|data_loader|dataloader)\.py$/i, /(?:eval|test|inference)\.py$/i]
    : projectType.includes('嵌入式')
      ? [/(?:interrupt|it)\.c$/i, /(?:dma|uart|spi|i2c|control|state)\w*\.c$/i, /(?:Makefile|CMakeLists\.txt|\.ioc)$/i]
      : projectType === 'Java 工程'
        ? [/(?:Controller|Service|Repository)\.java$/i, /(?:Entity|Domain|Model)\.java$/i, /(?:Test)\.java$/i]
        : [/(?:service|core|domain)\//i, /(?:model|store|state|data)\//i, /(?:test|spec)\./i];

  const reasons = [
    '理解核心流程或主要算法落在哪里。',
    '理解关键数据结构以及数据怎样流动。',
    '通过配置或测试确认系统的预期行为。',
  ];
  preferred.forEach((pattern, index) => {
    const file = files.find((candidate) => candidate.role !== 'vendor'
      && candidate.role !== 'artifact'
      && !result.some((item) => item.relativePath === candidate.relativePath)
      && pattern.test(candidate.relativePath));
    if (file) result.push({ relativePath: file.relativePath, reason: reasons[index] ?? '继续建立项目心智模型。' });
  });
  return uniqueByPath(result).slice(0, 7);
}

function countExcluded(files: readonly ProjectFile[]): Partial<Record<FileRole, number>> {
  const counts: Partial<Record<FileRole, number>> = {};
  for (const file of files) {
    if (file.role === 'first-party' || file.role === 'test' || file.role === 'documentation' || file.role === 'configuration') continue;
    counts[file.role] = (counts[file.role] ?? 0) + 1;
  }
  return counts;
}

function countByExtension(paths: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of paths) {
    const extension = path.posix.extname(value);
    counts.set(extension, (counts.get(extension) ?? 0) + 1);
  }
  return counts;
}

function isLikelySourceFile(relativePath: string): boolean {
  return ['.c', '.cc', '.cpp', '.cxx', '.h', '.hpp', '.java', '.js', '.jsx', '.mjs', '.py', '.sql', '.ts', '.tsx']
    .includes(path.posix.extname(relativePath.toLowerCase()));
}

function uniqueByPath(values: readonly ProjectLink[]): ProjectLink[] {
  return [...new Map(values.map((value) => [value.relativePath, value])).values()];
}

function emptyOverview(): ProjectOverview {
  return {
    projectType: '未打开项目',
    summary: '打开一个文件夹后，Codetta 才能建立本地项目地图。',
    entryPoints: [],
    readingPath: [],
    excludedCounts: {},
    generatedAt: Date.now(),
    source: 'local',
  };
}
