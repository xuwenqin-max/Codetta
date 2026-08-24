import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ProjectFile, ProjectFileSummary, ProjectOverview } from '../core/types';

interface MapNode {
  readonly name: string;
  readonly relativePath: string;
  readonly directory: boolean;
  readonly children: Map<string, MapNode>;
  readonly file?: ProjectFile;
  readonly placeholder?: boolean;
  readonly placeholderDescription?: string;
}

export class ProjectMapProvider implements vscode.TreeDataProvider<MapNode>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<MapNode | undefined>();
  private roots: MapNode[] = [];
  private overview: ProjectOverview | undefined;
  private loading = false;
  readonly onDidChangeTreeData = this.emitter.event;

  dispose(): void {
    this.emitter.dispose();
  }

  setLoading(): void {
    this.loading = true;
    this.emitter.fire(undefined);
  }

  setProject(files: readonly ProjectFile[], overview: ProjectOverview): void {
    this.loading = false;
    this.overview = overview;
    this.roots = buildTree(files);
    this.emitter.fire(undefined);
  }

  setError(message: string): void {
    this.loading = false;
    this.overview = undefined;
    this.roots = [{
      name: '项目导览暂不可用',
      relativePath: '',
      directory: false,
      children: new Map(),
      placeholder: true,
      placeholderDescription: message,
    }];
    this.emitter.fire(undefined);
  }

  getTreeItem(node: MapNode): vscode.TreeItem {
    const item = new vscode.TreeItem(
      node.name,
      node.directory ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None,
    );
    if (node.placeholder) {
      item.iconPath = new vscode.ThemeIcon(this.loading ? 'loading~spin' : 'warning');
      item.description = singleLine(node.placeholderDescription ?? '请稍候');
      item.tooltip = this.loading
        ? 'Codetta 正在读取安全的项目结构并生成文件职责导览。'
        : node.placeholderDescription;
      item.contextValue = 'codettaProjectLoading';
      return item;
    }
    item.resourceUri = node.file ? vscode.Uri.parse(node.file.uri) : undefined;
    item.iconPath = node.directory ? new vscode.ThemeIcon('folder') : undefined;
    item.description = this.summaryFor(node);
    item.tooltip = this.tooltipFor(node);
    item.contextValue = node.directory ? 'codettaProjectFolder' : 'codettaProjectFile';
    if (!node.directory) {
      item.command = { command: 'codetta.openFile', title: '打开文件', arguments: [node.relativePath, 1] };
    }
    return item;
  }

  getChildren(node?: MapNode): MapNode[] {
    if (!node && this.loading) {
      return [{ name: '正在分析项目…', relativePath: '', directory: false, children: new Map(), placeholder: true }];
    }
    return node ? [...node.children.values()] : this.roots;
  }

  private summaryFor(node: MapNode): string {
    if (this.loading && !node.relativePath) return '请稍候';
    if (node.directory) {
      const count = countFiles(node);
      const module = this.overview?.modules.find((item) => item.evidence.some((link) => link.relativePath.startsWith(`${node.relativePath}/`)));
      return singleLine(module?.responsibility ?? `包含 ${count} 个文件`);
    }
    const ai = this.fileSummary(node.relativePath);
    if (ai) return singleLine(ai.summary);
    const link = overviewLinks(this.overview).find((item) => item.relativePath === node.relativePath);
    return singleLine(link?.reason ?? fallbackFileSummary(node.file));
  }

  private tooltipFor(node: MapNode): vscode.MarkdownString {
    const markdown = new vscode.MarkdownString(undefined, true);
    markdown.appendMarkdown(`**${escapeMarkdown(node.relativePath || node.name)}**\n\n`);
    if (node.directory) {
      markdown.appendMarkdown(`${escapeMarkdown(this.summaryFor(node))}\n\n`);
      const modules = this.overview?.modules.filter((item) => item.evidence.some((link) => link.relativePath.startsWith(`${node.relativePath}/`))) ?? [];
      if (modules.length) markdown.appendMarkdown(modules.slice(0, 4).map((item) => `- ${escapeMarkdown(item.name)}：${escapeMarkdown(item.responsibility)}`).join('\n'));
    } else {
      const ai = this.fileSummary(node.relativePath);
      markdown.appendMarkdown(`${escapeMarkdown(ai?.detail ?? this.summaryFor(node))}\n\n`);
      if (node.file) markdown.appendMarkdown(`类型：${escapeMarkdown(node.file.role)}${node.file.languageId ? ` · ${escapeMarkdown(node.file.languageId)}` : ''}`);
    }
    return markdown;
  }

  private fileSummary(relativePath: string): ProjectFileSummary | undefined {
    return this.overview?.fileSummaries?.find((item) => item.relativePath === relativePath);
  }
}

function buildTree(files: readonly ProjectFile[]): MapNode[] {
  const root = new Map<string, MapNode>();
  for (const file of files) {
    const parts = file.relativePath.split('/').filter(Boolean);
    let children = root;
    let currentPath = '';
    for (let index = 0; index < parts.length; index += 1) {
      const name = parts[index]!;
      currentPath = currentPath ? `${currentPath}/${name}` : name;
      const directory = index < parts.length - 1;
      let node = children.get(name);
      if (!node) {
        node = { name, relativePath: currentPath, directory, children: new Map(), file: directory ? undefined : file };
        children.set(name, node);
      }
      children = node.children;
    }
  }
  return sortNodes([...root.values()]);
}

function sortNodes(nodes: MapNode[]): MapNode[] {
  for (const node of nodes) {
    const sorted = sortNodes([...node.children.values()]);
    node.children.clear();
    for (const child of sorted) node.children.set(child.name, child);
  }
  return nodes.sort((left, right) => Number(right.directory) - Number(left.directory) || left.name.localeCompare(right.name));
}

function countFiles(node: MapNode): number {
  if (!node.directory) return 1;
  return [...node.children.values()].reduce((total, child) => total + countFiles(child), 0);
}

function overviewLinks(overview?: ProjectOverview) {
  return overview ? [...overview.entryPoints, ...overview.readingPath, ...overview.coreFlow, ...overview.keyParameters] : [];
}

function fallbackFileSummary(file?: ProjectFile): string {
  if (!file) return '等待项目分析';
  const base = path.posix.basename(file.relativePath).toLowerCase();
  if (/^readme/.test(base)) return '项目介绍、启动方法和使用说明';
  if (/package\.json|pyproject\.toml|pom\.xml|build\.gradle/.test(base)) return '依赖、脚本和项目构建配置';
  if (/(?:^|\.)(test|spec)\./.test(base)) return '验证对应功能是否符合预期';
  if (/^(?:main|index|app|server|extension)\./.test(base)) return '可能的程序入口或应用装配文件';
  if (/config|settings|\.ya?ml$|\.toml$|\.jsonc?$/.test(base)) return '项目配置或结构化数据';
  return file.role === 'first-party' ? '项目源码；悬停查看已知职责' : `${file.role} 文件`;
}

function singleLine(value: string): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length <= 72 ? normalized : `${normalized.slice(0, 71).trimEnd()}…`;
}

function escapeMarkdown(value: string): string {
  return value.replace(/[\\`*_{}\[\]()#+\-.!]/g, '\\$&');
}
