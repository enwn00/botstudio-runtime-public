// AI 봇 만들기 — 반복 뼈대(AIB-20 ~ 24).
// Anthropic 공식 SDK 의 Tool Runner(client.beta.messages.toolRunner)가 「요청 → 도구 실행 → 결과 넣기」를 되풀이하고,
// 여기서는 응답 하나마다 사용량을 더하며 우리 상한을 지킨다. 상한에 닿으면 그 차례의 도구를 실행하기 전에 반복에서 빠져나온다
// (for await 를 break 하면 Tool Runner 는 그 응답의 도구를 부르지 않는다).
//   - 한 번 부를 때 max_tokens 16000 · 한 번 실행에 도구 반복 40회 · 합계 토큰 30만
//   - 거절(refusal): 그 차례 도구를 실행하지 않고 멈춘다. 다른 모델로 넘기는 fallbacks 는 켜지 않는다
//   - 잘림(max_tokens): 그 차례 도구를 실행하지 않고 멈춘다(마지막 도구 입력이 잘렸을 수 있다)
//   - API 오류: SDK 가 다시 시도한 뒤에도 실패하면 멈춘다
//   - task budget(베타)은 쓰지 않는다 — 모델에게 알리는 남은 양 없이 우리 상한만 쓴다
import Anthropic, { APIError, APIUserAbortError } from '@anthropic-ai/sdk';
import type { BetaRunnableTool } from '@anthropic-ai/sdk/lib/tools/BetaRunnableTool';
import type { BetaMessage, BetaMessageParam, BetaUsage } from '@anthropic-ai/sdk/resources/beta/messages/messages';

export const AI_MODEL = 'claude-opus-5-5';
export type AiEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface AiLimits {
  /** 한 번 부를 때 받을 출력 토큰 상한 */
  maxTokensPerCall: number;
  /** 한 번 실행에서 도구를 실행하는 차례 수 상한 */
  maxToolRounds: number;
  /** 한 번 실행에서 쓴 토큰 합계(입력 · 출력 · 캐시 읽기 · 캐시 쓰기) 상한 */
  maxTotalTokens: number;
}
export const AI_LIMITS: AiLimits = { maxTokensPerCall: 16_000, maxToolRounds: 40, maxTotalTokens: 300_000 };

export interface AiUsage { input: number; output: number; cacheRead: number; cacheWrite: number; total: number }
export const emptyUsage = (): AiUsage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 });

export function addUsage(sum: AiUsage, u: BetaUsage): AiUsage {
  const input = sum.input + (u.input_tokens ?? 0);
  const output = sum.output + (u.output_tokens ?? 0);
  const cacheRead = sum.cacheRead + (u.cache_read_input_tokens ?? 0);
  const cacheWrite = sum.cacheWrite + (u.cache_creation_input_tokens ?? 0);
  return { input, output, cacheRead, cacheWrite, total: input + output + cacheRead + cacheWrite };
}

/**
 * 멈춘 까닭.
 * done: 모델이 일을 마침 · tool_limit: 도구 반복 상한 · token_limit: 합계 토큰 상한 · refusal: 모델이 거절 ·
 * max_tokens: 한 번의 출력이 상한에서 잘림 · context_limit: 대화가 모델이 읽을 수 있는 양을 넘음 ·
 * api_error: API 오류(다시 시도 뒤에도) · cancelled: 멈추기 · error: 그 밖의 오류 ·
 * waiting: 계획을 보이고 관리자 확인을 기다림(그 차례의 도구는 실행하고 다음 요청을 보내지 않음, AIB-12)
 */
export type AiStopReason = 'done' | 'waiting' | 'tool_limit' | 'token_limit' | 'refusal' | 'max_tokens' | 'context_limit' | 'api_error' | 'cancelled' | 'error';

export interface AiStop {
  reason: AiStopReason;
  /** 화면에 보일 한 줄 */
  message: string;
  /** 거절일 때 stop_details.category(모를 때 null) */
  category?: string | null;
  /** API 오류일 때 HTTP 상태(연결 실패는 null) */
  status?: number | null;
}

const STOP_TEXT: Record<AiStopReason, string> = {
  done: '끝났습니다.',
  waiting: '관리자 확인을 기다립니다.',
  tool_limit: '도구 반복 상한에 닿아 멈췄습니다.',
  token_limit: '토큰 상한에 닿아 멈췄습니다.',
  refusal: '모델이 이 요청을 거절해 멈췄습니다. 이번 차례의 도구는 실행하지 않았습니다.',
  max_tokens: '한 번의 답이 출력 상한에서 잘려 멈췄습니다. 이번 차례의 도구는 실행하지 않았습니다.',
  context_limit: '대화가 모델이 한 번에 읽을 수 있는 양을 넘어 멈췄습니다.',
  api_error: 'Claude API 오류로 멈췄습니다(다시 시도한 뒤에도 실패).',
  cancelled: '멈췄습니다.',
  error: '알 수 없는 오류로 멈췄습니다.',
};
export const stopOf = (reason: AiStopReason, extra: Omit<AiStop, 'reason' | 'message'> = {}): AiStop => ({ reason, message: STOP_TEXT[reason], ...extra });

