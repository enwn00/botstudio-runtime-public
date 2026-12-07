// AI 봇 만들기 실행 — 내부 API 로 시작 · 진행 읽기 · 멈추기, 실행 기록은 키 없이 남고 30일 지나면 지운다. 흉내 모델로만 시험한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import { buildApp } from '../src/app.ts';
import { MOCK_SCRIPTS, mockModel } from '../src/ai-builder/mock.ts';
import { AiRuns, sweepOldAiRuns } from '../src/ai-builder/runs.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { SECRET, testKnowledge } from './helpers.ts';

/** 시험용 예시 키(실제 키가 아니다) */
const KEY = 'sk-ant-example-0000000000000000000000-wxyz';
const DAY = 86_400_000;

/** 멈추기 신호가 올 때까지 답하지 않는 클라이언트 — 「도는 중」을 만들 때 쓴다 */
const hangingClient = () => new Anthropic({
  apiKey: 'sk-ant-mock-0000000000000000',
  maxRetries: 0,
  fetch: (_url, init) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('멈춤', 'AbortError')));
  }),
});

function setup(claudeClient?: (key: string) => Anthropic) {
  const lines: string[] = [];
  const store = new MemoryStore();
  const seen: string[] = [];
  const aiRuns = new AiRuns(store, { claudeClient: claudeClient ? (k) => { seen.push(k); return claudeClient(k); } : undefined });
  const app = buildApp({ store, aiRuns, internalSecret: SECRET, knowledge: testKnowledge(store), logger: { level: 'trace', stream: { write: (l: string) => { lines.push(l); } } } });
  const call = (method: 'GET' | 'POST', url: string, payload?: object, key?: string) =>
    app.inject({ method, url, payload, headers: { 'x-internal-secret': SECRET, ...(key ? { 'x-ai-key': key } : {}) } });
  /** 차례가 끝날 때까지(기다림 · 끝남) 기록을 읽는다 */
  const ended = async (id: string) => {
    for (let i = 0; i < 200; i++) {
      const got = await call('GET', `/internal/ai-builder/runs/${id}`);
      if (got.json().status !== 'running') return got;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error('실행이 끝나지 않았습니다');
  };
  return { app, store, aiRuns, call, ended, lines, seen };
}

test('흉내 모드 실행 — 계획을 보이면 멈추고 확인을 기다리며, 확인하면 만들기를 이어 가 끝 보고를 남긴다', async () => {
  const { call, ended } = setup();
  const started = await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '환불 문의 받는 봇 만들어 줘', mode: 'mock' });
  assert.equal(started.statusCode, 202);
  const id = started.json().id;
  const planned = (await ended(id)).json();
  assert.deepEqual([planned.status, planned.phase, planned.waitingFor, planned.stop], ['waiting', 'planning', 'confirm', null]);
  assert.equal(planned.plan.summary, '환불 문의 봇');
  assert.deepEqual(planned.plan.counts, { intent: 2, entity: 1, scenario: 1, doc: 1, eval: 1 });
  assert.equal(planned.calls, 1);
  assert.deepEqual(planned.events.map((e: { type: string }) => e.type), ['user', 'assistant', 'plan', 'waiting']);
  assert.equal(planned.messages, undefined); // 대화 원문은 화면 모양에 싣지 않는다
  assert.deepEqual(planned.limits, { maxTokensPerCall: 16000, maxToolRounds: 40, maxTotalTokens: 300000 });

  // 이어 받기 — after 뒤의 줄만
  const tail = (await call('GET', `/internal/ai-builder/runs/${id}?after=${planned.lastSeq - 1}`)).json();
  assert.deepEqual(tail.events.map((e: { type: string }) => e.type), ['waiting']);

  const confirmed = await call('POST', `/internal/ai-builder/runs/${id}/continue`, { kind: 'confirm' });
  assert.equal(confirmed.statusCode, 202);
  assert.equal(confirmed.json().phase, 'building');
  const built = (await ended(id)).json();
  // 끝 보고를 낸 실행은 끝난 실행이다 — 새 요청은 새 실행으로
  assert.deepEqual([built.status, built.phase, built.waitingFor, built.stop?.reason], ['ended', 'building', null, 'done']);
  const steps = MOCK_SCRIPTS.refund.steps.length;
  assert.equal(built.calls, steps);
  assert.deepEqual({ input: built.usage.input, output: built.usage.output }, { input: 1000 * steps, output: 200 * steps });
  assert.ok(built.report, '끝 보고가 있어야 합니다');
  // 설계 서비스 없이 돌려 저장된 것이 없다 — 첫 줄은 계획이 아니라 저장 결과, 그 뒤에 대본의 마지막 글
  assert.equal(built.report.summary, '저장한 것이 없습니다.\n만들기를 마쳤습니다. 학습과 공개는 관리자가 기존 화면에서 합니다.');
  assert.deepEqual(built.events.slice(-2).map((e: { type: string }) => e.type), ['report', 'stopped']);

  // 끝난 실행은 이어 가지도 · 멈추지도 않는다
  assert.equal((await call('POST', `/internal/ai-builder/runs/${id}/continue`, { kind: 'confirm' })).statusCode, 409);
  assert.equal((await call('POST', `/internal/ai-builder/runs/${id}/continue`, { kind: 'message', text: '더 해 줘' })).statusCode, 409);
  assert.deepEqual((await call('POST', `/internal/ai-builder/runs/${id}/stop`)).json(), { stopping: false });

  const list = await call('GET', '/internal/ai-builder/bots/bot_1/runs');
  assert.deepEqual(list.json().runs.map((r: { id: string; status: string; waitingFor: string; prompt: string }) => [r.id, r.status, r.waitingFor, r.prompt]), [[id, 'ended', null, '환불 문의 받는 봇 만들어 줘']]);
});

