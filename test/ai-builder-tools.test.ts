// AI 봇 만들기 도구 묶음 — 흉내 대본으로 처음부터 초안을 만든다. 설계 서비스는 가짜(요청을 적어 둠)로 바꿔 끼운다.
// 실제 설계 서비스와 이어 보는 시험은 시험 스택에서 따로 한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { AgentApi } from '../src/ai-builder/agent-api.ts';
import { BUILDER_TOOL_NAMES, NOT_CONFIRMED, WRITE_TOOL_NAMES, builderTools } from '../src/ai-builder/builder-tools.ts';
import { runAgent } from '../src/ai-builder/loop.ts';
import { MOCK_SCRIPTS, mockModel, type MockStep } from '../src/ai-builder/mock.ts';
import { AiRuns, buildReport } from '../src/ai-builder/runs.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { SECRET, testKnowledge } from './helpers.ts';

const TOKEN = 'aib_' + 'a'.repeat(48);
const LINK = { url: 'http://api.test/api/v1/ai-agent', token: TOKEN };
/** 이어 가기마다 api 가 새로 넘기는 토큰 */
const TOKEN2 = 'aib_' + 'b'.repeat(48);
const LINK2 = { url: LINK.url, token: TOKEN2 };

/** 계획까지 돌리고 확인해 만들기를 끝까지 — 실행 id 를 돌려준다 */
async function build(runs: AiRuns, prompt: string) {
  const { id, done } = await runs.start({ botId: 'bot_1', prompt, mode: 'mock', agent: LINK });
  await done;
  await (await runs.continue(id, { kind: 'confirm', agent: LINK2 })).done;
  return id;
}

const DRAFT = {
  nodes: [{ id: 'n1', type: 'start', title: '시작', cfg: { intent: '환불 요청' } }, { id: 'n2', type: 'message', title: '안내', cfg: { text: '7일 안에 신청하세요' } }],
  edges: [{ id: 'e1', from: 'n1', port: '다음', to: 'n2' }],
};

interface Seen { method: string; path: string; body: unknown; token: string | null }

/** 가짜 설계 서비스 — 경로마다 정해 둔 답. answers 로 바꿔 끼운다 */
function fakeApi(answers: Record<string, (body: unknown) => { status: number; body?: unknown }> = {}) {
  const seen: Seen[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    const u = new URL(String(url));
    const path = u.pathname.replace('/api/v1/ai-agent/bots/bot_1', '');
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const headers = new Headers(init?.headers);
    seen.push({ method, path, body, token: headers.get('x-ai-agent-token') });
    const key = `${method} ${path.replace(/\/preview\/sessions\/[^/]+/, '/preview/sessions/:id')}`;
    const answer = answers[key]?.(body) ?? defaults[key]?.(body) ?? { status: 404, body: { message: '없는 경로' } };
    if (answer.status === 204) return new Response(null, { status: 204 });
    return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status, headers: { 'content-type': 'application/json' } });
  };
  const defaults: Record<string, (body: unknown) => { status: number; body?: unknown }> = {
    'GET ': () => ({ status: 200, body: { data: { name: '시험 봇', intents: [], entities: [], flows: [], knowledge: [], evals: [] } } }),
    'POST /entities': () => ({ status: 200, body: { data: { added: ['order_no'] } } }),
    'POST /intents': () => ({ status: 200, body: { data: { added: ['환불 요청', '환불 진행 상황'], extended: [] } } }),
    'POST /flows': () => ({ status: 201, body: { data: { id: 'ai_refund_request', rev: 'r1' } } }),
    'POST /knowledge': () => ({ status: 201, body: { data: { id: 'doc_1' } } }),
    'POST /evals': () => ({ status: 200, body: { data: { added: 3, total: 3 } } }),
    'GET /knowledge/k1': () => ({ status: 200, body: { data: { id: 'k1', title: '배송 안내', body: '이틀 안에 보냅니다.' } } }),
    'POST /evals/run': () => ({ status: 200, body: { data: { total: 3, correct: 3, rate: 100, wrong: [] } } }),
    'POST /preview/sessions': () => ({ status: 201, body: { data: { sessionId: 's1', messages: [{ type: 'bot', text: '안녕하세요', replies: ['환불', '배송'] }] } } }),
    'POST /preview/sessions/:id/input': (b) => ({ status: 200, body: { data: { messages: [{ type: 'bot', text: '안녕하세요' }, { type: 'user', text: JSON.stringify((b as { input: unknown }).input) }, { type: 'bot', text: '주문번호를 알려 주세요' }] } } }),
    'DELETE /preview/sessions/:id': () => ({ status: 204 }),
    'GET /regressions': () => ({ status: 200, body: { data: [] } }),
    'GET /flows/ai_refund_request': () => ({ status: 200, body: { data: { id: 'ai_refund_request', graph: DRAFT, live: null } } }),
    'GET /flows/ai_booking_change': () => ({ status: 200, body: { data: { id: 'ai_booking_change', graph: DRAFT, live: null } } }),
    'POST /knowledge/url': (b) => ({ status: 201, body: { data: { id: 'doc_url', title: '환불 안내서', source: { url: (b as { url: string }).url } }, meta: { truncated: false } } }),
  };
  return { seen, fetchImpl };
}

