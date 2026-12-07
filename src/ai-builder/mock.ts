// AI 봇 만들기 — 흉내 모드(AIB-03).
// 실제 API 를 부르지 않는 가짜 모델. 정해 둔 대본(도구 호출 순서)대로 Messages API 응답을 만들어 돌려준다.
// SDK 클라이언트에 fetch 만 바꿔 끼우므로 Tool Runner · 재시도 · 오류 처리는 실제 모드와 같은 길을 지난다.
import Anthropic from '@anthropic-ai/sdk';

export interface MockToolCall { name: string; input: Record<string, unknown> }

/** 대본 한 줄 — 모델 응답 하나, 또는 HTTP 오류 하나 */
export type MockStep =
  | {
      text?: string;
      tools?: MockToolCall[];
      /** 기본: 도구가 있으면 tool_use, 없으면 end_turn */
      stop?: 'end_turn' | 'tool_use' | 'refusal' | 'max_tokens' | 'pause_turn';
      /** 거절일 때 stop_details.category */
      category?: string;
      usage?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
    }
  | { error: number };

export interface MockModel {
  client: Anthropic;
  /** 받은 요청 본문(JSON) — 시험이 모양을 본다. 키는 담지 않는다 */
  requests: Record<string, unknown>[];
}

const KEY_FOR_MOCK = 'sk-ant-mock-0000000000000000';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'retry-after-ms': '1', 'request-id': 'req_mock' } });

/** 대본대로 답하는 SDK 클라이언트. 대본이 끝나면 「끝」 답을 돌려준다 */
export function mockModel(script: MockStep[], { maxRetries = 2 }: { maxRetries?: number } = {}): MockModel {
  const requests: Record<string, unknown>[] = [];
  let at = 0, ids = 0;
  const fetchImpl: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    requests.push(body);
    const step = script[at++] ?? { text: '흉내 대본이 끝났습니다.' };
    if ('error' in step) return json(step.error, { type: 'error', error: { type: step.error === 429 ? 'rate_limit_error' : 'api_error', message: '흉내 오류' } });
    const content: unknown[] = [];
    if (step.text) content.push({ type: 'text', text: step.text, citations: null });
    for (const call of step.tools ?? []) content.push({ type: 'tool_use', id: `toolu_mock_${++ids}`, name: call.name, input: call.input });
    const stop = step.stop ?? (step.tools?.length ? 'tool_use' : 'end_turn');
    const u = step.usage ?? {};
    return json(200, {
      id: `msg_mock_${at}`,
      type: 'message',
      role: 'assistant',
      model: String(body.model ?? 'mock'),
      content,
      stop_reason: stop,
      stop_sequence: null,
      stop_details: stop === 'refusal' ? { type: 'refusal', category: step.category ?? null, explanation: null } : null,
      container: null,
      context_management: null,
      usage: {
        input_tokens: u.input ?? 1000,
        output_tokens: u.output ?? 200,
        cache_read_input_tokens: u.cacheRead ?? 0,
        cache_creation_input_tokens: u.cacheWrite ?? 0,
        cache_creation: null,
        server_tool_use: null,
        service_tier: 'standard',
      },
    });
  };
  return { client: new Anthropic({ apiKey: KEY_FOR_MOCK, fetch: fetchImpl, maxRetries }), requests };
}

/**
 * 예시 대본 — 요청 문장에 맞춰 고른다. 계획을 보이고(show_plan) 관리자 확인을 기다리며 끝난다.
 * 만들기 도구(인텐트 · 흐름 · 지식 …)가 들어오면(AIB-C) 확인 뒤 차례를 이어 붙인다.
 */
export const MOCK_SCRIPTS: Record<string, { match: RegExp; steps: MockStep[] }> = {
  refund: {
    match: /환불|반품/,
    steps: [
      {
        text: '환불 문의를 받는 봇의 계획을 세웠습니다.',
        tools: [{ name: 'show_plan', input: { summary: '환불 문의 봇', items: [
          { kind: 'intent', name: '환불 요청' }, { kind: 'intent', name: '환불 진행 상황' },
          { kind: 'entity', name: '주문번호' }, { kind: 'scenario', name: '환불 접수' }, { kind: 'eval', name: '평가 문장 12개' },
        ] } }],
      },
      { text: '계획을 보였습니다. [이대로 만들기]를 누르면 만들기 시작합니다.' },
    ],
  },
  booking: {
    match: /예약/,
    steps: [
      {
        text: '예약 변경 봇의 계획을 세웠습니다.',
        tools: [{ name: 'show_plan', input: { summary: '예약 변경 봇', items: [
          { kind: 'intent', name: '예약 변경' }, { kind: 'intent', name: '예약 취소' },
          { kind: 'entity', name: '예약일' }, { kind: 'scenario', name: '예약 변경 접수' }, { kind: 'eval', name: '평가 문장 10개' },
        ] } }],
      },
      { text: '계획을 보였습니다. [이대로 만들기]를 누르면 만들기 시작합니다.' },
    ],
  },
};

/** 문장에 맞는 예시 대본(맞는 것이 없으면 계획 없이 되묻는 한 줄) */
export function mockScriptFor(prompt: string): MockStep[] {
  const hit = Object.values(MOCK_SCRIPTS).find((s) => s.match.test(prompt));
  return hit ? hit.steps : [{ text: '흉내 모드에는 환불 · 예약 변경 예시 대본만 있습니다. 둘 중 하나로 말씀해 주세요.' }];
}