test('계획을 기다리는 실행을 멈추면 바로 닫힌다', async () => {
  const { call, ended } = setup();
  const id = (await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '환불 문의 받는 봇 만들어 줘', mode: 'mock' })).json().id;
  await ended(id);
  assert.deepEqual((await call('POST', `/internal/ai-builder/runs/${id}/stop`)).json(), { stopping: true });
  const closed = (await call('GET', `/internal/ai-builder/runs/${id}`)).json();
  assert.deepEqual([closed.status, closed.stop.reason], ['ended', 'cancelled']);
  assert.equal(closed.events.at(-1).saved, false, '계획만 보이고 멈췄으면 저장한 것이 없다(AIB L)');
  assert.equal((await call('POST', `/internal/ai-builder/runs/${id}/continue`, { kind: 'message', text: '더 해 줘' })).statusCode, 409);
});

test('흉내 대본 — 끝 보고 뒤 새 요청은 새 실행이고 대본을 처음부터 다시 한다(대본 끝 문장 · 앞 보고가 나오지 않는다)', async () => {
  const { call, ended } = setup();
  const first = (await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '환불 문의 받는 봇 만들어 줘', mode: 'mock' })).json().id;
  await ended(first);
  await call('POST', `/internal/ai-builder/runs/${first}/continue`, { kind: 'confirm' });
  assert.equal((await ended(first)).json().status, 'ended');
  const second = (await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '환불 문의 받는 봇 만들어 줘', mode: 'mock' })).json().id;
  assert.notEqual(second, first);
  const again = (await ended(second)).json();
  assert.deepEqual([again.status, again.phase, again.waitingFor, again.report], ['waiting', 'planning', 'confirm', null]);
  assert.deepEqual(again.events.map((e: { type: string }) => e.type), ['user', 'assistant', 'plan', 'waiting']);
  assert.ok(!JSON.stringify(again.events).includes('흉내 대본이 끝났습니다'));
  // 앞 실행은 끝난 그대로(새 실행이 닫지 않는다)
  assert.equal((await call('GET', `/internal/ai-builder/runs/${first}`)).json().stop.reason, 'done');
});