test('흉내 대본(환불)으로 처음부터 초안을 만든다 — 읽기 · 엔터티 · 인텐트 · 시나리오 · 지식 · 평가 · 평가 실행 · 테스트 대화', async () => {
  const api = fakeApi();
  const store = new MemoryStore();
  const runs = new AiRuns(store, { agentFetch: api.fetchImpl });
  const { id, done } = await runs.start({ botId: 'bot_1', prompt: '환불 문의 받는 봇 만들어 줘', mode: 'mock', agent: LINK });
  await done;
  // 계획까지 — 설계 서비스는 아직 부르지 않았다
  assert.equal(api.seen.length, 0);
  assert.equal((await store.aiRun(id))!.status, 'waiting');
  await (await runs.continue(id, { kind: 'confirm', agent: LINK2 })).done;
  const run = (await store.aiRun(id))!;
  const state = run.state as { stop: unknown; waitingFor: string; plan: { summary: string }; calls: number; messages: unknown[]; report: Record<string, unknown>; events: { type: string; ok?: boolean; line?: string }[] };
  assert.deepEqual([run.status, state.waitingFor, (state.stop as { reason: string } | null)?.reason], ['ended', null, 'done']);
  assert.equal(state.plan.summary, '환불 문의 봇');
  assert.equal(state.calls, MOCK_SCRIPTS.refund.steps.length);
  assert.deepEqual(api.seen.map((s) => `${s.method} ${s.path}`), [
    'GET ', 'POST /entities', 'POST /intents', 'POST /flows', 'POST /knowledge', 'POST /evals', 'POST /evals/run',
    'POST /preview/sessions', 'POST /preview/sessions/s1/input', 'DELETE /preview/sessions/s1',
    'GET /regressions', 'GET /flows/ai_refund_request',
    'GET ', // 끝 보고의 공개 여부
  ]);
  // 이어 간 차례는 새로 넘긴 토큰을 쓰고, 실행 기록에는 토큰이 없다
  assert.ok(api.seen.every((s) => s.token === TOKEN2));
  assert.ok(!JSON.stringify(run).includes(TOKEN) && !JSON.stringify(run).includes(TOKEN2));
  // 진행 줄 — 도구마다 한 줄
  assert.deepEqual(state.events.filter((e) => e.type === 'tool').map((e) => e.line), [
    '지금 봇을 읽었습니다', '엔터티 1개 저장', '인텐트 2개 저장', '시나리오 「환불 접수」 초안 저장', '지식 문서 「환불 규정」 초안 저장',
    '평가 문장 3개 더함', '평가 3문장 중 3 맞음', '테스트 대화 1마디',
    '저장한 회귀 시험이 없습니다', '시나리오 ai_refund_request 판 비교(운영 판(아직 공개 안 함) → 초안): 노드 더함 2 · 뺌 0 · 바뀜 0',
  ]);
  // 끝 보고 — 판 비교 링크 · 평가 정답률 · 쓴 토큰, 공개 단추는 없다
  assert.deepEqual(state.report.flows, [{ key: 'ai_refund_request', name: '환불 접수', live: false, liveVersion: null, link: '/b/bot_1/flows/ai_refund_request?versions=1' }]);
  assert.deepEqual(state.report.docs, [{ key: 'doc_1', title: '환불 규정', live: false, link: '/b/bot_1/knowledge' }]);
  assert.deepEqual(state.report.intents, { added: ['환불 요청', '환불 진행 상황'], extended: [] });
  assert.deepEqual(state.report.entities, ['order_no']);
  assert.deepEqual(state.report.evals, { total: 3, correct: 3, rate: 100, wrong: [] });
  assert.deepEqual(state.report.unresolved, []);
  assert.deepEqual(state.report.notSaved, []);
  // 첫 줄은 계획이 아니라 실제로 저장된 것
  assert.equal(String(state.report.summary).split('\n')[0], '초안을 만들었습니다: 인텐트 「환불 요청」 · 「환불 진행 상황」, 엔터티 「order_no」, 시나리오 「환불 접수」, 지식 문서 「환불 규정」, 평가 문장 3개.');
  assert.equal((state.report.usage as { input: number }).input, 1000 * MOCK_SCRIPTS.refund.steps.length);
  // 시나리오는 새로 만들기(초안)로, 그래프는 JSON 글을 풀어 보낸다
  const flow = api.seen.find((s) => s.path === '/flows')!.body as { id: string; kind: string; graph: { nodes: unknown[] } };
  assert.equal(flow.id, 'ai_refund_request');
  assert.equal(flow.kind, 'scenario');
  assert.equal(flow.graph.nodes.length, 2);
  // 엔터티 · 인텐트에는 관리 화면과 같은 칸(desc · slots)을 채워 보낸다
  assert.equal((api.seen.find((s) => s.path === '/entities')!.body as { entities: { desc: string }[] }).entities[0].desc, '');
  assert.deepEqual((api.seen.find((s) => s.path === '/intents')!.body as { intents: { slots: unknown[] }[] }).intents[0].slots, []);
  // 마지막 답에 끝 보고
  assert.match(JSON.stringify(state.messages.at(-1)), /만들기를 마쳤습니다/);
});

