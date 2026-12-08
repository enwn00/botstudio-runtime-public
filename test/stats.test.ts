// 봇 운영 통계(4-ST) — 엔진이 남기는 흐름 사건, 저장소의 요약 · 모으기, 기간 · 정의대로의 집계, 응답 계약 · 개인 정보.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import mysql from 'mysql2/promise';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { readConfig } from '../src/config.ts';
import { MAX_FLOW_EVENTS, newSession, type FlowEvent, type Session } from '../src/engine/engine.ts';
import { buildStats, botStatsSchema, kstDayIndex, parseRange, STATS_IDLE_MIN } from '../src/stats.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { MysqlStore } from '../src/store/mysql.ts';
import type { Snapshot } from '../src/snapshot.ts';
import type { Store } from '../src/store/store.ts';
import { outcomeOf } from '../src/conversation.ts';
import { SECRET, serve, talk } from './helpers.ts';

const MIN = 60_000;
const headers = { 'x-internal-secret': SECRET };
const eventsOf = async (store: Store, id: string): Promise<FlowEvent[]> => (await store.session(id))!.state.events ?? [];

/* ── 엔진이 남기는 흐름 사건 ── */

test('흐름 사건: 시나리오 시작 · 폼 [나가기](그만두는 말) · 그 뒤 끝 — 노드는 그만두기 전에 적는다', async () => {
  const { app, store } = await serve();
  const t = await talk(app);
  await t.say('예약 변경할게요');
  await t.say('그만할게요');

  assert.deepEqual(await eventsOf(store, t.id), [
    { flow: 'f_change', kind: 'in' },
    { flow: 'f_change', kind: 'stop', node: 'n3b', why: 'leave' },
    { flow: 'f_change', kind: 'done', node: 'n3l' },
  ]);
});

test('흐름 사건: 모듈 안 폼에서 다른 시나리오로 넘어가면 부른 시나리오 · 모듈 · 노드로 그만둠(switch)', async () => {
  const { app, store } = await serve();
  const t = await talk(app);
  await t.say('회의실 예약할게요');
  await t.say('예약 변경할게요');
  await t.say('네');

  assert.deepEqual(await eventsOf(store, t.id), [
    { flow: 'f_booking', kind: 'in' },
    { flow: 'f_booking', kind: 'stop', node: 'v2', module: 'f_verify', why: 'switch' },
    { flow: 'f_change', kind: 'in' },
  ]);
});

test('흐름 사건: 상담사 연결 노드가 연결됨으로 나가면 handoff', async () => {
  const { app, store } = await serve();
  const t = await talk(app);
  await t.say('상담사 연결해 주세요');

  const events = await eventsOf(store, t.id);
  assert.deepEqual(events.slice(0, 2), [{ flow: 'f_handoff', kind: 'in' }, { flow: 'f_handoff', kind: 'handoff', node: 'n52' }]);
});

test('결과: 그만두는 말로 단계를 멈춘 채 끝난 대화는 못 알아들음이 아니라 그만둠 — 그 뒤 못 알아들은 말을 하면 못 알아들음', async () => {
  const { app, store } = await serve(JSON.parse(readFileSync(new URL('./fixtures/snapshot-from-design-service.json', import.meta.url), 'utf8')) as Snapshot);
  const t = await talk(app);
  await t.say('지점 둘러보고 싶어요');
  assert.equal((await store.session(t.id))!.state.wait?.type, 'list');
  await t.say('그만할게요');

  const stopped = (await store.session(t.id))!.state;
  assert.equal(stopped.wait, null);
  assert.equal(outcomeOf(stopped), 'stopped');
  assert.deepEqual((await eventsOf(store, t.id)).at(-1), { flow: stopped.events![0].flow, kind: 'stop', node: stopped.events!.at(-1)!.node, why: 'leave' });

  await t.say('ㅁㄴㅇㄹ 쿠쿠루삥뽕');
  assert.equal(outcomeOf((await store.session(t.id))!.state), 'missed');
});

