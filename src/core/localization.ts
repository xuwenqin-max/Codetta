import type { ExplanationCandidate, KnowledgeCategory } from './types';

export function uiText<T extends string>(uiLanguage: 'zh-CN' | 'en', zh: T, en: T): T {
  return uiLanguage === 'zh-CN' ? zh : en;
}

export function localCandidateText(
  candidate: ExplanationCandidate,
  language: string,
): { readonly summary: string; readonly detail: string } {
  if (language === 'zh-CN' || language === 'auto') {
    return { summary: candidate.summary.zh, detail: candidate.detail.zh };
  }
  if (language === 'en') {
    return { summary: candidate.summary.en, detail: candidate.detail.en };
  }
  if (language === 'zh-TW') {
    return {
      summary: toTraditional(candidate.summary.zh),
      detail: toTraditional(candidate.detail.zh),
    };
  }
  const concept = translatedConcept(candidate.category, language);
  const evidence = candidate.evidence.trim().slice(0, 72);
  if (candidate.warning) return warningText(language, evidence);
  switch (language) {
    case 'ja':
      return {
        summary: `この行は「${concept}」に関わる重要な処理です。`,
        detail: `周辺の関数と呼び出し元を確認し、${concept}がプロジェクト全体に与える影響を確かめてください。根拠: ${evidence}`,
      };
    case 'ko':
      return {
        summary: `이 줄은 ${concept}에 관련된 중요한 처리입니다.`,
        detail: `주변 함수와 호출 위치를 함께 확인하여 ${concept}이 프로젝트 전체에 미치는 영향을 검증하세요. 근거: ${evidence}`,
      };
    case 'es':
      return {
        summary: `Esta línea contiene una decisión importante de ${concept}.`,
        detail: `Revisa la función y sus llamadas para confirmar cómo afecta ${concept} al proyecto completo. Evidencia: ${evidence}`,
      };
    case 'fr':
      return {
        summary: `Cette ligne porte une décision importante de ${concept}.`,
        detail: `Examinez la fonction et ses appels pour confirmer l'effet de ${concept} sur l'ensemble du projet. Indice : ${evidence}`,
      };
    case 'de':
      return {
        summary: `Diese Zeile enthält eine wichtige Entscheidung zu ${concept}.`,
        detail: `Prüfen Sie die umgebende Funktion und ihre Aufrufer, um die Auswirkung von ${concept} auf das Projekt zu bestätigen. Beleg: ${evidence}`,
      };
    default:
      return { summary: candidate.summary.en, detail: candidate.detail.en };
  }
}

const conceptNames: Readonly<Record<string, Readonly<Partial<Record<KnowledgeCategory, string>>>>> = {
  ja: {
    syntax: '構文', 'language-semantics': '言語仕様', 'control-flow': '制御フロー', 'data-flow': 'データフロー',
    'api-framework': 'API／フレームワーク', 'side-effect': '副作用', 'error-handling': 'エラー処理', architecture: '設計構造',
    'domain-logic': '業務ロジック', 'project-convention': 'プロジェクト規約', performance: '性能', concurrency: '並行処理',
    'correctness-risk': '正しさのリスク', embedded: '組み込み処理', 'scientific-computing': '科学計算／AI', database: 'データベース',
    'build-deployment': 'ビルド／配布',
  },
  ko: {
    syntax: '문법', 'language-semantics': '언어 동작', 'control-flow': '제어 흐름', 'data-flow': '데이터 흐름',
    'api-framework': 'API/프레임워크', 'side-effect': '외부 상태 변경', 'error-handling': '오류 처리', architecture: '아키텍처',
    'domain-logic': '도메인 로직', 'project-convention': '프로젝트 규칙', performance: '성능', concurrency: '동시성',
    'correctness-risk': '정확성 위험', embedded: '임베디드 처리', 'scientific-computing': '과학 계산/AI', database: '데이터베이스',
    'build-deployment': '빌드/배포',
  },
  es: {
    syntax: 'sintaxis', 'language-semantics': 'semántica del lenguaje', 'control-flow': 'flujo de control', 'data-flow': 'flujo de datos',
    'api-framework': 'API o framework', 'side-effect': 'efectos externos', 'error-handling': 'gestión de errores', architecture: 'arquitectura',
    'domain-logic': 'lógica de dominio', 'project-convention': 'convenciones del proyecto', performance: 'rendimiento', concurrency: 'concurrencia',
    'correctness-risk': 'riesgo de corrección', embedded: 'sistemas embebidos', 'scientific-computing': 'computación científica o IA', database: 'base de datos',
    'build-deployment': 'compilación o despliegue',
  },
  fr: {
    syntax: 'syntaxe', 'language-semantics': 'sémantique du langage', 'control-flow': 'flux de contrôle', 'data-flow': 'flux de données',
    'api-framework': 'API ou framework', 'side-effect': 'effets externes', 'error-handling': 'gestion des erreurs', architecture: 'architecture',
    'domain-logic': 'logique métier', 'project-convention': 'conventions du projet', performance: 'performance', concurrency: 'concurrence',
    'correctness-risk': 'risque de correction', embedded: 'systèmes embarqués', 'scientific-computing': 'calcul scientifique ou IA', database: 'base de données',
    'build-deployment': 'build ou déploiement',
  },
  de: {
    syntax: 'Syntax', 'language-semantics': 'Sprachsemantik', 'control-flow': 'Kontrollfluss', 'data-flow': 'Datenfluss',
    'api-framework': 'API oder Framework', 'side-effect': 'Seiteneffekte', 'error-handling': 'Fehlerbehandlung', architecture: 'Architektur',
    'domain-logic': 'Domänenlogik', 'project-convention': 'Projektkonventionen', performance: 'Leistung', concurrency: 'Nebenläufigkeit',
    'correctness-risk': 'Korrektheitsrisiko', embedded: 'Embedded-Systeme', 'scientific-computing': 'wissenschaftliches Rechnen oder KI', database: 'Datenbank',
    'build-deployment': 'Build oder Bereitstellung',
  },
};

