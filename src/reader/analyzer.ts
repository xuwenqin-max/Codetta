import { createHash } from 'node:crypto';
import type {
  AnalysisOptions,
  ExplanationCandidate,
  KnowledgeCategory,
  LocalizedText,
  ReaderLevel,
} from '../core/types';

interface CandidateInput {
  readonly line: number;
  readonly endLine?: number;
  readonly code: string;
  readonly category: KnowledgeCategory;
  readonly kind?: ExplanationCandidate['kind'];
  readonly minLevel: ReaderLevel;
  readonly importance: number;
  readonly summary: LocalizedText;
  readonly detail: LocalizedText;
  readonly evidence?: string;
  readonly warning?: boolean;
}

const functionKeywords = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'new']);

export function analyzeText(
  text: string,
  languageId: string,
  options: AnalysisOptions,
  lineOffset = 0,
): readonly ExplanationCandidate[] {
  const lines = text.split(/\r?\n/);
  const candidates: ExplanationCandidate[] = [];
  let previousComment = '';

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? '';
    const trimmed = raw.trim();
    const absoluteLine = index + lineOffset;
    const next = (lines[index + 1] ?? '').trim();

    if (!trimmed) {
      previousComment = '';
      continue;
    }

    if (isCommentOnly(trimmed, languageId)) {
      previousComment = stripComment(trimmed);
      continue;
    }

    const hasClearComment = hasSubstantialInlineComment(trimmed, languageId) || previousComment.length >= 12;
    const candidate = detectHighValuePattern(trimmed, next, previousComment, absoluteLine, languageId);
    previousComment = '';

    if (!candidate) {
      continue;
    }

    if (hasClearComment && !candidate.warning) {
      continue;
    }

    const full = materialize(candidate);
    const forced = options.forceLines?.has(absoluteLine) ?? false;
    const adjustment = options.categoryAdjustments?.[full.category] ?? 0;
    const effectiveLevel = clampLevel(options.level + adjustment);
    const always = options.alwaysCategories?.has(full.category) ?? false;
    const suppressed = options.suppressedCategories?.has(full.category) ?? false;
    const densityThreshold = 0.58 + Math.max(0, 1 - options.density) * 0.3;

    if (!forced && !full.warning && suppressed) {
      continue;
    }

    if (!forced && !always && (full.minLevel > effectiveLevel || full.importance < densityThreshold)) {
      continue;
    }

    if (options.hiddenIds?.has(full.id)) {
      continue;
    }

    const existingAtLine = candidates.findIndex((item) => item.line === full.line);
    if (existingAtLine >= 0) {
      const existing = candidates[existingAtLine];
      if (existing && existing.importance < full.importance) {
        candidates[existingAtLine] = full;
      }
    } else {
      candidates.push(full);
    }
  }

  return candidates;
}