test('끝 보고 — 저장이 거절된 시나리오는 목록 · 첫 줄에서 빠지고 「저장 못 함」으로 따로 적는다', async () => {
  const api = fakeApi({ 'POST /flows': () => ({ status: 422, body: { message: '이미 있는 시나리오 키입니다.', errors: { id: ['이미 있는 시나리오 키입니다.'] } } }) });
  const store = new MemoryStore();
  const id = await build(new AiRuns(store, { agentFetch: api.fetchImpl }), '환불 문의 받는 봇 만들어 줘');
  const report = ((await store.aiRun(id))!.state as { report: { flows: unknown[]; notSaved: string[]; summary: string } }).report;
  assert.deepEqual(report.flows, []);
  assert.deepEqual(report.notSaved, ['시나리오 「환불 접수」']);
  const [first, second] = report.summary.split('\n');
  assert.ok(first.startsWith('초안을 만들었습니다: ') && !first.includes('시나리오'), first);
  assert.equal(second, '저장 못 함: 시나리오 「환불 접수」.');
});

test('끝 보고 — 이미 공개한 시나리오를 이번 실행이 고쳤으면 운영 판 번호(liveVersion)를 함께 싣는다', async () => {
  // 흉내 대본은 새 시나리오만 만들어(같은 키가 있으면 거절) 이 경우를 화면에서 만들 수 없다 — 서버 시험으로 확인한다
  const api = fakeApi({ 'GET ': () => ({ status: 200, body: { data: { name: '시험 봇', intents: [], entities: [], flows: [{ id: 'ai_refund_request', published: true, liveVersion: 3 }], knowledge: [], evals: [] } } }) });
  const store = new MemoryStore();
  const id = await build(new AiRuns(store, { agentFetch: api.fetchImpl }), '환불 문의 받는 봇 만들어 줘');
  const report = ((await store.aiRun(id))!.state as { report: { flows: unknown[] } }).report;
  assert.deepEqual(report.flows, [{ key: 'ai_refund_request', name: '환불 접수', live: true, liveVersion: 3, link: '/b/bot_1/flows/ai_refund_request?versions=1' }]);
});

test('끝 보고 — 멈춘 실행은 첫 줄을 「멈추기 전까지 저장한」으로 적는다', () => {
  const made = { flows: { f1: '환불 접수' }, docs: {}, intentsAdded: [], intentsExtended: [], entities: [], evals: null, failures: {}, rejected: {}, evalsAdded: 0 };
  const state = (reason: string) => ({ made, stop: { reason, message: '' }, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }) as unknown as Parameters<typeof buildReport>[1];
  const live = { flows: new Map(), docs: new Map() };
  assert.equal(buildReport('bot_1', state('cancelled'), null, live).summary, '멈추기 전까지 저장한 초안: 시나리오 「환불 접수」.');
  assert.equal(buildReport('bot_1', state('done'), null, live).summary, '초안을 만들었습니다: 시나리오 「환불 접수」.');
  assert.equal(buildReport('bot_1', { ...state('cancelled'), made: { ...made, flows: {} } }, null, live).summary, '멈추기 전까지 저장한 것이 없습니다.');
  // 멈춘 실행의 마지막 모델 글은 진행 줄이라 본문에 넣지 않는다(AIB K). 마친 실행은 지금처럼 붙인다
  const last = { content: [{ type: 'text', text: '인텐트와 예시를 넣습니다.' }] } as unknown as Parameters<typeof buildReport>[2];
  assert.equal(buildReport('bot_1', state('cancelled'), last, live).summary, '멈추기 전까지 저장한 초안: 시나리오 「환불 접수」.');
  assert.equal(buildReport('bot_1', state('done'), last, live).summary, '초안을 만들었습니다: 시나리오 「환불 접수」.\n인텐트와 예시를 넣습니다.');
});

test('도구에는 공개 · 학습 · 삭제 · 설정이 없고, 어떤 도구도 그런 경로를 부르지 않는다', async () => {
  const tools = builderTools(new AgentApi(LINK, 'bot_1'));
  assert.deepEqual(tools.map((t) => t.name), BUILDER_TOOL_NAMES);
  assert.ok(!tools.some((t) => /publish|train|delete|remove|release|setting|deploy/i.test(t.name)));
  for (const steps of Object.values(MOCK_SCRIPTS).map((s) => s.steps)) {
    const api = fakeApi();
    const runs = new AiRuns(new MemoryStore(), { agentFetch: api.fetchImpl });
    await build(runs, steps === MOCK_SCRIPTS.refund.steps ? '환불' : '예약');
    assert.ok(api.seen.length >= 10);
    assert.ok(api.seen.every((s) => !/publish|train|release|settings|logo/.test(s.path)));
    // 지우기는 테스트 대화를 닫을 때뿐
    assert.ok(api.seen.filter((s) => s.method === 'DELETE').every((s) => s.path.startsWith('/preview/sessions/')));
  }
});

