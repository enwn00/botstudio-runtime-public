// AI 봇 만들기 도구 묶음 — 흉내 대본으로 처음부터 초안을 만든다. 설계 서비스는 가짜(요청을 적어 둠)로 바꿔 끼운다.
// 실제 설계 서비스와 이어 보는 시험은 시험 스택에서 따로 한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { AgentApi } from '../src/ai-builder/agent-api.ts';
import { BUILDER_TOOL_NAMES, builderTools } from '../src/ai-builder/builder-tools.ts';
import { runAgent } from '../src/ai-builder/loop.ts';
import { MOCK_SCRIPTS, mockModel, type MockStep } from '../src/ai-builder/mock.ts';
import { AiRuns } from '../src/ai-builder/runs.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { SECRET, testKnowledge } from './helpers.ts';

const TOKEN = 'aib_' + 'a'.repeat(48);
const LINK = { url: 'http://api.test/api/v1/ai-agent', token: TOKEN };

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
    'POST /evals/run': () => ({ status: 200, body: { data: { total: 3, correct: 3, rate: 100, wrong: [] } } }),
    'POST /preview/sessions': () => ({ status: 201, body: { data: { sessionId: 's1', messages: [{ type: 'bot', text: '안녕하세요', replies: ['환불', '배송'] }] } } }),
    'POST /preview/sessions/:id/input': (b) => ({ status: 200, body: { data: { messages: [{ type: 'bot', text: '안녕하세요' }, { type: 'user', text: JSON.stringify((b as { input: unknown }).input) }, { type: 'bot', text: '주문번호를 알려 주세요' }] } } }),
    'DELETE /preview/sessions/:id': () => ({ status: 204 }),
  };
  return { seen, fetchImpl };
}

test('흉내 대본(환불)으로 처음부터 초안을 만든다 — 읽기 · 엔터티 · 인텐트 · 시나리오 · 지식 · 평가 · 평가 실행 · 테스트 대화', async () => {
  const api = fakeApi();
  const store = new MemoryStore();
  const runs = new AiRuns(store, { agentFetch: api.fetchImpl });
  const { id, done } = await runs.start({ botId: 'bot_1', prompt: '환불 문의 받는 봇 만들어 줘', mode: 'mock', agent: LINK });
  await done;
  const run = (await store.aiRun(id))!;
  const state = run.state as { stop: { reason: string }; plan: { summary: string }; calls: number; messages: unknown[] };
  assert.equal(state.stop.reason, 'done');
  assert.equal(state.plan.summary, '환불 문의 봇');
  assert.equal(state.calls, MOCK_SCRIPTS.refund.steps.length);
  assert.deepEqual(api.seen.map((s) => `${s.method} ${s.path}`), [
    'GET ', 'POST /entities', 'POST /intents', 'POST /flows', 'POST /knowledge', 'POST /evals', 'POST /evals/run',
    'POST /preview/sessions', 'POST /preview/sessions/s1/input', 'DELETE /preview/sessions/s1',
  ]);
  // 모든 호출에 그 실행의 토큰이 실리고, 실행 기록에는 토큰이 없다
  assert.ok(api.seen.every((s) => s.token === TOKEN));
  assert.ok(!JSON.stringify(run).includes(TOKEN));
  // 시나리오는 새로 만들기(초안)로, 그래프는 JSON 글을 풀어 보낸다
  const flow = api.seen.find((s) => s.path === '/flows')!.body as { id: string; kind: string; graph: { nodes: unknown[] } };
  assert.equal(flow.id, 'ai_refund_request');
  assert.equal(flow.kind, 'scenario');
  assert.equal(flow.graph.nodes.length, 2);
  // 엔터티 · 인텐트에는 관리 화면과 같은 칸(desc · slots)을 채워 보낸다
  assert.equal((api.seen.find((s) => s.path === '/entities')!.body as { entities: { desc: string }[] }).entities[0].desc, '');
  assert.deepEqual((api.seen.find((s) => s.path === '/intents')!.body as { intents: { slots: unknown[] }[] }).intents[0].slots, []);
  // 마지막 답에 끝 보고
  assert.match(JSON.stringify(state.messages.at(-1)), /초안을 만들었습니다/);
});

test('도구에는 공개 · 학습 · 삭제 · 설정이 없고, 어떤 도구도 그런 경로를 부르지 않는다', async () => {
  const tools = builderTools(new AgentApi(LINK, 'bot_1'));
  assert.deepEqual(tools.map((t) => t.name), BUILDER_TOOL_NAMES);
  assert.ok(!tools.some((t) => /publish|train|delete|remove|release|setting|deploy/i.test(t.name)));
  for (const steps of Object.values(MOCK_SCRIPTS).map((s) => s.steps)) {
    const api = fakeApi();
    const runs = new AiRuns(new MemoryStore(), { agentFetch: api.fetchImpl });
    await (await runs.start({ botId: 'bot_1', prompt: steps === MOCK_SCRIPTS.refund.steps ? '환불' : '예약', mode: 'mock', agent: LINK })).done;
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
  for (let i = 0; i < 200 && (await store.aiRun(ok.json().id))?.status !== 'ended'; i++) await new Promise((r) => setTimeout(r, 5));
  const got = await app.inject({ method: 'GET', url: `/internal/ai-builder/runs/${ok.json().id}`, headers: { 'x-internal-secret': SECRET } });
  assert.equal(got.json().stop.reason, 'done');
  assert.ok(!got.body.includes(TOKEN));
  assert.ok(lines.length > 0 && !lines.join('\n').includes(TOKEN));
});

test('흉내 대본 둘 다 끝 보고까지 도구 호출이 이어진다', () => {
  for (const { steps } of Object.values(MOCK_SCRIPTS)) {
    const names = steps.flatMap((s: MockStep) => ('tools' in s ? s.tools ?? [] : []).map((t) => t.name));
    assert.deepEqual(names, ['show_plan', 'read_bot', 'save_entities', 'save_intents', 'save_flow', 'save_knowledge', 'save_evals', 'run_evals', 'test_chat']);
  }
});
