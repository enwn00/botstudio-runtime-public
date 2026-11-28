// Claude 로 답을 만든다 — 검색한 조각을 search_result 블록으로 넣고 인용을 켠다(https://platform.claude.com/docs/en/build-with-claude/search-results).
// 모델은 환경 값으로 정한다(기본 claude-opus-5-5). Opus 5.5 는 생각(thinking)을 끌 수 없어 effort 로 깊이를 줄인다.
import Anthropic from '@anthropic-ai/sdk';
import type { BetaContentBlockParam } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { Hit } from '../knowledge/search.ts';
import type { AnswerResult, Answerer } from './answerer.ts';
import { ANSWER_SYSTEM, NO_ANSWER, questionBlock } from './prompts.ts';

export interface ClaudeOptions {
  apiKey: string;
  model: string;
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  timeoutMs: number;
  /** 테스트가 HTTP 를 가로챌 때 */
  fetch?: typeof fetch;
}

export class ClaudeAnswerer implements Answerer {
  readonly fake = false;
  readonly verifies = true;
  readonly name: string;
  private readonly client: Anthropic;
  private readonly options: ClaudeOptions;

  constructor(options: ClaudeOptions) {
    this.options = options;
    this.name = options.model;
    // 다시 시도는 한 번만 — 고객이 기다리는 요청이라 오래 끌지 않는다
    this.client = new Anthropic({ apiKey: options.apiKey, timeout: options.timeoutMs, maxRetries: 1, ...(options.fetch ? { fetch: options.fetch } : {}) });
  }

  /** 보낼 요청 — 계약 테스트가 모양을 본다 */
  request(question: string, hits: Hit[]) {
    const results: BetaContentBlockParam[] = hits.map((h) => ({
      type: 'search_result',
      source: `kb://${h.chunk.id}`,
      title: h.chunk.heading,
      content: [{ type: 'text', text: h.chunk.text }],
      citations: { enabled: true },
    }));
    return {
      model: this.options.model,
      max_tokens: 4096,
      // 거절되면 서버가 알맞은 모델로 다시 돌린다(fallbacks: "default")
      betas: ['server-side-fallback-2026-07-01'] as Anthropic.Beta.AnthropicBeta[],
      fallbacks: 'default' as const,
      output_config: { effort: this.options.effort },
      system: ANSWER_SYSTEM,
      messages: [{ role: 'user' as const, content: [...results, { type: 'text' as const, text: questionBlock(question) }] }],
    };
  }

  async answer({ question, hits, timeoutMs }: { question: string; hits: Hit[]; timeoutMs?: number }): Promise<AnswerResult> {
    const started = Date.now();
    const model = this.options.model;
    try {
      const res = await this.client.beta.messages.create(this.request(question, hits), timeoutMs ? { timeout: timeoutMs, maxRetries: 0 } : undefined); // 예산에서 준 시간이 있으면 재시도 없이 그 안에서
      const ms = Date.now() - started;
      if (res.stop_reason === 'refusal') return { kind: 'refused', reason: `모델이 거절함(${res.stop_details?.category ?? '분류 없음'})`, model: res.model, ms };
      const texts = res.content.flatMap((b) => (b.type === 'text' ? [b] : []));
      const text = texts.map((b) => b.text).join('').trim();
      const cited = [...new Set(texts.flatMap((b) => (b.citations ?? []).flatMap((c) => (c.type === 'search_result_location' ? [c.search_result_index] : []))))]
        .filter((i) => i >= 0 && i < hits.length);
      if (!text || text.includes(NO_ANSWER)) return { kind: 'no_answer', reason: '모델이 근거로 답할 수 없다고 함', model: res.model, ms };
      if (!cited.length) return { kind: 'no_answer', reason: '답에 인용이 없음 — 근거 없는 답은 내보내지 않음', model: res.model, ms };
      if (res.stop_reason === 'max_tokens') return { kind: 'failed', reason: '답이 길이 한도에서 잘림', model: res.model, ms };
      return { kind: 'answered', text, cited, model: res.model, ms, usage: { input: res.usage.input_tokens, output: res.usage.output_tokens } };
    } catch (error) {
      return { kind: 'failed', reason: failureReason(error), model, ms: Date.now() - started };
    }
  }
}

/** 사람이 읽을 실패 이유 — 오류 종류로 가른다(문장 비교를 하지 않는다) */
function failureReason(error: unknown): string {
  if (error instanceof Anthropic.APIConnectionTimeoutError) return '모델 응답 시간 초과';
  if (error instanceof Anthropic.APIConnectionError) return '모델 API 에 연결하지 못함';
  if (error instanceof Anthropic.AuthenticationError) return '모델 API 키가 맞지 않음(ANTHROPIC_API_KEY)';
  if (error instanceof Anthropic.RateLimitError) return '모델 API 호출 한도에 걸림';
  if (error instanceof Anthropic.APIError) return `모델 API 오류(${error.status ?? '상태 없음'})`;
  return `모델 호출 실패: ${error instanceof Error ? error.message : String(error)}`;
}