/** 도구 하나를 흉내 모델로 한 번 부르고, 두 번째 요청에 실린 도구 결과를 돌려준다 */
async function callOnce(name: string, input: Record<string, unknown>, api = fakeApi()) {
  const model = mockModel([{ tools: [{ name, input }] }, { text: '끝' }], { maxRetries: 0 });
  const r = await runAgent({ client: model.client, system: '시험', messages: [{ role: 'user', content: '시험' }], tools: builderTools(new AgentApi(LINK, 'bot_1', { fetchImpl: api.fetchImpl })) });
  const second = model.requests[1].messages as { content: unknown }[];
  const result = (second.at(-1)!.content as { type: string; content: unknown; is_error?: boolean }[]).find((b) => b.type === 'tool_result')!;
  return { r, result, seen: api.seen };
}

test('서버 검사에 막히면 그 문장이 도구 결과(is_error)로 가고 반복은 이어 간다', async () => {
  const api = fakeApi({ 'POST /entities': () => ({ status: 422, body: { message: '이미 있는 엔터티 「주문번호」(order_no)는 관리자가 고칩니다.', errors: { entities: ['이미 있는 엔터티 「주문번호」(order_no)는 관리자가 고칩니다.', '둘째 문장'] } } }) });
  const { r, result } = await callOnce('save_entities', { entities: [{ id: 'order_no', name: '주문번호', type: 'regex', values: [], pattern: '[0-9]+' }] }, api);
  assert.equal(r.stop.reason, 'done');
  assert.equal(result.is_error, true);
  assert.match(JSON.stringify(result.content), /관리자가 고칩니다/);
  assert.match(JSON.stringify(result.content), /둘째 문장/);
});

test('토큰으로 막힌 호출(403)도 오류 결과로 돌려준다', async () => {
  const api = fakeApi({ 'PUT /flows/theirs': () => ({ status: 403, body: { message: '이 실행이 만든 시나리오만 고칠 수 있습니다.' } }) });
  const graph = JSON.stringify({ nodes: [{ id: 'n1', type: 'start', cfg: { intent: 'x' } }], edges: [] });
  const { result, seen } = await callOnce('save_flow', { flow_id: 'theirs', name: '남의 것', update: true, base_rev: '', graph_json: graph }, api);
  assert.equal(result.is_error, true);
  assert.match(JSON.stringify(result.content), /이 실행이 만든 시나리오만/);
  assert.deepEqual(seen.map((s) => `${s.method} ${s.path}`), ['PUT /flows/theirs']);
  assert.deepEqual(seen[0].body, { name: '남의 것', graph: JSON.parse(graph) }); // base_rev 가 비면 보내지 않는다
});

test('입력 검사 — 맞지 않으면 설계 서비스를 부르지 않고 오류 결과', async () => {
  const cases: [string, Record<string, unknown>][] = [
    ['save_flow', { flow_id: 'ok', name: '이름', update: false, base_rev: '', graph_json: '{않음' }],
    ['save_flow', { flow_id: 'bad id', name: '이름', update: false, base_rev: '', graph_json: '{"nodes":[],"edges":[]}' }],
    ['save_flow', { flow_id: 'ok', name: '이름', update: false, base_rev: '', graph_json: '{"nodes":{}}' }],
    ['save_entities', { entities: [{ id: 'x', name: '이름', type: 'date', values: [], pattern: '' }] }],
    ['save_intents', { intents: [] }],
    ['test_chat', { inputs: Array.from({ length: 11 }, () => '안녕') }],
    ['classify', { texts: [''] }],
    ['save_evals', { evals: [{ q: '문장', expect: '' }] }],
  ];
  for (const [name, input] of cases) {
    const { result, seen } = await callOnce(name, input);
    assert.equal(result.is_error, true, `${name} ${JSON.stringify(input)}`);
    assert.equal(seen.length, 0, name);
  }
});

test('테스트 대화 — 보기와 같은 말은 보기 고르기로 보내고, 대화를 줄로 돌려준 뒤 닫는다', async () => {
  const { result, seen } = await callOnce('test_chat', { inputs: ['환불'] });
  assert.equal(result.is_error, undefined);
  assert.deepEqual(seen[1].body, { input: { type: 'choice', label: '환불' } });
  assert.match(String(result.content), /봇: 주문번호를 알려 주세요/);
  assert.equal(seen.at(-1)!.method, 'DELETE');
});

