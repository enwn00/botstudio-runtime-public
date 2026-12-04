// 대화 한 턴의 구조화 로그(JSON 한 줄)와 지표(GET /internal/metrics)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SECRET, serve, talk } from './helpers.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { quantile, statusOf, TurnMetrics, TURN_ROUTES } from '../src/turn-log.ts';

test('지표 — 턴 수 · 지연 p50/p95 · 오류율 · 나누기 결과별, 최근 window 개만 든다', () => {
  let now = Date.parse('2026-12-04T00:00:00Z');
  const m = new TurnMetrics(4, () => now++);
  assert.deepEqual(m.snapshot().turns, 0);
  assert.equal(m.snapshot().errorRate, 0);
  m.record({ route: 'intent', status: 'ok', ms: 10 });
  m.record({ route: 'doc', status: 'ok', ms: 900, llmFailures: 1 });
  m.record({ route: 'none', status: 'ok', ms: 300 });
  m.record({ route: 'other', status: 'error', ms: 50 });
  let s = m.snapshot();
  assert.equal(s.turns, 4);
  assert.equal(s.errors, 1);
  assert.equal(s.errorRate, 25);
  assert.equal(s.llmFailures, 1);
  assert.deepEqual(s.latencyMs, { p50: 300, p95: 900, max: 900 });
  assert.deepEqual(s.byRoute.doc, { turns: 1, p50: 900, p95: 900, errors: 0, errorRate: 0 });
  assert.deepEqual(s.byRoute.other, { turns: 1, p50: 50, p95: 50, errors: 1, errorRate: 100 }, 'route 별 오류율');
  assert.deepEqual(Object.keys(s.byRoute), TURN_ROUTES, '턴이 없는 route 도 0 으로 늘 있다');
  m.record({ route: 'intent', status: 'rejected', ms: 5 });
  s = m.snapshot();
  assert.equal(s.turns, 4, '오래된 것부터 버린다');
  assert.equal(s.byRoute.intent.turns, 1);
  assert.equal(s.rejected, 1);
  assert.equal(s.since, '2026-12-04T00:00:00.001Z');
});

test('상태 나누기와 분위수', () => {
  assert.deepEqual([200, 201, 404, 409, 429, 500].map(statusOf), ['ok', 'ok', 'rejected', 'rejected', 'rejected', 'error']);
  assert.equal(quantile([], 0.5), 0);
  assert.equal(quantile([3, 1, 2], 0.5), 2);
});

test('대화 API 한 턴마다 JSON 한 줄 — 요청 id · 단계 · 어디로 갔나 · 걸린 시간 · 결과, 고객이 한 말은 남기지 않는다', async () => {
  const lines: string[] = [];
  const { app } = await serve(undefined, new MemoryStore(), undefined, { logger: { level: 'info', stream: { write: (line: string) => { lines.push(line); } } } });
  const t = await talk(app);
  await t.say('상담사 연결해 주세요');
  const missing = await app.inject({ method: 'POST', url: '/v1/sessions/nope/input', payload: { type: 'text', text: '안녕하세요' } });
  assert.equal(missing.statusCode, 404);

  const turns = lines.map((l) => JSON.parse(l)).filter((l) => l.msg === 'turn');
  assert.equal(turns.length, 3);
  for (const l of turns) {
    assert.equal(typeof l.reqId, 'string', '요청 id 가 붙는다');
    assert.equal(typeof l.turn.ms, 'number');
  }
  const [start, input, rejected] = turns.map((l) => l.turn);
  assert.equal(start.step, 'start');
  assert.equal(start.status, 'ok');
  assert.equal(start.code, 201);
  assert.equal(start.bot, 'b1');
  assert.equal(start.session, t.id);
  assert.equal(input.step, 'input');
  assert.equal(input.input, 'text');
  assert.equal(input.route, 'handoff');
  assert.equal(input.intent, '상담사 연결');
  assert.equal(input.session, t.id);
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.code, 404);
  assert.equal(rejected.route, 'other');
  assert.ok(!lines.join('\n').includes('상담사 연결해 주세요') && !lines.join('\n').includes('안녕하세요'), '고객이 한 말은 로그에 없다');

  const denied = await app.inject({ method: 'GET', url: '/internal/metrics' });
  assert.equal(denied.statusCode, 401);
  const got = await app.inject({ method: 'GET', url: '/internal/metrics', headers: { 'x-internal-secret': SECRET } });
  assert.equal(got.statusCode, 200);
  const metrics = got.json();
  assert.equal(metrics.turns, 3);
  assert.equal(metrics.ok, 2);
  assert.equal(metrics.rejected, 1);
  assert.equal(metrics.byRoute.handoff.turns, 1);
});

test('호출 제한(429)에 걸린 턴도 센다', async () => {
  const { app } = await serve(undefined, new MemoryStore(), undefined, { rateLimit: { max: 1, windowMs: 60_000 } });
  await app.inject({ method: 'POST', url: '/v1/bots/b1/sessions' });
  const limited = await app.inject({ method: 'POST', url: '/v1/bots/b1/sessions' });
  assert.equal(limited.statusCode, 429);
  const metrics = (await app.inject({ method: 'GET', url: '/internal/metrics', headers: { 'x-internal-secret': SECRET } })).json();
  assert.equal(metrics.turns, 2);
  assert.equal(metrics.rejected, 1);
});