function translatedConcept(category: KnowledgeCategory, language: string): string {
  return conceptNames[language]?.[category] ?? category;
}

function warningText(language: string, evidence: string): { readonly summary: string; readonly detail: string } {
  switch (language) {
    case 'ja': return { summary: 'この行はコードと説明の不一致、または正しさのリスクを示しています。', detail: `コードを現在の事実として、テストや要件で意図を確認してください。根拠: ${evidence}` };
    case 'ko': return { summary: '이 줄에는 코드와 설명의 불일치 또는 정확성 위험이 있습니다.', detail: `현재 코드를 기준으로 테스트나 요구사항에서 의도를 확인하세요. 근거: ${evidence}` };
    case 'es': return { summary: 'Esta línea puede contener una incoherencia o un riesgo de corrección.', detail: `Trata el código actual como fuente de verdad y confirma la intención con pruebas o requisitos. Evidencia: ${evidence}` };
    case 'fr': return { summary: 'Cette ligne peut contenir une incohérence ou un risque de correction.', detail: `Prenez le code actuel comme référence et confirmez l'intention avec les tests ou les exigences. Indice : ${evidence}` };
    case 'de': return { summary: 'Diese Zeile kann eine Inkonsistenz oder ein Korrektheitsrisiko enthalten.', detail: `Behandeln Sie den aktuellen Code als maßgeblich und prüfen Sie die Absicht anhand von Tests oder Anforderungen. Beleg: ${evidence}` };
    default: return { summary: 'This line may contain an inconsistency or correctness risk.', detail: `Treat the current code as the source of truth and confirm intent in tests or requirements. Evidence: ${evidence}` };
  }
}

function toTraditional(value: string): string {
  const map: Readonly<Record<string, string>> = {
    这: '這', 里: '裡', 会: '會', 为: '為', 后: '後', 个: '個', 数: '數', 据: '據', 处: '處',
    义: '義', 发: '發', 现: '現', 过: '過', 程: '程', 线: '線', 变: '變', 试: '試', 验: '驗',
    误: '誤', 应: '應', 关: '關', 键: '鍵', 状: '狀', 态: '態', 读: '讀', 写: '寫', 与: '與',
    从: '從', 进: '進', 还: '還', 选: '選', 项: '項', 类: '類', 结: '結', 果: '果', 调: '調',
    用: '用', 逻: '邏', 辑: '輯', 确: '確', 认: '認', 实: '實', 际: '際', 体: '體', 网: '網',
    络: '絡', 远: '遠', 续: '續', 开: '開', 闭: '閉', 输: '輸', 入: '入', 载: '載', 设: '設',
    计: '計', 仅: '僅', 凭: '憑', 无: '無', 法: '法', 复: '複', 制: '製', 区: '區',
  };
  return [...value].map((character) => map[character] ?? character).join('');
}
