import * as vscode from 'vscode';
import type { ProjectOverview } from '../core/types';
import { categoryLabels, levelLabels } from '../core/labels';
import { readConfiguration } from '../services/configuration';
import type { PreferenceStore } from '../services/preferences';
import type { ExplanationRenderer } from '../reader/renderer';

type NodeKind = 'section' | 'info' | 'file' | 'action' | 'preference';

interface OverviewNode {
  readonly kind: NodeKind;
  readonly label: string;
  readonly description?: string;
  readonly tooltip?: string;
  readonly children?: readonly OverviewNode[];
  readonly command?: vscode.Command;
  readonly icon?: string;
}

export class OverviewTreeProvider implements vscode.TreeDataProvider<OverviewNode>, vscode.Disposable {
  private readonly changedEmitter = new vscode.EventEmitter<OverviewNode | undefined>();
  readonly onDidChangeTreeData = this.changedEmitter.event;
  private overview: ProjectOverview | undefined;

  constructor(
    private readonly preferences: PreferenceStore,
    private readonly renderer: ExplanationRenderer,
  ) {}

  dispose(): void {
    this.changedEmitter.dispose();
  }

  setOverview(overview: ProjectOverview): void {
    this.overview = overview;
    this.refresh();
  }

  refresh(): void {
    this.changedEmitter.fire(undefined);
  }

  getTreeItem(element: OverviewNode): vscode.TreeItem {
    const collapsible = element.children
      ? vscode.TreeItemCollapsibleState.Expanded
      : vscode.TreeItemCollapsibleState.None;
    const item = new vscode.TreeItem(element.label, collapsible);
    item.description = element.description;
    item.tooltip = element.tooltip ?? element.label;
    item.command = element.command;
    item.contextValue = `codetta.${element.kind}`;
    item.iconPath = new vscode.ThemeIcon(element.icon ?? iconFor(element.kind));
    return item;
  }

  getChildren(element?: OverviewNode): OverviewNode[] {
    if (element?.children) return [...element.children];
    if (element) return [];
    return [...this.rootNodes()];
  }

  private rootNodes(): readonly OverviewNode[] {
    const config = readConfiguration();
    const editor = vscode.window.activeTextEditor;
    const explanations = editor ? this.renderer.getItems(editor.document.uri) : [];
    const projectChildren: OverviewNode[] = this.overview
      ? [
          {
            kind: 'info',
            label: this.overview.projectType,
            tooltip: this.overview.summary,
            description: this.overview.source === 'local' ? '本地识别' : 'AI',
            icon: 'symbol-namespace',
          },
          ...this.overview.entryPoints.map((link) => fileNode(link.relativePath, `入口 · ${link.reason}`)),
          ...(this.overview.readingPath.length > 0 ? [{
            kind: 'section' as const,
            label: '推荐阅读路径',
            icon: 'list-ordered',
            children: this.overview.readingPath.map((link, index) => fileNode(link.relativePath, `${index + 1}. ${link.reason}`)),
          }] : []),
        ]
      : [{
          kind: 'action',
          label: '生成本地项目速览',
          description: '不会上传代码',
          icon: 'map',
          command: { command: 'codetta.generateOverview', title: '生成项目速览' },
        }];

    const profile = this.preferences.getGlobalProfile();
    const rules = this.preferences.getGlobalRules();
    const preferenceCategories = new Set([
      ...Object.keys(profile),
      ...Object.keys(rules),
    ] as (keyof typeof categoryLabels)[]);
    const preferenceNodes = [...preferenceCategories].map((category) => {
      const value = profile[category];
      const rule = rules[category];
      return {
        kind: 'preference' as const,
        label: categoryLabels[category].zh,
        description: rule === 'always' ? '始终解释' : rule === 'never' ? '不再解释' : value && value > 0 ? `多讲 +${value}` : `少讲 ${value}`,
        icon: rule === 'always' ? 'pin' : rule === 'never' ? 'mute' : value && value > 0 ? 'add' : 'remove',
      };
    });

    return [
      { kind: 'section', label: 'Project', icon: 'repo', children: projectChildren },
      {
        kind: 'section',
        label: 'Current Reading',
        icon: 'book-open',
        children: [
          {
            kind: 'info',
            label: editor ? vscode.workspace.asRelativePath(editor.document.uri, false) : '未打开代码文件',
            description: editor ? `${explanations.length} 条解释` : undefined,
            icon: 'file-code',
          },
          {
            kind: 'action',
            label: '解释当前行',
            icon: 'lightbulb',
            command: { command: 'codetta.explainHere', title: '解释当前行' },
          },
        ],
      },
      {
        kind: 'section',
        label: 'My Reader',
        icon: 'person',
        children: [
          {
            kind: 'action',
            label: `L${config.level} · ${levelLabels[config.level].zh}`,
            description: config.language,
            icon: 'settings',
            command: { command: 'codetta.selectLevel', title: '切换解释程度' },
          },
          {
            kind: 'action',
            label: config.provider === 'local' ? '本地预览' : 'OpenAI-compatible',
            description: config.provider === 'local' ? '代码不离开设备' : config.model,
            icon: config.provider === 'local' ? 'lock' : 'sparkle',
            command: { command: 'codetta.configureProvider', title: '配置 AI' },
          },
          ...(preferenceNodes.length > 0 ? preferenceNodes : [{
            kind: 'info' as const,
            label: '尚未形成长期偏好',
            description: '多讲/少讲后会显示在这里',
            icon: 'heart',
          }]),
          {
            kind: 'action',
            label: '撤销最近偏好',
            icon: 'discard',
            command: { command: 'codetta.undoPreference', title: '撤销最近偏好' },
          },
          {
            kind: 'action',
            label: '重置…',
            icon: 'clear-all',
            command: { command: 'codetta.resetPreferences', title: '重置偏好' },
          },
        ],
      },
    ];
  }
}

function fileNode(relativePath: string, tooltip: string): OverviewNode {
  return {
    kind: 'file',
    label: relativePath,
    tooltip,
    icon: 'go-to-file',
    command: { command: 'codetta.openFile', title: '打开文件', arguments: [relativePath] },
  };
}

function iconFor(kind: NodeKind): string {
  switch (kind) {
    case 'section': return 'chevron-right';
    case 'file': return 'file-code';
    case 'action': return 'play';
    case 'preference': return 'heart';
    case 'info': return 'info';
  }
}
