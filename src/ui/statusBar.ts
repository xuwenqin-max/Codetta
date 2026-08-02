import * as vscode from 'vscode';
import { levelLabels } from '../core/labels';
import type { ReaderState } from '../reader/controller';
import { readConfiguration } from '../services/configuration';

export class CodettaStatusBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
  private state: ReaderState = 'idle';

  constructor() {
    this.item.command = 'codetta.selectLevel';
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
      this.item.tooltip = '点击选择解释程度；运行 Toggle Reader 可重新开启。';
      return;
    }
    const spinner = this.state === 'analyzing' ? '$(loading~spin) ' : '$(book) ';
    const language = config.language === 'zh-CN' ? '中文' : config.language === 'en' ? 'EN' : config.language;
    this.item.text = `${spinner}Codetta · L${config.level} · ${language}`;
    this.item.tooltip = new vscode.MarkdownString([
      `**Codetta ${levelLabels[config.level].zh}模式**`,
      '',
      config.provider === 'local' ? '本地预览 · 代码不离开设备' : `AI · ${config.model}`,
      '',
      '点击切换解释程度',
    ].join('\n'));
  }
}
