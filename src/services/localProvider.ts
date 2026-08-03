import type { Explanation, ExplanationProvider, ExplanationRequest } from '../core/types';
import { localCandidateText } from '../core/localization';

export class LocalExplanationProvider implements ExplanationProvider {
  readonly id = 'local';
  readonly label = 'Local';

  async explain(request: ExplanationRequest, _signal?: AbortSignal): Promise<readonly Explanation[]> {
    return request.candidates.map((candidate) => {
      const text = localCandidateText(candidate, request.targetLanguage);
      return {
        id: candidate.id,
        line: candidate.line,
        endLine: candidate.endLine,
        category: candidate.category,
        kind: candidate.kind,
        summary: text.summary,
        detail: text.detail,
        evidence: candidate.evidence,
        confidence: 'high',
        warning: candidate.warning,
        source: 'local',
      };
    });
  }

  async testConnection(): Promise<void> {}
}
