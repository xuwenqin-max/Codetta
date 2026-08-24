export interface ProviderPreset {
  readonly id: 'openai' | 'deepseek' | 'qwen' | 'custom';
  readonly label: string;
  readonly description: string;
  readonly baseUrl: string;
  readonly model: string;
}

export const providerPresets: readonly ProviderPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    description: 'OpenAI API · gpt-4.1-mini',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    description: 'DeepSeek API · deepseek-v4-flash',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-v4-flash',
  },
  {
    id: 'qwen',
    label: '通义千问 / Qwen',
    description: '阿里云百炼中国区 · qwen3.7-plus（可修改）',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen3.7-plus',
  },
  {
    id: 'custom',
    label: '其他 OpenAI-compatible',
    description: '手动填写 Base URL 和 Model ID',
    baseUrl: '',
    model: '',
  },
];