export interface AiTurn {
  /** 몇 번째 모델 호출인가(1부터) */
  call: number;
  message: BetaMessage;
  usage: AiUsage;
  toolRounds: number;
}

export interface AiRunInput {
  client: Anthropic;
  system: string;
  messages: BetaMessageParam[];
  tools: BetaRunnableTool[];
  model?: string;
  effort?: AiEffort;
  limits?: AiLimits;
  signal?: AbortSignal;
  /** 응답 하나를 받을 때마다(도구를 실행하기 전) — 진행 저장 · 표시에 쓴다 */
  onTurn?: (turn: AiTurn) => void | Promise<void>;
  /** 참이면 그 차례의 도구까지만 실행하고 다음 요청을 보내지 않는다(계획을 보인 뒤 관리자 확인을 기다릴 때) */
  pauseAfterTools?: (message: BetaMessage) => boolean;
}

export interface AiRunResult {
  stop: AiStop;
  usage: AiUsage;
  /** 모델을 부른 횟수 */
  calls: number;
  /** 도구를 실행한 차례 수 */
  toolRounds: number;
  /** 지금까지의 대화(처음 보낸 것 + 모델 답 + 도구 결과) */
  messages: BetaMessageParam[];
  final: BetaMessage | null;
}

/** Tool Runner 에 넘길 요청 — 계약 시험이 모양을 본다 */
export function runnerParams({ system, messages, tools, model = AI_MODEL, effort = 'medium', limits = AI_LIMITS }: Pick<AiRunInput, 'system' | 'messages' | 'tools' | 'model' | 'effort' | 'limits'>) {
  return {
    model,
    max_tokens: limits.maxTokensPerCall,
    // Opus 5.5 는 생각을 끌 수 없다 — 깊이는 effort 로 정하고, 기본값(medium)에 기대지 않고 적어 둔다
    thinking: { type: 'adaptive' as const },
    output_config: { effort },
    // 이 모델은 tool_choice 의 any · tool 을 받지 않는다 — auto 로 두고 프롬프트로 이끈다
    tool_choice: { type: 'auto' as const },
    system,
    tools,
    messages,
  };
}

/** 한 번 실행한다. 던지지 않는다 — 어떻게 끝났든 stop 에 까닭을 담아 돌려준다 */
export async function runAgent(input: AiRunInput): Promise<AiRunResult> {
  const limits = input.limits ?? AI_LIMITS;
  const runner = input.client.beta.messages.toolRunner(runnerParams({ ...input, limits }), input.signal ? { signal: input.signal } : undefined);
  let usage = emptyUsage();
  let calls = 0, toolRounds = 0;
  let final: BetaMessage | null = null;
  let stop: AiStop | null = null;
  let paused: BetaMessageParam[] | null = null;
  try {
    for await (const message of runner) {
      calls += 1;
      final = message;
      usage = addUsage(usage, message.usage);
      await input.onTurn?.({ call: calls, message, usage, toolRounds });
      if (input.signal?.aborted) { stop = stopOf('cancelled'); break; }
      switch (message.stop_reason) {
        case 'refusal':
          stop = stopOf('refusal', { category: message.stop_details?.category ?? null });
          break;
        case 'max_tokens':
          stop = stopOf('max_tokens');
          break;
        case 'model_context_window_exceeded':
          stop = stopOf('context_limit');
          break;
        case 'tool_use':
          if (toolRounds >= limits.maxToolRounds) stop = stopOf('tool_limit');
          else if (usage.total >= limits.maxTotalTokens) stop = stopOf('token_limit');
          else if (input.pauseAfterTools?.(message)) {
            // 이 차례의 도구는 실행해 결과를 대화에 남기고, 모델에게 다시 묻지 않는다 — 이어 가기는 관리자 말을 붙여 새로 돈다
            toolRounds += 1;
            const results = await runner.generateToolResponse();
            const history = [...runner.params.messages];
            if (history.at(-1)?.role !== 'assistant') history.push({ role: 'assistant', content: message.content });
            if (results) history.push(results);
            paused = history;
            stop = stopOf('waiting');
          } else toolRounds += 1; // 반복을 이어 가면 Tool Runner 가 이 차례의 도구를 실행한다
          break;
        case 'pause_turn':
          // 서버가 이어서 하는 차례 — 다음 요청을 보내기 전에 토큰 상한만 본다
          if (usage.total >= limits.maxTotalTokens) stop = stopOf('token_limit');
          break;
        default:
          // end_turn · stop_sequence · 모르는 까닭 — Tool Runner 도 여기서 멈춘다
          break;
      }
      if (stop) break;
    }
    stop ??= stopOf('done');
  } catch (error) {
    if (error instanceof APIUserAbortError || input.signal?.aborted) stop = stopOf('cancelled');
    else if (error instanceof APIError) stop = stopOf('api_error', { status: error.status ?? null });
    else stop = stopOf('error');
  }
  return { stop, usage, calls, toolRounds, messages: paused ?? [...runner.params.messages], final };
}