test('옛 실행 기록 — 끝 보고를 낸 뒤 waiting(reply)로 남은 기록은 ended(done)으로 읽고 이어 가지 않는다', async () => {
  const { call, store, ended } = setup();
  const id = 'a'.repeat(32);
  await store.createAiRun({ id, botId: 'bot_1', status: 'waiting', state: { mode: 'mock', prompt: '옛 요청', phase: 'building', waitingFor: 'reply', stop: null, report: { summary: '끝' }, events: [], lastSeq: 0 } });
  const got = (await call('GET', `/internal/ai-builder/runs/${id}`)).json();
  assert.deepEqual([got.status, got.waitingFor, got.stop.reason, got.report.summary], ['ended', null, 'done', '끝']);
  const list = (await call('GET', '/internal/ai-builder/bots/bot_1/runs')).json().runs;
  assert.deepEqual(list.map((r: { status: string; waitingFor: string | null }) => [r.status, r.waitingFor]), [['ended', null]]);
  assert.equal((await call('POST', `/internal/ai-builder/runs/${id}/continue`, { kind: 'message', text: '더 해 줘' })).statusCode, 409);
  // 새 실행이 옛 기록을 「멈춤」으로 닫지 않는다
  const next = (await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '새 요청', mode: 'mock' })).json().id;
  await ended(next);
  assert.equal((await store.aiRun(id))!.status, 'waiting', '저장된 기록은 고치지 않는다');
});

test('고쳐 줘 — 확인 전 말은 계획을 다시 세우게 하고, 새로 시작하면 기다리던 실행은 닫힌다', async () => {
  const { call, ended } = setup();
  const id = (await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '환불 봇', mode: 'mock' })).json().id;
  await ended(id);
  const revised = await call('POST', `/internal/ai-builder/runs/${id}/continue`, { kind: 'message', text: '배송 문의도 넣어 줘', materials: [{ docKey: 'k1', title: '배송 안내' }] });
  assert.equal(revised.statusCode, 202);
  const again = (await ended(id)).json();
  assert.deepEqual([again.status, again.phase, again.waitingFor], ['waiting', 'planning', 'confirm']);
  const users = again.events.filter((e: { type: string }) => e.type === 'user');
  assert.deepEqual(users.map((e: { kind: string }) => e.kind), ['prompt', 'revise']);
  assert.deepEqual(users[1].materials, [{ docKey: 'k1', title: '배송 안내' }]);
  assert.equal(again.events.filter((e: { type: string }) => e.type === 'plan').length, 2);

  const next = (await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '예약 봇', mode: 'mock' })).json().id;
  await ended(next);
  const old = (await call('GET', `/internal/ai-builder/runs/${id}`)).json();
  assert.deepEqual([old.status, old.stop.reason], ['ended', 'cancelled']);
});

test('Claude 모드 — 키가 없으면 422, 키는 클라이언트에만 가고 기록 · 응답 · 로그에 없다', async () => {
  const { call, ended, lines, seen, store } = setup(() => mockModel([{ text: '계획을 세우겠습니다.' }]).client);
  const noKey = await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '환불 봇', mode: 'claude' });
  assert.equal(noKey.statusCode, 422);

  const started = await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '환불 봇', mode: 'claude' }, KEY);
  assert.equal(started.statusCode, 202);
  const got = await ended(started.json().id);
  // 계획 없이 말만 하고 끝나면 관리자 말을 기다린다
  assert.deepEqual([got.json().status, got.json().waitingFor], ['waiting', 'reply']);
  assert.deepEqual(seen, [KEY]);
  assert.ok(!got.body.includes(KEY));
  assert.ok(!JSON.stringify(await store.aiRun(started.json().id)).includes(KEY));
  assert.ok(lines.length > 0 && !lines.join('\n').includes(KEY));
});