test('흐름 사건: 대화당 50줄까지만 남기고 넘는 것은 버린다', async () => {
  const { app, store } = await serve();
  const t = await talk(app);
  for (let i = 0; i < 20; i++) { await t.say('예약 변경할게요'); await t.say('그만할게요'); }

  const events = await eventsOf(store, t.id);
  assert.equal(events.length, MAX_FLOW_EVENTS);
  assert.equal(MAX_FLOW_EVENTS, 50);
});

test('미리보기(관리자 테스트 창) 대화는 통계에 남지 않는다', async () => {
  const { app, store } = await serve();
  const draft = (await store.currentRelease('b1'))!;
  const started = await app.inject({ method: 'POST', url: '/internal/preview/sessions', headers, payload: { snapshot: draft } });
  const id = (started.json() as { sessionId: string }).sessionId;
  await app.inject({ method: 'POST', url: `/internal/preview/sessions/${id}/input`, headers, payload: { type: 'text', text: '예약 변경할게요' } });
  const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);

  const stats = (await app.inject({ method: 'GET', url: `/internal/bots/b1/stats?from=${today}&to=${today}`, headers })).json();

  assert.equal(stats.totals.sessions, 0);
  assert.deepEqual(stats.flows, []);
});

/* ── 저장소 모으기 + 정의대로의 집계 ── */

/** 결과가 정해진 대화 상태를 만든다 — 고객 입력 turns 번 */
function stateOf(outcome: 'done' | 'doc' | 'answered' | 'handoff' | 'waiting' | 'stopped' | 'missed' | 'limited', turns = 1, events: FlowEvent[] = [], wait?: { flow: string; node: string; module?: string }): Session {
  const s = newSession('phone', 'live', {});
  for (let i = 0; i < turns; i++) s.msgs.push({ who: 'me', text: '010-1234-5678 고객 말' });
  if (outcome === 'done') Object.assign(s, { ended: true, endedIn: '일반' });
  if (outcome === 'handoff') Object.assign(s, { ended: true, handedOff: true });
  if (outcome === 'doc') s.msgs.push({ who: 'bot', text: '문서 답', srcs: ['안내.md'] });
  if (outcome === 'answered') s.msgs.push({ who: 'bot', text: '간편', via: '간편 답변 · 영업시간' });
  if (outcome === 'stopped') s.msgs.push({ who: 'bot', text: '멈췄어요', via: '그만두는 말 · 하던 단계 멈춤' });
  if (outcome === 'limited') s.msgs.push({ who: 'bot', text: '상한', via: '문서 · 언어 모델 상한' });
  if (outcome === 'waiting') {
    const at = wait ?? { flow: 'f1', node: 'n1' };
    s.wait = { type: 'form', flow: at.module ?? at.flow, node: at.node, m: 0 };
    if (at.module) s.stack = [{ flow: at.flow, node: 'call' }];
  }
  s.events = events;
  return s;
}

/** age: 대화가 마지막으로 바뀐 때를 2시간 전으로 돌린다(MySQL 은 DB 시계로 지운다. 메모리는 시험의 시계가 이미 흘러 있다) */
interface Subject { name: string; open: (now: () => number) => Promise<Store>; age: (id: string) => Promise<void> }
const subjects: Subject[] = [{ name: '메모리', open: async (now) => new MemoryStore(now), age: async () => {} }];

