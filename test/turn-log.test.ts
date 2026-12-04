// 대화 한 턴의 구조화 로그(JSON 한 줄)와 지표(GET /internal/metrics)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { passMemberForm, SECRET, serve, talk } from './helpers.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { quantile, statusOf, turnRoute, TurnMetrics, TURN_ROUTES } from '../src/turn-log.ts';
import type { Snapshot } from '../src/snapshot.ts';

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
  assert.equal(s.total.turns, 5, '누적은 버린 턴까지 센다');
  assert.equal(s.total.byRoute.intent.turns, 2);
  assert.equal(s.total.since, '2026-12-04T00:00:00.000Z');
});

test('지표 — 기본 창 2,000 턴을 넘겨도 창 값은 그대로, 누적 값(total)은 창 밖까지 센다', () => {
  let now = Date.parse('2026-12-04T00:00:00Z');
  const m = new TurnMetrics(undefined, () => now++);
  // 2,500 턴: 앞 500 턴은 오류 · 지연 9,000ms(창 밖으로 밀려남), 뒤 2,000 턴은 정상
  for (let i = 0; i < 500; i++) m.record({ route: 'doc', status: 'error', ms: 9000, llmFailures: 1 });
  for (let i = 0; i < 2000; i++) m.record({ route: i % 2 ? 'intent' : 'none', status: i % 4 === 0 ? 'rejected' : 'ok', ms: 10 });
  const s = m.snapshot();
  assert.equal(s.window, 2000);
  assert.equal(s.turns, 2000, '창은 최근 2,000 턴');
  assert.equal(s.errors, 0);
  assert.equal(s.byRoute.doc.turns, 0, '창 밖 턴은 창 값에서 빠진다');
  assert.equal(s.latencyMs.max, 10);
  assert.equal(s.since, '2026-12-04T00:00:00.500Z');
  assert.deepEqual(s.total, {
    since: '2026-12-04T00:00:00.000Z', turns: 2500, ok: 1500, rejected: 500, errors: 500, errorRate: 20,
    llmFailures: 500, latencyMaxMs: 9000,
    byRoute: {
      ...Object.fromEntries(TURN_ROUTES.map((r) => [r, { turns: 0, errors: 0, errorRate: 0 }])),
      doc: { turns: 500, errors: 500, errorRate: 100 },
      intent: { turns: 1000, errors: 0, errorRate: 0 },
      none: { turns: 1000, errors: 0, errorRate: 0 },
    },
  });
});

test('지표 — 턴이 없으면 누적 값도 0', () => {
  const t = new TurnMetrics().snapshot().total;
  assert.equal(t.since, null);
  assert.equal(t.turns, 0);
  assert.equal(t.errorRate, 0);
  assert.deepEqual(Object.keys(t.byRoute), TURN_ROUTES);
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

test('route — 나누기를 거친 턴은 나누기 결과(평가와 같은 값), 아니면 일한 노드 종류 중 무거운 것', () => {
  assert.equal(turnRoute('doc', ['web', 'list'], null), 'doc', '나누기 결과가 먼저');
  assert.equal(turnRoute('intent', [], null), 'intent');
  assert.equal(turnRoute('other', ['message', 'web', 'list'], 'choice'), 'web');
  assert.equal(turnRoute('other', ['message', 'choice'], 'list'), 'list', '목록에서 고른 턴');
  assert.equal(turnRoute('other', ['tool', 'list'], 'form'), 'list');
  assert.equal(turnRoute('other', ['tool', 'message'], 'form'), 'tool');
  assert.equal(turnRoute('other', ['doc'], null), 'search', '시나리오 안 문서 검색 노드');
  assert.equal(turnRoute('other', [], 'form'), 'form', '폼 검증에 걸려 노드가 돌지 않은 턴');
  assert.equal(turnRoute('other', ['message', 'end'], 'choice'), 'choice');
  assert.equal(turnRoute('other', ['start', 'message'], null), 'flow');
  assert.equal(turnRoute('other', ['message'], 'confirm'), 'flow');
  assert.equal(turnRoute('other', [], null), 'other');
  assert.equal(turnRoute('other', [], null, true), 'start', '인트로만 보인 시작');
  assert.equal(turnRoute('other', ['start', 'message', 'web'], null, true), 'web', '시작 흐름에 웹 노드가 있으면 web');
});

test('대화 API 로그 · 지표의 route 가 노드 종류로 나뉜다 — 폼 → 목록 → 목록 고르기 → 보기', async () => {
  const lines: string[] = [];
  const snapshot = JSON.parse(readFileSync(new URL('./fixtures/snapshot-from-design-service.json', import.meta.url), 'utf8')) as Snapshot;
  const { app } = await serve(snapshot, new MemoryStore(), undefined, { logger: { level: 'info', stream: { write: (line: string) => { lines.push(line); } } } });
  const t = await talk(app);
  await t.say('환불받고 싶어요');
  assert.equal((await passMemberForm(t)).wait?.type, 'list');
  await t.send({ type: 'pick', index: 0 });
  await t.choose('그만둘게요');

  const turns = lines.map((l) => JSON.parse(l)).filter((l) => l.msg === 'turn').map((l) => l.turn);
  const routes = turns.map((x) => x.route);
  assert.equal(routes[0], 'start', '대화 시작(인트로)');
  assert.deepEqual(routes.slice(2, 4), ['form', 'form'], '인증번호 보내기 · 확인 — 노드는 돌지 않고 폼에 답한 턴');
  assert.ok(['intent', 'ask'].includes(routes[1]), '나누기를 거친 턴은 나누기 결과');
  assert.ok(routes.includes('list'), `폼을 내고 목록을 그린 턴 · 고른 턴 → list (${routes.join(' · ')})`);
  assert.equal(routes.at(-1), 'choice', '보기를 누른 턴');
  const listTurn = turns.find((x) => x.route === 'list');
  assert.ok(listTurn.nodes.includes('list'), '로그에 이번 턴의 노드 종류');

  const metrics = (await app.inject({ method: 'GET', url: '/internal/metrics', headers: { 'x-internal-secret': SECRET } })).json();
  assert.equal(metrics.byRoute.other.turns, 0, '「other」에 묶이던 턴이 노드 종류로 나뉜다');
  assert.equal(metrics.byRoute.choice.turns, 1);
  assert.equal(metrics.byRoute.list.turns, routes.filter((r) => r === 'list').length);
});
