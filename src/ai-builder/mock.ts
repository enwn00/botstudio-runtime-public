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
/** ms 만큼 기다린다 — 그 사이 signal 이 멈추면 AbortError 로 그친다 */
function waitOrAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new DOMException('멈춤', 'AbortError')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
  });
}

/**
 * stepMs — 답마다 기다리는 시간. 화면에서 흉내 실행이 한순간에 끝나 [멈추기]가 닿지 못하지 않게, 실제 모델처럼 차례 사이에 틈을 둔다.
 * 기다리는 중에 멈추기 신호가 오면 바로 그친다(SDK 가 멈춤으로 본다)
 */
export function mockModel(script: MockStep[], { maxRetries = 2, stepMs = 0 }: { maxRetries?: number; stepMs?: number } = {}): MockModel {
  const requests: Record<string, unknown>[] = [];
  let at = 0, ids = 0;
  const fetchImpl: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    if (stepMs > 0) await waitOrAbort(stepMs, init?.signal ?? undefined);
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

interface ScriptPlan {
  summary: string;
  entity: { id: string; name: string; pattern: string };
  intents: { name: string; desc: string; examples: string[] }[];
  flow: { id: string; name: string; intent: string; text: string };
  doc: { title: string; body: string };
  evals: [string, string][];
  chat: string[];
}

/** 처음부터 끝까지 — 계획 → 읽기 → 엔터티 → 인텐트 → 시나리오 → 지식 → 평가 → 평가 실행 → 테스트 대화 → 끝 보고 */
function fullScript(p: ScriptPlan): MockStep[] {
  const graph = {
    nodes: [
      { id: 'n1', type: 'start', title: '시작', cfg: { intent: p.flow.intent }, x: 0, y: 0 },
      { id: 'n2', type: 'message', title: '안내', cfg: { text: p.flow.text }, x: 260, y: 0 },
    ],
    edges: [{ id: 'e1', from: 'n1', port: '다음', to: 'n2' }],
  };
  return [
    { text: `${p.summary}의 계획을 세웠습니다.`, tools: [{ name: 'show_plan', input: { summary: p.summary, items: [
      ...p.intents.map((i) => ({ kind: 'intent', name: i.name })), { kind: 'entity', name: p.entity.name },
      { kind: 'scenario', name: p.flow.name }, { kind: 'doc', name: p.doc.title }, { kind: 'eval', name: `평가 문장 ${p.evals.length}개` },
    ] } }] },
    { text: '지금 봇을 읽습니다.', tools: [{ name: 'read_bot', input: {} }] },
    { text: '엔터티를 더합니다.', tools: [{ name: 'save_entities', input: { entities: [{ id: p.entity.id, name: p.entity.name, type: 'regex', values: [], pattern: p.entity.pattern }] } }] },
    { text: '인텐트와 예시를 넣습니다.', tools: [{ name: 'save_intents', input: { intents: p.intents.map((i) => ({ ...i, answer: '' })) } }] },
    { text: '시나리오 초안을 만듭니다.', tools: [{ name: 'save_flow', input: { flow_id: p.flow.id, name: p.flow.name, update: false, base_rev: '', graph_json: JSON.stringify(graph) } }] },
    { text: '지식 문서 초안을 넣습니다.', tools: [{ name: 'save_knowledge', input: { doc_id: '', title: p.doc.title, body: p.doc.body, source_url: '' } }] },
    { text: '평가 문장을 넣고 돌려 봅니다.', tools: [{ name: 'save_evals', input: { evals: p.evals.map(([q, expect]) => ({ q, expect })) } }] },
    { tools: [{ name: 'run_evals', input: {} }] },
    { text: '고객처럼 대화해 봅니다.', tools: [{ name: 'test_chat', input: { inputs: p.chat } }] },
    { text: '저장해 둔 회귀 시험을 돌리고, 시나리오에서 바뀐 것을 봅니다.', tools: [{ name: 'run_regression', input: { test_ids: [] } }, { name: 'diff_versions', input: { flow_id: p.flow.id, from: 'live', to: 'draft' } }] },
    // 저장한 것은 끝 보고가 실제 저장 결과로 적는다 — 대본은 계획을 되풀이하지 않는다
    { text: '만들기를 마쳤습니다. 학습과 공개는 관리자가 기존 화면에서 합니다.' },
  ];
}

/**
 * 예시 대본 — 요청 문장에 맞춰 고른다. 실제 API 를 부르지 않고, 만들기 도구는 실제로 설계 서비스를 부른다(초안만).
 * 관리자 확인(AIB-12)이 들어오면 계획 뒤에서 멈추고 확인을 기다린다.
 */
export const MOCK_SCRIPTS: Record<string, { match: RegExp; steps: MockStep[] }> = {
  refund: {
    match: /환불|반품/,
    steps: fullScript({
      summary: '환불 문의 봇',
      entity: { id: 'order_no', name: '주문번호', pattern: '[0-9]{8,12}' },
      intents: [
        { name: '환불 요청', desc: '환불하고 싶다는 말', examples: ['환불하고 싶어요', '환불해 주세요', '돈 돌려받고 싶어요', '주문 취소하고 환불 받을래요', '환불 신청은 어떻게 해요'] },
        { name: '환불 진행 상황', desc: '환불이 어디까지 됐는지 묻는 말', examples: ['환불 언제 들어와요', '환불 처리됐나요', '환불 진행 상황 알려 주세요', '환불금이 아직 안 들어왔어요', '환불 얼마나 걸려요'] },
      ],
      flow: { id: 'ai_refund_request', name: '환불 접수', intent: '환불 요청', text: '주문번호를 알려 주시면 환불을 접수해 드릴게요. 마이페이지의 주문 내역에서도 신청할 수 있어요.' },
      doc: { title: '환불 규정', body: '# 환불 규정\n\n상품을 받은 날부터 7일 안에 환불을 신청할 수 있습니다.\n\n환불금은 접수 뒤 3~5영업일 안에 결제한 수단으로 돌아갑니다.' },
      evals: [['환불하고 싶은데요', '환불 요청'], ['환불 처리 언제 돼요', '환불 진행 상황'], ['오늘 날씨 어때요', '근거 없음']],
      chat: ['환불하고 싶어요'],
    }),
  },
  booking: {
    match: /예약/,
    steps: fullScript({
      summary: '예약 변경 봇',
      entity: { id: 'booking_no', name: '예약번호', pattern: 'R[0-9]{6}' },
      intents: [
        { name: '예약 날짜 변경', desc: '예약한 날짜를 바꾸고 싶다는 말', examples: ['예약 날짜 바꾸고 싶어요', '다른 날로 옮길 수 있나요', '예약일 변경해 주세요', '날짜를 미루고 싶어요', '예약을 다음 주로 바꿔 주세요'] },
        { name: '예약 취소 문의', desc: '예약을 취소하고 싶다는 말', examples: ['예약 취소할게요', '예약 취소하고 싶어요', '예약을 없던 일로 해 주세요', '취소 수수료 있나요', '예약 취소 어떻게 해요'] },
      ],
      flow: { id: 'ai_booking_change', name: '예약 날짜 변경 접수', intent: '예약 날짜 변경', text: '예약번호와 바꾸고 싶은 날짜를 알려 주시면 변경을 도와 드릴게요.' },
      doc: { title: '예약 변경 · 취소 안내', body: '# 예약 변경 · 취소\n\n이용일 하루 전까지 무료로 바꾸거나 취소할 수 있습니다.\n\n당일 취소는 이용 요금의 50%가 수수료로 나갑니다.' },
      evals: [['예약 날짜 옮기고 싶어요', '예약 날짜 변경'], ['예약 취소하려고요', '예약 취소 문의'], ['오늘 날씨 어때요', '근거 없음']],
      chat: ['예약 날짜 바꾸고 싶어요'],
    }),
  },
};

/**
 * 문장에 맞는 예시 대본(맞는 것이 없으면 되묻는 한 줄).
 * 요청에 웹 페이지 · PDF 주소가 있으면 지식 문서 다음에 그 주소의 본문을 문서로 넣는 걸음을 더한다(관리자가 준 주소만 — 대본이 주소를 지어내지 않는다)
 */
export function mockScriptFor(prompt: string): MockStep[] {
  const hit = Object.values(MOCK_SCRIPTS).find((s) => s.match.test(prompt));
  if (!hit) return [{ text: '흉내 모드에는 환불 · 예약 변경 예시 대본만 있습니다. 둘 중 하나로 말씀해 주세요.' }];
  const url = /https?:\/\/[^\s<>"'」』)]+/i.exec(prompt)?.[0];
  if (!url) return hit.steps;
  const at = hit.steps.findIndex((st) => 'tools' in st && st.tools?.some((t) => t.name === 'save_knowledge')) + 1;
  return [...hit.steps.slice(0, at), { text: '요청에 있는 주소의 본문을 문서로 넣습니다.', tools: [{ name: 'save_knowledge', input: { doc_id: '', title: '', body: '', source_url: url } }] }, ...hit.steps.slice(at)];
}