test('설계 서비스에 닿지 않으면 오류 결과', async () => {
  const down: typeof fetch = async () => { throw new TypeError('fetch failed'); };
  const model = mockModel([{ tools: [{ name: 'read_bot', input: {} }] }, { text: '끝' }], { maxRetries: 0 });
  await runAgent({ client: model.client, system: '시험', messages: [{ role: 'user', content: '시험' }], tools: builderTools(new AgentApi(LINK, 'bot_1', { fetchImpl: down })) });
  assert.match(JSON.stringify(model.requests[1]), /설계 서비스에 닿지 않았습니다/);
});

test('내부 API — agent 칸 검사, 토큰은 응답 · 로그에 남지 않는다', async () => {
  const lines: string[] = [];
  const store = new MemoryStore();
  const api = fakeApi();
  const aiRuns = new AiRuns(store, { agentFetch: api.fetchImpl });
  const app = buildApp({ store, aiRuns, internalSecret: SECRET, knowledge: testKnowledge(store), logger: { level: 'trace', stream: { write: (l: string) => { lines.push(l); } } } });
  const post = (agent: unknown) => app.inject({ method: 'POST', url: '/internal/ai-builder/runs', headers: { 'x-internal-secret': SECRET }, payload: { botId: 'bot_1', prompt: '환불 봇', mode: 'mock', agent } });

  assert.equal((await post({ url: 'http://api.test', token: 'short' })).statusCode, 422);
  assert.equal((await post({ url: 'ftp://api.test', token: TOKEN })).statusCode, 422);
  assert.equal((await post('x')).statusCode, 422);
  const ok = await post(LINK);
  assert.equal(ok.statusCode, 202);
  for (let i = 0; i < 200 && (await store.aiRun(ok.json().id))?.status === 'running'; i++) await new Promise((r) => setTimeout(r, 5));
  const got = await app.inject({ method: 'GET', url: `/internal/ai-builder/runs/${ok.json().id}`, headers: { 'x-internal-secret': SECRET } });
  assert.equal(got.json().waitingFor, 'confirm');
  assert.ok(!got.body.includes(TOKEN));
  assert.ok(lines.length > 0 && !lines.join('\n').includes(TOKEN));
});

test('흉내 대본 둘 다 끝 보고까지 도구 호출이 이어진다', () => {
  for (const { steps } of Object.values(MOCK_SCRIPTS)) {
    const names = steps.flatMap((s: MockStep) => ('tools' in s ? s.tools ?? [] : []).map((t) => t.name));
    assert.deepEqual(names, ['show_plan', 'read_bot', 'save_entities', 'save_intents', 'save_flow', 'save_knowledge', 'save_evals', 'run_evals', 'test_chat', 'run_regression', 'diff_versions']);
  }
});

test('확인 전에는 쓰기 도구가 거절된다(AIB-12) — 계획보다 먼저 · 계획과 같은 차례의 쓰기 모두, 설계 서비스는 부르지 않는다', async () => {
  const api = fakeApi();
  const store = new MemoryStore();
  const entities = { entities: [{ id: 'order_no', name: '주문번호', type: 'regex', values: [], pattern: '[0-9]+' }] };
  const intents = { intents: [{ name: '환불 요청', desc: '', examples: ['환불'], answer: '' }] };
  const script: MockStep[] = [
    { tools: [{ name: 'save_entities', input: entities }] },
    { tools: [{ name: 'show_plan', input: { summary: '환불 봇', items: [{ kind: 'entity', name: '주문번호' }] } }, { name: 'save_intents', input: intents }] },
    { tools: [{ name: 'save_entities', input: entities }] },
    { text: '끝' },
  ];
  const runs = new AiRuns(store, { agentFetch: api.fetchImpl, mockScript: () => script });
  const { id, done } = await runs.start({ botId: 'bot_1', prompt: '환불 봇', mode: 'mock', agent: LINK });
  await done;
  const waiting = (await store.aiRun(id))!;
  const ws = waiting.state as { waitingFor: string; events: { type: string; ok?: boolean; line?: string }[]; messages: { content: unknown }[] };
  assert.deepEqual([waiting.status, ws.waitingFor], ['waiting', 'confirm']);
  assert.equal(api.seen.length, 0, '확인 전에는 설계 서비스를 부르지 않는다');
  const refused = ws.events.filter((e) => e.type === 'tool' && e.ok === false);
  assert.equal(refused.length, 2);
  assert.ok(refused.every((e) => e.line!.includes('계획을 확인하기 전에는')));
  // 모델은 거절을 도구 결과(is_error)로 받았다
  assert.ok(JSON.stringify(ws.messages).includes(NOT_CONFIRMED));

  // 확인하면 같은 쓰기가 된다
  await (await runs.continue(id, { kind: 'confirm', agent: LINK2 })).done;
  assert.deepEqual(api.seen.map((s) => `${s.method} ${s.path}`), ['POST /entities', 'GET ']);
  const report = ((await store.aiRun(id))!.state as { report: { entities: string[]; unresolved: string[] } }).report;
  assert.deepEqual(report.entities, ['order_no']);
  // 확인 전 거절된 save_intents 는 끝내 되지 않아 고치지 못한 것으로 남는다
  assert.equal(report.unresolved.length, 1);
  assert.match(report.unresolved[0], /인텐트 저장 거절/);
  assert.deepEqual((report as unknown as { notSaved: string[] }).notSaved, ['인텐트 「환불 요청」']);
});