export function createInstantCandidate(code: string, line: number): ExplanationCandidate {
  const trimmed = code.trim();
  const assignment = trimmed.match(/(?:const|let|var)?\s*([A-Za-z_$][\w$]*)\s*=(?!=)/);
  const call = trimmed.match(/([A-Za-z_$][\w$.]*)\s*\(/);
  const summary: LocalizedText = assignment?.[1]
    ? {
        zh: `这里更新 ${assignment[1]}，后续读取会使用这个新结果。`,
        en: `This updates ${assignment[1]}, so later reads use the new result.`,
      }
    : call?.[1]
      ? {
          zh: `这里调用 ${call[1]}，把当前流程交给它完成一项子任务。`,
          en: `This calls ${call[1]}, delegating a subtask from the current flow.`,
        }
      : {
          zh: '这行参与当前的数据或控制流程；仅凭局部代码无法可靠判断项目意图。',
          en: 'This line participates in the current data or control flow; its project intent cannot be confirmed from this local fragment alone.',
        };
  return materialize({
    line,
    code,
    category: assignment ? 'data-flow' : call ? 'architecture' : 'language-semantics',
    minLevel: 1,
    importance: 1,
    summary,
    detail: {
      zh: '这是一次临时解释，不会改变你的长期阅读偏好。继续查看所在函数及调用关系，才能确认它对整个项目的真实影响。',
      en: 'This is a temporary explanation and does not change long-term preferences. Inspect the containing function and its callers to confirm the project-level effect.',
    },
  });
}

function detectHighValuePattern(
  code: string,
  next: string,
  previousComment: string,
  line: number,
  languageId: string,
): CandidateInput | undefined {
  const mismatch = detectNumericCommentMismatch(previousComment, code, line);
  if (mismatch) {
    return mismatch;
  }

  if (/\b(__disable_irq|__enable_irq|NVIC_|ISR\b|IRQHandler\b|volatile\b|DMA\b)/i.test(code)) {
    return {
      line,
      code,
      category: 'embedded',
      kind: 'block',
      minLevel: 1,
      importance: 0.98,
      summary: {
        zh: '这里在处理会被中断或 DMA 并发访问的共享状态。',
        en: 'This protects or coordinates state shared with an interrupt or DMA path.',
      },
      detail: {
        zh: '主流程与中断可能在不同时间改写同一份数据；这里的关键不是语法，而是避免读取到一半更新的中间状态。',
        en: 'The main path and an interrupt can mutate the same data at different times; the important part is avoiding a partially updated state.',
      },
    };
  }

  if (/\bPromise\.all\s*\(|\b(?:forkJoin|allSettled)\s*\(/.test(code)) {
    return {
      line,
      code,
      category: 'concurrency',
      kind: 'block',
      minLevel: 2,
      importance: 0.92,
      summary: {
        zh: '这些独立任务会并行等待，整体耗时由最慢的一项主导。',
        en: 'These independent tasks are awaited together, so the slowest one dominates total time.',
      },
      detail: {
        zh: '并行可以减少串行等待，但失败策略取决于所用组合 API；需要关注某一项失败时其他结果是否仍会保留。',
        en: 'Parallel waiting reduces serial latency, but failure behavior depends on the combinator; check what happens to the other results when one task fails.',
      },
    };
  }

  if (/\b(fetch|axios\.|request\(|http\.|https\.|client\.(?:get|post|put|delete))/.test(code)) {
    return {
      line,
      code,
      category: 'side-effect',
      minLevel: 1,
      importance: 0.9,
      summary: {
        zh: '这里会访问进程外部的网络服务，后续结果依赖远端响应。',
        en: 'This crosses the process boundary to a network service, so later behavior depends on the remote response.',
      },
      detail: {
        zh: '网络调用比普通函数调用更慢且可能超时、失败或返回异常数据；错误处理和取消逻辑通常值得一起检查。',
        en: 'Network calls are slower than normal function calls and can time out, fail, or return malformed data; error and cancellation handling deserve attention.',
      },
    };
  }

  if (/\b(query|execute|findOne|findMany|insert|update|deleteMany|transaction|commit|rollback)\s*\(/i.test(code)) {
    return {
      line,
      code,
      category: 'database',
      minLevel: 1,
      importance: 0.89,
      summary: {
        zh: '这里读取或改变持久化数据，会影响当前流程之外的系统状态。',
        en: 'This reads or changes persisted data, affecting state beyond the current call.',
      },
      detail: {
        zh: '需要结合事务边界判断失败时是否会留下部分写入，并关注查询结果为空或并发更新的情况。',
        en: 'Inspect the transaction boundary to see whether failures can leave partial writes, and consider empty results or concurrent updates.',
      },
    };
  }

  if (/\b(useEffect|onMounted|componentDidMount)\s*\(/.test(code)) {
    return {
      line,
      code,
      category: 'api-framework',
      kind: 'block',
      minLevel: 2,
      importance: 0.86,
      summary: {
        zh: '这段逻辑由组件生命周期触发，不是普通的顺序调用。',
        en: 'This logic is triggered by the component lifecycle rather than ordinary sequential execution.',
      },
      detail: {
        zh: '它何时重跑以及是否需要清理资源，取决于依赖项或框架生命周期；重复订阅和陈旧状态是常见风险。',
        en: 'When it reruns and whether it must clean up resources depends on dependencies or lifecycle rules; duplicate subscriptions and stale state are common risks.',
      },
    };
  }

  if (/\b(catch\s*\(|except\b|throw\b|raise\b)/.test(code)) {
    return {
      line,
      code,
      category: 'error-handling',
      minLevel: 2,
      importance: 0.84,
      summary: {
        zh: /catch|except/.test(code)
          ? '异常流程在这里被接管，正常执行路径会从此处分叉。'
          : '这里主动终止正常流程，把当前状态作为异常向上交出。',
        en: /catch|except/.test(code)
          ? 'The exceptional path is handled here, splitting away from normal execution.'
          : 'This deliberately stops the normal path and propagates the current state as an error.',
      },
      detail: {
        zh: '重点检查异常是被恢复、转换还是仅记录；静默吞掉错误可能让后续状态与真实失败不一致。',
        en: 'Check whether the error is recovered, translated, or merely logged; silently swallowing it can leave later state inconsistent with the real failure.',
      },
    };
  }

  if (isGuardClause(code, next)) {
    return {
      line,
      endLine: line + 1,
      code,
      category: 'control-flow',
      kind: 'block',
      minLevel: 2,
      importance: 0.82,
      summary: {
        zh: '条件不满足时会提前结束，后面的主流程只处理有效状态。',
        en: 'Invalid state exits early, leaving the main path to handle only valid input.',
      },
      detail: {
        zh: '这是保护式分支：先挡住无效、无权限或缺失的数据，减少主流程中的嵌套，也避免后续代码使用不可靠的值。',
        en: 'This guard blocks invalid, unauthorized, or missing data up front, reducing nesting and preventing later code from using an unreliable value.',
      },
    };
  }

  if (/\bawait\b/.test(code)) {
    const assigned = code.match(/(?:const|let|var|\w+)\s+(\w+)\s*=.*\bawait\b/);
    const variable = assigned?.[1];
    return {
      line,
      code,
      category: 'language-semantics',
      minLevel: 3,
      importance: 0.74,
      summary: {
        zh: variable
          ? `等待异步结果后保存到 ${variable}，后续逻辑依赖这份数据。`
          : '当前流程会在这里等待异步操作完成，再继续向下执行。',
        en: variable
          ? `The asynchronous result is awaited and stored in ${variable} for later logic.`
          : 'Execution pauses here until the asynchronous operation finishes, then continues below.',
      },
      detail: {
        zh: '等待期间不会阻塞整个程序线程，但当前 async 函数不会继续；失败时通常会以异常方式离开当前路径。',
        en: 'The whole program thread is not blocked, but this async function does not continue; failures normally leave this path as an exception.',
      },
    };
  }

  if (/^\s*(for|while)\b|^\s*for\s+.+\s+in\s+/.test(code)) {
    return {
      line,
      code,
      category: 'control-flow',
      kind: 'block',
      minLevel: 3,
      importance: 0.7,
      summary: {
        zh: '接下来的代码会重复执行；循环边界决定处理范围和结束条件。',
        en: 'The following block repeats; its boundary determines what is processed and when it stops.',
      },
      detail: {
        zh: '理解这段逻辑时先确认每轮改变什么、何时退出，以及循环体是否包含网络、磁盘或其他高成本操作。',
        en: 'Identify what changes each iteration, when it exits, and whether the body contains network, disk, or other expensive work.',
      },
    };
  }

  const functionName = detectFunctionName(code, languageId);
  if (functionName) {
    const humanName = humanizeIdentifier(functionName);
    return {
      line,
      code,
      category: 'architecture',
      kind: 'function',
      minLevel: 1,
      importance: 0.78,
      summary: {
        zh: `这里开始“${humanName.zh}”这项完整职责。`,
        en: `This begins the complete “${humanName.en}” responsibility.`,
      },
      detail: {
        zh: '函数把一组步骤封装成可复用边界；要判断真实项目意图，应继续查看调用它的位置、返回值和外部影响。',
        en: 'The function packages a sequence behind a reusable boundary; inspect callers, return values, and side effects to confirm its project-specific intent.',
      },
    };
  }

  if (/\b(?:loss\.backward|optimizer\.step|model\.(?:fit|predict|eval|train)|torch\.no_grad)\b/.test(code)) {
    return {
      line,
      code,
      category: 'scientific-computing',
      minLevel: 1,
      importance: 0.9,
      summary: {
        zh: '这里推进模型训练或推理状态，是实验流程的关键节点。',
        en: 'This advances model training or inference state, making it a key experiment step.',
      },
      detail: {
        zh: '需要结合数据批次、梯度状态和模型模式理解；这些调用的先后顺序会直接改变训练结果。',
        en: 'Interpret this together with the data batch, gradient state, and model mode; call order directly affects training results.',
      },
    };
  }

  if (/\b(?:process\.env|os\.environ|getenv\s*\(|System\.getenv)\b/.test(code)) {
    return {
      line,
      code,
      category: 'project-convention',
      minLevel: 2,
      importance: 0.81,
      summary: {
        zh: '运行行为从环境配置中注入，同一份代码在不同环境可能表现不同。',
        en: 'Runtime behavior is injected through environment configuration, so the same code can behave differently across environments.',
      },
      detail: {
        zh: '环境变量常用于密钥、服务地址和功能开关；不要在解释、日志或版本库中暴露它的真实值。',
        en: 'Environment variables commonly hold secrets, service addresses, and feature flags; their real values must not appear in explanations, logs, or source control.',
      },
    };
  }

  return undefined;
}

function detectNumericCommentMismatch(comment: string, code: string, line: number): CandidateInput | undefined {
  if (!comment) {
    return undefined;
  }
  const commentNumber = comment.match(/\b(\d+)\b/)?.[1];
  const codeNumber = code.match(/(?:===?|>=?|<=?)\s*(\d+)\b/)?.[1];
  if (!commentNumber || !codeNumber || commentNumber === codeNumber) {
    return undefined;
  }
  return {
    line,
    code,
    category: 'correctness-risk',
    kind: 'warning',
    minLevel: 1,
    importance: 1,
    warning: true,
    summary: {
      zh: `注释可能已过期：注释写的是 ${commentNumber}，代码当前使用 ${codeNumber}。`,
      en: `The comment may be stale: it says ${commentNumber}, while the code currently uses ${codeNumber}.`,
    },
    detail: {
      zh: '代码是最终事实来源。请结合测试或需求确认哪个数字才是预期规则，再决定是否修正注释或实现。',
      en: 'Code is the current source of truth. Confirm the intended rule from tests or requirements before changing either the comment or implementation.',
    },
  };
}

function materialize(input: CandidateInput): ExplanationCandidate {
  const identity = `${input.line}:${input.category}:${input.code.trim()}`;
  return {
    id: createHash('sha1').update(identity).digest('hex').slice(0, 16),
    line: input.line,
    endLine: input.endLine ?? input.line,
    code: input.code,
    category: input.category,
    kind: input.kind ?? 'line',
    minLevel: input.minLevel,
    importance: input.importance,
    summary: input.summary,
    detail: input.detail,
    evidence: input.evidence ?? input.code.trim(),
    warning: input.warning,
  };
}

function detectFunctionName(code: string, languageId: string): string | undefined {
  const patterns = languageId === 'python'
    ? [/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/]
    : [
        /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/,
        /^\s*(?:export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/,
        /^\s*(?:(?:public|private|protected|static|final|virtual|inline|constexpr|synchronized|native|abstract|override)\s+)*(?:[\w:<>,.?&*\[\]]+\s+)+([A-Za-z_$][\w$]*)\s*\([^;]*\)\s*(?:\{|$)/,
      ];

  for (const pattern of patterns) {
    const match = code.match(pattern);
    const name = match?.[1];
    if (name && !functionKeywords.has(name)) {
      return name;
    }
  }
  return undefined;
}

function humanizeIdentifier(value: string): { zh: string; en: string } {
  const words = value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  const zhVerbs: Readonly<Record<string, string>> = {
    get: '获取',
    fetch: '获取',
    load: '加载',
    create: '创建',
    update: '更新',
    delete: '删除',
    remove: '移除',
    validate: '校验',
    process: '处理',
    calculate: '计算',
    compute: '计算',
    save: '保存',
    send: '发送',
    handle: '处理',
    render: '渲染',
    parse: '解析',
    build: '构建',
    initialize: '初始化',
    init: '初始化',
  };
  const parts = words.split(/\s+/).filter(Boolean);
  const first = parts[0] ?? value;
  const rest = parts.slice(1).join(' ');
  const zh = zhVerbs[first] ? `${zhVerbs[first]}${rest ? ` ${rest}` : ''}` : words;
  return { zh, en: words || value };
}

function isGuardClause(code: string, next: string): boolean {
  if (!/^\s*if\b/.test(code)) {
    return false;
  }
  return /^(?:return\b|throw\b|raise\b|break\b|continue\b)/.test(next)
    || /\{\s*(?:return\b|throw\b)/.test(code);
}

function isCommentOnly(code: string, languageId: string): boolean {
  return /^\/\//.test(code)
    || /^\/\*/.test(code)
    || /^\*/.test(code)
    || /^#/.test(code)
    || (languageId === 'python' && /^(?:'''|\"\"\")/.test(code));
}

function stripComment(code: string): string {
  return code.replace(/^\s*(?:\/\/|\/\*+|\*+|#|'''|\"\"\")\s*/, '').replace(/\*\/$/, '').trim();
}

function hasSubstantialInlineComment(code: string, languageId: string): boolean {
  const marker = languageId === 'python' ? code.indexOf('#') : code.indexOf('//');
  if (marker <= 0) {
    return false;
  }
  return code.slice(marker + (languageId === 'python' ? 1 : 2)).trim().length >= 8;
}

function clampLevel(value: number): ReaderLevel {
  return Math.max(1, Math.min(5, Math.round(value))) as ReaderLevel;
}