const PREFIX = 'test_st_';
if (process.env.RUNTIME_DB_HOST) {
  const config = () => readConfig({ ...process.env, INTERNAL_SECRET: 'x'.repeat(16) }).db;
  const pool = mysql.createPool({ ...config(), connectionLimit: 2 });
  /** MySQL 은 DB 시계로 시각을 적으므로, 저장한 뒤 시각을 고쳐 넣는다(now 로 받은 시각) */
  subjects.push({
    name: 'MySQL',
    open: async (now) => {
      const store = await MysqlStore.open(config(), PREFIX);
      const stamp = async (id: string) => {
        const s = Math.floor(now() / 1000);
        await pool.execute(`UPDATE ${PREFIX}session_facts SET started_s = IF(started_s > ?, ?, started_s), last_s = ? WHERE session_id = ?`, [s, s, s, id]);
        await pool.execute(`UPDATE ${PREFIX}session_flow_events e JOIN ${PREFIX}session_facts f ON f.session_id = e.session_id SET e.started_s = f.started_s WHERE e.session_id = ?`, [id]);
      };
      return new Proxy(store, {
        get(target, prop, receiver) {
          const v = Reflect.get(target, prop, receiver);
          if (prop === 'createSession' || prop === 'saveSession') return async (r: { id: string }) => { await v.call(target, r); await stamp(r.id); };
          return typeof v === 'function' ? v.bind(target) : v;
        },
      });
    },
    age: async (id) => { await pool.execute(`UPDATE ${PREFIX}sessions SET updated_at = NOW() - INTERVAL 2 HOUR WHERE id = ?`, [id]); },
  });
  after(async () => {
    for (const t of ['sessions', 'session_facts', 'session_flow_events', 'bot_releases']) await pool.query(`DELETE FROM ${PREFIX}${t}`).catch(() => {});
    await pool.end();
  });

  test('MySQL: 요약 채우기 단계가 이미 있는 대화로 session_facts 를 만든다(사건은 채우지 않음)', async (t) => {
    const store = await MysqlStore.open(config(), PREFIX);
    t.after(() => store.close());
    const botId = 'bf' + randomUUID().slice(0, 8);
    const id = randomUUID().replaceAll('-', '');
    await store.createSession({ id, botId, release: 1, rev: 0, state: stateOf('waiting', 2, [{ flow: 'f1', kind: 'in' }], { flow: 'f1', node: 'n9' }) });
    // 4-ST 전의 DB 처럼 — 요약 · 사건을 비우고 채우기 단계를 다시 돌린다
    await pool.query(`DELETE FROM ${PREFIX}session_facts`);
    await pool.query(`DELETE FROM ${PREFIX}session_flow_events`);
    await pool.query(`DELETE FROM ${PREFIX}schema_migrations WHERE version >= 11`);
    await (await MysqlStore.open(config(), PREFIX)).close();

    const [facts] = await pool.query<mysql.RowDataPacket[]>(`SELECT bot_id, turns, outcome, wait_flow, wait_node, wait_module FROM ${PREFIX}session_facts WHERE session_id = ?`, [id]);
    const [events] = await pool.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS n FROM ${PREFIX}session_flow_events WHERE session_id = ?`, [id]);
    assert.deepEqual({ ...facts[0] }, { bot_id: botId, turns: 2, outcome: 'waiting', wait_flow: 'f1', wait_node: 'n9', wait_module: null });
    assert.equal(Number(events[0].n), 0);
  });

  test('MySQL: 다시 적기 단계가 「못 알아들음」으로 적힌 요약 중 그만두는 말로 멈춘 대화만 「그만둠」으로 고친다', async (t) => {
    const store = await MysqlStore.open(config(), PREFIX);
    t.after(() => store.close());
    const botId = 'rs' + randomUUID().slice(0, 8);
    const ids = { stopped: randomUUID().replaceAll('-', ''), missed: randomUUID().replaceAll('-', '') };
    await store.createSession({ id: ids.stopped, botId, release: 1, rev: 0, state: stateOf('stopped') });
    await store.createSession({ id: ids.missed, botId, release: 1, rev: 0, state: stateOf('missed') });
    // 고치기 전의 DB 처럼 — 둘 다 못 알아들음으로 적혀 있고 다시 적기 단계는 아직
    await pool.query(`UPDATE ${PREFIX}session_facts SET outcome = 'missed' WHERE bot_id = ?`, [botId]);
    await pool.query(`DELETE FROM ${PREFIX}schema_migrations WHERE version = 12`);
    await (await MysqlStore.open(config(), PREFIX)).close();

    const [facts] = await pool.query<mysql.RowDataPacket[]>(`SELECT session_id, outcome FROM ${PREFIX}session_facts WHERE bot_id = ?`, [botId]);
    assert.deepEqual(Object.fromEntries(facts.map((r) => [r.session_id, r.outcome])), { [ids.stopped]: 'stopped', [ids.missed]: 'missed' });
  });
}

// 2026-12-02 00:00 한국 시간 = 2026-12-01T15:00:00Z
const DEC2 = Date.parse('2026-12-01T15:00:00Z');

for (const { name, open, age } of subjects) {
  test(`${name}: 결과 · 날짜 · 시나리오별로 2절 정의대로 센다(30분 경계 · 한국 자정 · 입력 0 제외 · 빈 날 0)`, async (t) => {
    let clock = DEC2 - 1000; // 12/01 23:59:59 한국 시간
    const store = await open(() => clock);
    t.after(() => store.close());
    const botId = 'st' + randomUUID().replaceAll('-', '').slice(0, 10);
    const put = async (state: Session) => { const id = randomUUID().replaceAll('-', ''); await store.createSession({ id, botId, release: 1, rev: 0, state }); return id; };

    await put(stateOf('done', 1, [{ flow: 'fA', kind: 'in' }, { flow: 'fA', kind: 'done', node: 'end1' }])); // 12/01
    clock = DEC2; // 12/02 00:00
    await put(stateOf('doc'));
    await put(stateOf('answered'));
    await put(stateOf('handoff', 1, [{ flow: 'fB', kind: 'in' }, { flow: 'fB', kind: 'handoff', node: 'h1' }]));
    await put(stateOf('missed'));
    await put(stateOf('limited'));
    await put(stateOf('missed', 0)); // 채팅창만 열고 말이 없음 — 빼야 함
    await put(stateOf('waiting', 1, [{ flow: 'fA', kind: 'in' }, { flow: 'fA', kind: 'stop', node: 'form1', why: 'switch' }, { flow: 'fB', kind: 'in' }], { flow: 'fB', node: 'n5', module: 'mod1' }));
    clock = DEC2 + 2 * 60 * MIN; // 같은 날 02:00
    await put(stateOf('waiting', 1, [{ flow: 'fA', kind: 'in' }, { flow: 'fA', kind: 'in' }], { flow: 'fA', node: 'form1' }));
    const now = clock + STATS_IDLE_MIN * MIN - 1000; // 마지막 대화는 29분 59초 — 진행 중

    const range = parseRange('2026-12-01', '2026-12-03', Date.parse('2026-12-03T05:00:00Z')) as Exclude<ReturnType<typeof parseRange>, string>;
    const stats = buildStats(botId, range, await store.statsRows(botId, range.fromMs, range.toMs, now - STATS_IDLE_MIN * MIN), null, now);

    assert.deepEqual(stats.totals, { sessions: 8, inProgress: 1, done: 1, doc: 1, answered: 1, handoff: 1, waiting: 1, stopped: 0, missed: 1, limited: 1, stops: 1 });
    // 분모 = 8 − 진행 중 1 = 7
    assert.deepEqual(stats.rates, { solved: 0.4286, handoff: 0.1429, dropped: 0.1429, missed: 0.1429 });
    assert.deepEqual(stats.daily, [
      { date: '2026-12-01', sessions: 1, solved: 1, handoff: 0, dropped: 0, missed: 0, other: 0 },
      { date: '2026-12-02', sessions: 7, solved: 2, handoff: 1, dropped: 1, missed: 1, other: 2 },
      { date: '2026-12-03', sessions: 0, solved: 0, handoff: 0, dropped: 0, missed: 0, other: 0 },
    ]);
    assert.deepEqual(stats.flows, [
      { flowId: 'fA', entered: 3, done: 1, handoff: 0, dropped: 0, stops: 1, nodes: [{ nodeId: 'form1', moduleId: null, dropped: 0, stops: 1 }] },
      { flowId: 'fB', entered: 2, done: 0, handoff: 1, dropped: 1, stops: 0, nodes: [{ nodeId: 'n5', moduleId: 'mod1', dropped: 1, stops: 0 }] },
    ]);

    // 30분이 지나면 진행 중이던 대화도 멈춤
    const later = clock + STATS_IDLE_MIN * MIN + 1000;
    const after30 = buildStats(botId, range, await store.statsRows(botId, range.fromMs, range.toMs, later - STATS_IDLE_MIN * MIN), null, later);
    assert.equal(after30.totals.inProgress, 0);
    assert.equal(after30.totals.waiting, 2);
    assert.equal(after30.flows[0].dropped, 1);

    // 12/02 하루만 — 12/01 23:59:59 에 시작한 대화는 빠진다
    const one = parseRange('2026-12-02', '2026-12-02', Date.parse('2026-12-03T05:00:00Z')) as Exclude<ReturnType<typeof parseRange>, string>;
    assert.equal(buildStats(botId, one, await store.statsRows(botId, one.fromMs, one.toMs, now), null, now).totals.sessions, 7);

    // 봇을 내리면 요약 · 사건도 지운다
    await store.removeBot(botId);
    assert.deepEqual(await store.statsRows(botId, range.fromMs, range.toMs, now), { outcomes: [], drops: [], events: [] });
  });

  test(`${name}: 흐름 사건이 없는 대화(사건 기록 전)의 멈춤은 시나리오별 멈춤에 넣지 않는다 — 결과 합계에는 넣는다`, async (t) => {
    const clock = DEC2;
    const store = await open(() => clock);
    t.after(() => store.close());
    const botId = 'st' + randomUUID().replaceAll('-', '').slice(0, 10);
    const put = async (state: Session) => { await store.createSession({ id: randomUUID().replaceAll('-', ''), botId, release: 1, rev: 0, state }); };
    await put(stateOf('waiting', 1, [{ flow: 'fA', kind: 'in' }], { flow: 'fA', node: 'form1' })); // 사건 있음
    await put(stateOf('waiting', 1, [], { flow: 'fA', node: 'form1' })); // 옛 대화 — 사건 없음
    await put(stateOf('waiting', 1, [{ flow: 'fB', kind: 'in' }], { flow: 'fA', node: 'form2' })); // 다른 흐름에 들어간 사건뿐
    const now = clock + STATS_IDLE_MIN * MIN + 1000;
    const range = parseRange('2026-12-02', '2026-12-02', DEC2 + 86_400_000) as Exclude<ReturnType<typeof parseRange>, string>;

    const stats = buildStats(botId, range, await store.statsRows(botId, range.fromMs, range.toMs, now - STATS_IDLE_MIN * MIN), null, now);

    assert.equal(stats.totals.waiting, 3);
    assert.deepEqual(stats.flows.find((f) => f.flowId === 'fA'), { flowId: 'fA', entered: 1, done: 0, handoff: 0, dropped: 1, stops: 0, nodes: [{ nodeId: 'form1', moduleId: null, dropped: 1, stops: 0 }] });
  });

  test(`${name}: 그만두는 말로 멈춘 채 끝난 대화는 stopped 로 세고 못 알아들음에서 뺀다(날짜별로는 그 밖)`, async (t) => {
    const clock = DEC2;
    const store = await open(() => clock);
    t.after(() => store.close());
    const botId = 'st' + randomUUID().replaceAll('-', '').slice(0, 10);
    const put = async (state: Session) => { await store.createSession({ id: randomUUID().replaceAll('-', ''), botId, release: 1, rev: 0, state }); };
    await put(stateOf('stopped', 2, [{ flow: 'fA', kind: 'in' }, { flow: 'fA', kind: 'stop', node: 'list1', why: 'leave' }]));
    await put(stateOf('missed'));
    const now = clock + MIN;
    const range = parseRange('2026-12-02', '2026-12-02', DEC2 + 86_400_000) as Exclude<ReturnType<typeof parseRange>, string>;

    const stats = buildStats(botId, range, await store.statsRows(botId, range.fromMs, range.toMs, now - STATS_IDLE_MIN * MIN), null, now);

    assert.deepEqual(stats.totals, { sessions: 2, inProgress: 0, done: 0, doc: 0, answered: 0, handoff: 0, waiting: 0, stopped: 1, missed: 1, limited: 0, stops: 1 });
    assert.deepEqual(stats.rates, { solved: 0, handoff: 0, dropped: 0, missed: 0.5 });
    assert.deepEqual(stats.daily, [{ date: '2026-12-02', sessions: 2, solved: 0, handoff: 0, dropped: 0, missed: 1, other: 1 }]);
  });

/*ST3-BEGIN*/
  test(`${name}: 상담사로 넘긴 대화의 끝은 그 흐름의 완료로 세지 않는다 — 앞서 끝낸 다른 흐름의 완료는 센다`, async (t) => {
    const clock = DEC2;
    const store = await open(() => clock);
    t.after(() => store.close());
    const botId = 'st' + randomUUID().replaceAll('-', '').slice(0, 10);
    const put = async (state: Session) => { await store.createSession({ id: randomUUID().replaceAll('-', ''), botId, release: 1, rev: 0, state }); };
    // 상담사 연결 노드의 「연결됨」 출구가 비어 흐름이 끝남 — handoff 뒤에 done 이 남는다
    await put(stateOf('handoff', 1, [{ flow: 'fH', kind: 'in' }, { flow: 'fH', kind: 'handoff', node: 'h1' }, { flow: 'fH', kind: 'done', node: 'h1' }]));
    await put(stateOf('handoff', 2, [{ flow: 'fA', kind: 'in' }, { flow: 'fA', kind: 'done', node: 'end1' }, { flow: 'fH', kind: 'in' }, { flow: 'fH', kind: 'handoff', node: 'h1' }, { flow: 'fH', kind: 'done', node: 'h1' }]));
    const now = clock + MIN;
    const range = parseRange('2026-12-02', '2026-12-02', DEC2 + 86_400_000) as Exclude<ReturnType<typeof parseRange>, string>;

    const stats = buildStats(botId, range, await store.statsRows(botId, range.fromMs, range.toMs, now - STATS_IDLE_MIN * MIN), null, now);

    assert.equal(stats.totals.handoff, 2);
    assert.deepEqual(stats.flows, [
      { flowId: 'fH', entered: 2, done: 0, handoff: 2, dropped: 0, stops: 0, nodes: [] },
      { flowId: 'fA', entered: 1, done: 1, handoff: 0, dropped: 0, stops: 0, nodes: [] },
    ]);
  });
/*ST3-END*/

  test(`${name}: 마지막 입력 때는 고객 입력 수가 바뀔 때만 옮기고, 오래된 대화를 지워도 요약은 남는다`, async (t) => {
    let clock = DEC2;
    const store = await open(() => clock);
    t.after(() => store.close());
    const botId = 'st' + randomUUID().replaceAll('-', '').slice(0, 10);
    const id = randomUUID().replaceAll('-', '');
    await store.createSession({ id, botId, release: 1, rev: 0, state: stateOf('waiting', 1) });
    clock += 10 * MIN;
    const saved = (await store.session(id))!;
    await store.saveSession(saved); // 입력 없이 다시 저장(본인인증 창 등)
    clock += 25 * MIN;
    const range = parseRange('2026-12-02', '2026-12-02', DEC2 + 86_400_000) as Exclude<ReturnType<typeof parseRange>, string>;
    // 첫 입력 뒤 35분 — 입력 없이 저장한 것은 마지막 입력으로 치지 않으므로 멈춤
    const rows = await store.statsRows(botId, range.fromMs, range.toMs, clock - STATS_IDLE_MIN * MIN);
    if (name === '메모리') assert.deepEqual(rows.outcomes, [{ day: kstDayIndex(DEC2), outcome: 'waiting', stalled: true, n: 1 }]);
    await age(id);
    assert.equal(await store.removeIdleSessions(20 * MIN), 1);
    assert.equal((await store.statsRows(botId, range.fromMs, range.toMs, clock)).outcomes.length, 1);
  });
}

/* ── 응답 계약 · 기간 검사 · 개인 정보 ── */

test('GET /internal/bots/:botId/stats — 실제 응답이 계약(스키마)과 맞고, 고객 말 · 대화 id 가 없다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('예약 변경할게요');
  await t.say('제 번호는 010-1234-5678 이고 그만할게요');
  const t2 = await talk(app);
  await t2.say('회의실 예약할게요');
  const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);

  const res = await app.inject({ method: 'GET', url: `/internal/bots/b1/stats?from=${today}&to=${today}`, headers });

  assert.equal(res.statusCode, 200);
  const validate = new Ajv2020({ strict: false, allErrors: true }).compile(botStatsSchema);
  assert.ok(validate(res.json()), JSON.stringify(validate.errors));
  const body = res.body;
  for (const leak of [t.id, t2.id, '010', '1234', '5678', '예약 변경할게요', '회의실', '그만할게요']) assert.ok(!body.includes(leak), `응답에 ${leak} 가 있다`);
  const stats = res.json();
  assert.equal(stats.totals.sessions, 2);
  assert.deepEqual(stats.flows.map((f: { flowId: string; entered: number }) => [f.flowId, f.entered]), [['f_booking', 1], ['f_change', 1]]);
});

test('통계 기간 검사 — 꼴 · 순서 · 미래 · 90일을 어기면 422, 비밀이 없으면 401', async () => {
  const { app } = await serve();
  const get = (q: string, h: Record<string, string> = headers) => app.inject({ method: 'GET', url: `/internal/bots/b1/stats${q}`, headers: h });
  const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 9 * 3_600_000 + 86_400_000).toISOString().slice(0, 10);

  for (const q of ['', '?from=2026-12-01', '?from=2026-13-01&to=2026-12-02', '?from=2026-12-05&to=2026-12-01', `?from=${today}&to=${tomorrow}`, '?from=2026-08-01&to=2026-10-30']) {
    const res = await get(q);
    assert.equal(res.statusCode, 422, q);
    assert.ok(res.json().message, q);
  }
  assert.equal((await get('?from=2026-08-01&to=2026-10-29')).statusCode, 200, '90일은 받는다');
  assert.equal((await get(`?from=${today}&to=${today}`, {})).statusCode, 401);
});

test('흐름 사건을 남기기 시작한 날이 기간 안이면 flowsSince 로 알린다', () => {
  const range = parseRange('2026-12-01', '2026-12-07', Date.parse('2026-12-08T00:00:00Z')) as Exclude<ReturnType<typeof parseRange>, string>;
  const empty = { outcomes: [], drops: [], events: [] };
  assert.equal(buildStats('b', range, empty, DEC2 + 3600_000).flowsSince, '2026-12-02');
  assert.equal(buildStats('b', range, empty, range.fromMs - 1).flowsSince, null);
  assert.equal(buildStats('b', range, empty, null).flowsSince, null);
  assert.deepEqual(buildStats('b', range, empty, null).rates, { solved: null, handoff: null, dropped: null, missed: null });
});