test('쓰기 도구 목록과 막는 문구 — 확인 상태를 주지 않으면 늘 쓸 수 있다(도구만 시험할 때)', async () => {
  assert.deepEqual(WRITE_TOOL_NAMES, ['save_entities', 'save_intents', 'save_flow', 'save_knowledge', 'save_evals']);
  const tools = builderTools(new AgentApi(LINK, 'bot_1'), { canWrite: () => false });
  const save = tools.find((t) => t.name === 'save_evals')!;
  await assert.rejects(() => Promise.resolve(save.run({ evals: [['a', 'b']] } as never)), (e: Error) => e.message === NOT_CONFIRMED);
});

test('자료 문서 읽기(read_doc) — 확인 전에도 되는 읽기', async () => {
  const { result, seen } = await callOnce('read_doc', { doc_id: 'k1' });
  assert.equal(result.is_error, undefined);
  assert.match(String(result.content), /이틀 안에 보냅니다/);
  assert.deepEqual(seen.map((s) => `${s.method} ${s.path}`), ['GET /knowledge/k1']);
  assert.equal((await callOnce('read_doc', { doc_id: '../x' })).seen.length, 0);
});

/* ── AIB-F — 회귀 시험 · 판 비교 · 주소에서 문서 넣기 ── */

/** 미리보기 대화 — 관리자 화면처럼 index · turn.path 를 싣는다. 입력이 「환불」이면 n2 로 간다 */
const regPreview = {
  'POST /preview/sessions': () => ({ status: 201, body: { data: { sessionId: 'p1', messages: [{ index: 0, type: 'bot', text: '안녕하세요' }], turn: { path: [{ node: 'n1' }] } } } }),
  'POST /preview/sessions/:id/input': (b: unknown) => {
    const said = ((b as { input: { text?: string } }).input.text ?? '');
    return { status: 200, body: { data: { messages: [{ index: 0, type: 'bot', text: '안녕하세요' }, { index: 1, type: 'user', text: said }, { index: 2, type: 'bot', text: said === '환불' ? '주문번호를 알려 주세요' : '잘 모르겠어요' }, { index: 3, type: 'form', title: '주문 정보' }], turn: { path: [{ node: said === '환불' ? 'n2' : 'n9' }] } } } };
  },
};
const REG_TESTS = [
  { id: 1, name: '환불 대화', start: { vars: {}, caller: '01012345678' }, steps: [
    { input: null, expect: { say: ['안녕하세요'], nodes: ['n1'] } },
    { input: { type: 'text', text: '환불' }, expect: { say: ['주문번호를 알려 주세요', '[form] 주문 정보'], nodes: ['n2'] } },
  ] },
  { id: 2, name: '배송 대화', start: { vars: [] }, steps: [
    { input: null, expect: { say: ['안녕하세요'], nodes: ['n1'] } },
    { input: { type: 'text', text: '배송' }, expect: { say: ['배송은 이틀 걸려요', '[form] 주문 정보'], nodes: ['n3'] } },
  ] },
];

test('run_regression — 저장한 시험을 미리보기 대화로 다시 돌려 턴마다 응답 · 노드를 견준다(관리자 화면과 같은 견주기)', async () => {
  const api = fakeApi({ ...regPreview, 'GET /regressions': () => ({ status: 200, body: { data: REG_TESTS } }) });
  const { result, seen } = await callOnce('run_regression', { test_ids: [] }, api);
  assert.equal(result.is_error, undefined);
  const out = JSON.parse(String(result.content)) as { total: number; passed: number; failed: { id: number; name: string; turns: { turn: number; expect: unknown; got: unknown }[] }[] };
  assert.deepEqual([out.total, out.passed], [2, 1]);
  assert.deepEqual(out.failed, [{ id: 2, name: '배송 대화', turns: [{ turn: 2, expect: REG_TESTS[1].steps[1].expect, got: { say: ['잘 모르겠어요', '[form] 주문 정보'], nodes: ['n9'] } }] }]);
  // 시작 값(caller · vars)을 그대로 싣고, 예전에 []로 저장된 vars 는 빈 묶음으로 — 대화는 시험마다 닫는다
  const starts = seen.filter((s) => s.path === '/preview/sessions').map((s) => s.body as Record<string, unknown>);
  assert.deepEqual(starts.map((b) => [b.caller, b.vars]), [['01012345678', {}], [undefined, {}]]);
  assert.equal(seen.filter((s) => s.method === 'DELETE').length, 2);
  assert.ok(!seen.some((s) => s.method === 'PUT' || s.path.startsWith('/regressions/')), '시험을 고치지 않는다');

  // 고른 시험만 · 없는 번호
  const one = await callOnce('run_regression', { test_ids: [1, 9] }, fakeApi({ ...regPreview, 'GET /regressions': () => ({ status: 200, body: { data: REG_TESTS } }) }));
  assert.deepEqual(JSON.parse(String(one.result.content)), { total: 1, passed: 1, failed: [], note: '없는 시험 번호: 9' });
  // 미리보기가 중간에 멈추면 그 턴과 까닭
  const broken = await callOnce('run_regression', { test_ids: [1] }, fakeApi({ ...regPreview, 'GET /regressions': () => ({ status: 200, body: { data: REG_TESTS } }), 'POST /preview/sessions/:id/input': () => ({ status: 503, body: { message: '대화 실행 서비스가 응답하지 않습니다.' } }) }));
  assert.match(String(broken.result.content), /2번째 턴에서 멈춤: 대화 실행 서비스가 응답하지 않습니다/);
  // 회귀 시험은 읽기 · 미리보기라 확인 전에도 쓸 수 있다
  assert.ok(!WRITE_TOOL_NAMES.includes('run_regression') && !WRITE_TOOL_NAMES.includes('diff_versions'));
});

