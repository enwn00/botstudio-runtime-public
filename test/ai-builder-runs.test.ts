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
  /** 끝날 때까지 기록을 읽는다 */
  const ended = async (id: string) => {
    for (let i = 0; i < 200; i++) {
      const got = await call('GET', `/internal/ai-builder/runs/${id}`);
      if (got.json().status === 'ended') return got;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error('실행이 끝나지 않았습니다');
  };
  return { app, store, aiRuns, call, ended, lines, seen };
}

test('흉내 모드 실행 — 계획이 기록에 남고 대화 · 사용량 · 멈춘 까닭을 읽는다', async () => {
  const { call, ended } = setup();
  const started = await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '환불 문의 받는 봇 만들어 줘', mode: 'mock' });
  assert.equal(started.statusCode, 202);
  const run = (await ended(started.json().id)).json();
  assert.equal(run.botId, 'bot_1');
  assert.equal(run.mode, 'mock');
  assert.equal(run.stop.reason, 'done');
  assert.equal(run.plan.summary, '환불 문의 봇');
  // 만들기 도구 없이(설계 서비스 연결 없음) 돌리면 도구 호출은 오류 결과로 돌아가고 대본은 끝까지 간다
  const steps = MOCK_SCRIPTS.refund.steps.length;
  assert.equal(run.calls, steps);
  assert.deepEqual({ input: run.usage.input, output: run.usage.output }, { input: 1000 * steps, output: 200 * steps });
  assert.deepEqual(run.limits, { maxTokensPerCall: 16000, maxToolRounds: 40, maxTotalTokens: 300000 });
  assert.equal(run.messages.length, steps * 2);

  const list = await call('GET', '/internal/ai-builder/bots/bot_1/runs');
  assert.deepEqual(list.json().runs.map((r: { id: string }) => r.id), [run.id]);
});

test('Claude 모드 — 키가 없으면 422, 키는 클라이언트에만 가고 기록 · 응답 · 로그에 없다', async () => {
  const { call, ended, lines, seen, store } = setup(() => mockModel([{ text: '계획을 세우겠습니다.' }]).client);
  const noKey = await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '환불 봇', mode: 'claude' });
  assert.equal(noKey.statusCode, 422);

  const started = await call('POST', '/internal/ai-builder/runs', { botId: 'bot_1', prompt: '환불 봇', mode: 'claude' }, KEY);
  assert.equal(started.statusCode, 202);
  const got = await ended(started.json().id);
  assert.equal(got.json().stop.reason, 'done');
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
  const fresh = await aiRuns.start({ botId: 'bot_1', prompt: '예약 봇', mode: 'mock' });
  await fresh.done;
  const logs: string[] = [];
  const removed = await sweepOldAiRuns(store, 30 * DAY, { info: (m) => logs.push(m), error: (m) => logs.push(m) });
  assert.equal(removed, 1);
  assert.equal(await store.aiRun(old.id), null);
  assert.notEqual(await store.aiRun(fresh.id), null);
  assert.deepEqual(logs, ['오래된 AI 봇 만들기 기록 1개를 지웠습니다.']);
});
