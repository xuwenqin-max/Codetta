import * as vscode from 'vscode';
import { levelLabels } from '../core/labels';
import type { ReaderState } from '../reader/controller';
import { readConfiguration } from '../services/configuration';

export class CodettaStatusBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
  private state: ReaderState = 'idle';

  constructor() {
    this.item.command = 'codetta.quickActions';
    this.item.name = 'Codetta Reader';
    this.update();
    this.item.show();
  }

  dispose(): void {
    this.item.dispose();
  }

  setState(state: ReaderState): void {
    this.state = state;
    this.update();
  }

  update(): void {
    const config = readConfiguration();
    if (!config.enabled || this.state === 'disabled') {
      this.item.text = '$(book) Codetta · Off';
      this.item.tooltip = config.uiLanguage === 'zh-CN' ? '点击打开 Codetta 快捷操作。' : 'Open Codetta quick actions.';
      return;
    }
    const spinner = this.state === 'analyzing' ? '$(loading~spin) ' : '$(book) ';
    const language = config.language === 'zh-CN' ? (config.uiLanguage === 'zh-CN' ? '中文' : 'ZH') : config.language === 'en' ? 'EN' : config.language;
    this.item.text = `${spinner}Codetta · L${config.level} · ${language}`;
    this.item.tooltip = new vscode.MarkdownString([
      `**Codetta ${config.uiLanguage === 'zh-CN' ? `${levelLabels[config.level].zh}模式` : levelLabels[config.level].en}**`,
      '',
      config.provider === 'local'
        ? (config.uiLanguage === 'zh-CN' ? '本地模式 · 代码不离开设备' : 'Local mode · code stays on device')
        : config.provider === 'editor-ai' ? 'Editor AI' : `BYOK · ${config.model}`,
      '',
      config.uiLanguage === 'zh-CN' ? '点击打开快捷操作' : 'Click for quick actions',
    ].join('\n'));
  }
}