test('흉내 모드는 키를 실어 와도 쓰지 않는다', async () => {
  const { call, ended, seen } = setup(() => { throw new Error('불리면 안 됨'); });
  const started = await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '예약 변경 봇', mode: 'mock' }, KEY);
  assert.equal((await ended(started.json().id)).json().plan.summary, '예약 변경 봇');
  assert.deepEqual(seen, []);
});

test('한 봇에 실행은 하나 — 도는 동안 다시 시작하면 409, 멈추기 하면 cancelled 로 끝난다', async () => {
  const { call, ended } = setup(hangingClient);
  const first = await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '환불 봇', mode: 'claude' }, KEY);
  assert.equal(first.statusCode, 202);
  const again = await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '환불 봇', mode: 'mock' });
  assert.equal(again.statusCode, 409);
  // 다른 봇은 돈다
  const other = await call('POST', '/internal/ai-builder/runs', { botId: 'bot_2', prompt: '환불 봇', mode: 'mock' });
  assert.equal(other.statusCode, 202);
  await ended(other.json().id);

  const id = first.json().id;
  assert.equal((await call('GET', `/internal/ai-builder/runs/${id}`)).json().status, 'running');
  assert.deepEqual((await call('POST', `/internal/ai-builder/runs/${id}/stop`)).json(), { stopping: true });
  assert.equal((await ended(id)).json().stop.reason, 'cancelled');
  assert.deepEqual((await call('POST', `/internal/ai-builder/runs/${id}/stop`)).json(), { stopping: false });
});

test('동시에 두 요청이 같은 봇으로 들어와도 하나만 시작한다', async () => {
  const { aiRuns } = setup(hangingClient);
  const results = await Promise.allSettled([
    aiRuns.start({ botId: 'bot_1', prompt: '환불', mode: 'claude', key: KEY }),
    aiRuns.start({ botId: 'bot_1', prompt: '환불', mode: 'claude', key: KEY }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  await aiRuns.close();
});

test('입력 검사 — botId · 문장 길이 · 모드, 내부 비밀, 없는 기록', async () => {
  const { app, call } = setup();
  assert.equal((await call('POST', '/internal/ai-builder/runs', { botId: 'bad id', prompt: '환불', mode: 'mock' })).statusCode, 422);
  assert.equal((await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '', mode: 'mock' })).statusCode, 422);
  assert.equal((await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '가'.repeat(2001), mode: 'mock' })).statusCode, 422);
  assert.equal((await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '환불', mode: 'ollama' })).statusCode, 422);
  assert.equal((await app.inject({ method: 'POST', url: '/internal/ai-builder/runs', payload: { botId: 'bot_1', prompt: '환불', mode: 'mock' } })).statusCode, 401);
  assert.equal((await call('GET', '/internal/ai-builder/runs/0123456789abcdef0123456789abcdef')).statusCode, 404);
  assert.equal((await call('GET', '/internal/ai-builder/runs/nope')).statusCode, 404);
});

test('실행 기록은 30일이 지나면 지운다', async () => {
  let now = Date.now();
  const store = new MemoryStore(() => now);
  const aiRuns = new AiRuns(store);
  const old = await aiRuns.start({ botId: 'bot_1', prompt: '환불 봇', mode: 'mock' });
  await old.done;
  now += 31 * DAY;
  const fresh = await aiRuns.start({ botId: 'bot_2', prompt: '예약 봇', mode: 'mock' });
  await fresh.done;
  const logs: string[] = [];
  const removed = await sweepOldAiRuns(store, 30 * DAY, { info: (m) => logs.push(m), error: (m) => logs.push(m) });
  assert.equal(removed, 1);
  assert.equal(await store.aiRun(old.id), null);
  assert.notEqual(await store.aiRun(fresh.id), null);
  assert.deepEqual(logs, ['오래된 AI 봇 만들기 기록 1개를 지웠습니다.']);
});