test('run_regression 결과가 진행 줄과 끝 보고의 「고치지 못한 것」에 남는다', async () => {
  const api = fakeApi({ ...regPreview, 'GET /regressions': () => ({ status: 200, body: { data: REG_TESTS } }) });
  const store = new MemoryStore();
  const runs = new AiRuns(store, { agentFetch: api.fetchImpl, mockScript: () => [
    { tools: [{ name: 'show_plan', input: { summary: '환불 봇', items: [{ kind: 'eval', name: '회귀 시험' }] } }] },
    { tools: [{ name: 'run_regression', input: { test_ids: [] } }] },
    { text: '끝' },
  ] });
  const id = await build(runs, '환불');
  const state = (await store.aiRun(id))!.state as { events: { type: string; line?: string }[]; report: { unresolved: string[] } };
  assert.ok(state.events.some((e) => e.line === '회귀 시험 2개 중 1개 통과'));
  assert.deepEqual(state.report.unresolved, ['회귀 시험 1개가 기대와 다릅니다: 「배송 대화」']);
});

test('diff_versions — 운영 판 · 초안 · 판 번호를 견줘 노드 · 간선의 더함 · 뺌 · 바뀜을 준다(되돌리지 않는다)', async () => {
  const live = { nodes: [DRAFT.nodes[0], { ...DRAFT.nodes[1], cfg: { text: '14일 안에 신청하세요' } }, { id: 'n3', type: 'end', title: '끝' }], edges: [DRAFT.edges[0], { id: 'e2', from: 'n2', port: '다음', to: 'n3' }] };
  const answers = {
    'GET /flows/f1': () => ({ status: 200, body: { data: { id: 'f1', graph: DRAFT, live: { ver: 2, graph: live } } } }),
    'GET /flows/f1/versions/2': () => ({ status: 200, body: { data: { ver: 2, graph: live } } }),
  };
  const { result, seen } = await callOnce('diff_versions', { flow_id: 'f1', from: 'live', to: 'draft' }, fakeApi(answers));
  const out = JSON.parse(String(result.content)) as Record<string, unknown>;
  assert.deepEqual([out.from, out.to, out.same], ['운영 판 v2', '초안', false]);
  assert.deepEqual(out.counts, { added: 0, removed: 1, changed: 1, edgesAdded: 0, edgesRemoved: 1 });
  assert.deepEqual(out.removed, [{ id: 'n3', type: 'end', title: '끝' }]);
  assert.deepEqual(out.changed, [{ id: 'n2', type: 'message', title: '안내', fields: ['cfg'] }]);
  assert.deepEqual(out.edgesRemoved, ['n2 -(다음)-> n3']);
  assert.deepEqual(seen.map((s) => `${s.method} ${s.path}`), ['GET /flows/f1'], '초안 · 운영 판은 한 번 읽어 함께 쓴다');

  const byNo = await callOnce('diff_versions', { flow_id: 'f1', from: 'v2', to: 'live' }, fakeApi(answers));
  assert.deepEqual([JSON.parse(String(byNo.result.content)).same, byNo.seen.map((s) => s.path)], [true, ['/flows/f1/versions/2', '/flows/f1']]);
  const bad = await callOnce('diff_versions', { flow_id: 'f1', from: 'old', to: 'draft' });
  assert.equal(bad.result.is_error, true);
  assert.equal(bad.seen.length, 0);
  assert.ok(!seen.some((s) => s.method !== 'GET'));
});

