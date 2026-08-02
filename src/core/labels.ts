import type { KnowledgeCategory, ReaderLevel } from './types';

export const levelLabels: Readonly<Record<ReaderLevel, { zh: string; en: string }>> = {
  1: { zh: '极简', en: 'Expert' },
  2: { zh: '精简', en: 'Experienced' },
  3: { zh: '标准', en: 'Developer' },
  4: { zh: '详细', en: 'Beginner-friendly' },
  5: { zh: '教学', en: 'Learning' },
};

export const categoryLabels: Readonly<Record<KnowledgeCategory, { zh: string; en: string }>> = {
  syntax: { zh: '基础语法', en: 'Syntax' },
  'language-semantics': { zh: '语言机制', en: 'Language semantics' },
  'control-flow': { zh: '控制流程', en: 'Control flow' },
  'data-flow': { zh: '数据流', en: 'Data flow' },
  'api-framework': { zh: 'API / 框架', en: 'API / Framework' },
  'side-effect': { zh: '外部影响', en: 'Side effects' },
  'error-handling': { zh: '错误处理', en: 'Error handling' },
  architecture: { zh: '架构关系', en: 'Architecture' },
  'domain-logic': { zh: '项目 / 业务逻辑', en: 'Project / domain logic' },
  'project-convention': { zh: '项目约定', en: 'Project conventions' },
  performance: { zh: '性能', en: 'Performance' },
  concurrency: { zh: '并发', en: 'Concurrency' },
  'correctness-risk': { zh: '正确性风险', en: 'Correctness risks' },
  embedded: { zh: '嵌入式', en: 'Embedded systems' },
  'scientific-computing': { zh: '科学计算 / AI', en: 'Scientific computing / AI' },
  database: { zh: '数据库', en: 'Database' },
  'build-deployment': { zh: '构建 / 部署', en: 'Build / deployment' },
};

export function isChineseLanguage(language: string): boolean {
  return language === 'zh-CN' || language === 'zh-TW' || language === 'auto';
}