test('save_knowledge 주소 넣기 — 웹 페이지 · PDF 주소를 4-K 의 주소 넣기로, 쓰기 도구라 확인 전에는 막힌다', async () => {
  const url = 'https://example.com/files/refund.pdf';
  // 확인 전 — 설계 서비스를 부르지 않는다
  const before = fakeApi();
  const gatedTool = builderTools(new AgentApi(LINK, 'bot_1', { fetchImpl: before.fetchImpl }), { canWrite: () => false }).find((t) => t.name === 'save_knowledge')!;
  const input = gatedTool.parse({ doc_id: '', title: '', body: '', source_url: url });
  await assert.rejects(async () => gatedTool.run(input as never, {} as never), new RegExp(NOT_CONFIRMED.slice(0, 20)));
  assert.equal(before.seen.length, 0);

  const { result, seen } = await callOnce('save_knowledge', { doc_id: '', title: '', body: '', source_url: url });
  assert.equal(result.is_error, undefined);
  assert.deepEqual(seen.map((s) => [`${s.method} ${s.path}`, s.body]), [['POST /knowledge/url', { url }]]);
  assert.match(String(result.content), /"saved":"doc_url".*"title":"환불 안내서"/);
  // 주소는 새 문서로만 · http(s) 만
  for (const wrong of [{ doc_id: 'doc_1', title: '', body: '', source_url: url }, { doc_id: '', title: '', body: '', source_url: 'file:///etc/passwd' }]) {
    const r = await callOnce('save_knowledge', wrong);
    assert.equal(r.result.is_error, true);
    assert.equal(r.seen.length, 0);
  }
  // 직접 쓰기는 예전처럼(source_url 칸이 없어도)
  assert.deepEqual((await callOnce('save_knowledge', { doc_id: '', title: '환불', body: '7일' })).seen.map((s) => s.path), ['/knowledge']);
});

test('흉내 모드 — 요청에 주소가 있으면 지식 문서 다음에 그 주소의 본문을 문서로 넣는다(대본이 주소를 지어내지 않는다)', async () => {
  const api = fakeApi();
  const store = new MemoryStore();
  const runs = new AiRuns(store, { agentFetch: api.fetchImpl });
  const id = await build(runs, '환불 문의 봇 만들어 줘. 규정은 https://example.com/refund.pdf 에 있어요');
  const paths = api.seen.map((s) => `${s.method} ${s.path}`);
  assert.equal(paths[paths.indexOf('POST /knowledge') + 1], 'POST /knowledge/url');
  assert.deepEqual(api.seen.find((s) => s.path === '/knowledge/url')!.body, { url: 'https://example.com/refund.pdf' });
  const state = (await store.aiRun(id))!.state as { events: { type: string; line?: string }[]; report: { docs: { key: string; title: string }[] } };
  assert.ok(state.events.some((e) => e.line === '지식 문서 「환불 안내서」 초안 저장(주소에서 가져옴)'));
  assert.deepEqual(state.report.docs.map((d) => [d.key, d.title]), [['doc_1', '환불 규정'], ['doc_url', '환불 안내서']]);
  // 주소가 없으면 부르지 않는다
  const plain = fakeApi();
  await build(new AiRuns(new MemoryStore(), { agentFetch: plain.fetchImpl }), '환불 문의 봇');
  assert.ok(!plain.seen.some((s) => s.path === '/knowledge/url'));
});

test('흉내 만들기 중 [멈추기] — 차례 사이에 멈추고 「멈추기 전까지 저장한 초안」으로 끝 보고를 남긴다', async () => {
  // 흉내 모델이 한순간에 끝나면 멈추기가 닿지 못한다(화면에서 늘 「다 만들었습니다」) — 답마다 틈을 두면 멈춘다
  const api = fakeApi();
  const store = new MemoryStore();
  const runs = new AiRuns(store, { agentFetch: api.fetchImpl, mockStepMs: 40 });
  const { id, done } = await runs.start({ botId: 'bot_1', prompt: '환불 문의 받는 봇 만들어 줘', mode: 'mock', agent: LINK });
  await done;
  const { done: building } = await runs.continue(id, { kind: 'confirm', agent: LINK2 });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(await runs.stop(id), true, '도는 중에는 멈추기를 받는다');
  const started = Date.now();
  await building;
  assert.ok(Date.now() - started < 200, '기다리던 답을 버리고 바로 멈춘다');
  const run = (await store.aiRun(id))!;
  const state = run.state as { stop: { reason: string }; report: { summary: string }; events: { type: string }[] };
  assert.deepEqual([run.status, state.stop.reason], ['ended', 'cancelled']);
  assert.match(state.report.summary, /^멈추기 전까지 저장한/);
  assert.deepEqual(state.events.slice(-2).map((e) => e.type), ['report', 'stopped']);
  // 멈춤 이벤트의 saved — 화면이 「이미 저장한 초안은 남아 있습니다」를 붙일지 가른다(AIB L)
  assert.equal((state.events.at(-1) as { saved?: boolean }).saved, /^멈추기 전까지 저장한 초안/.test(state.report.summary));
  assert.ok(!api.seen.some((s) => s.path === '/evals/run'), '멈춘 뒤의 도구는 부르지 않는다');
});
