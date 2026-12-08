// 저장소 규칙 — 메모리 저장소는 늘 돌리고, RUNTIME_DB_HOST 가 있으면(컨테이너 안) MySQL 저장소에도 같은 것을 돌린다.
// MySQL 은 같은 DB 안의 test_ 로 시작하는 테이블을 쓴다 — 실제 대화가 든 bot_releases · sessions 는 건드리지 않는다.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import mysql from 'mysql2/promise';
import { readConfig } from '../src/config.ts';
import { newSession } from '../src/engine/engine.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { MysqlStore, SCHEMA_VERSION } from '../src/store/mysql.ts';
import { Conflict, type Store } from '../src/store/store.ts';
import { fixture } from './helpers.ts';

const TEST_PREFIX = 'test_';
const HOUR = 3_600_000;
const mysqlConfig = () => readConfig({ ...process.env, INTERNAL_SECRET: 'x'.repeat(16) }).db;

interface Subject {
  name: string;
  open: () => Promise<Store>;
  /** 세션이 마지막으로 바뀐 때를 hours 시간 전으로 돌린다 */
  age: (store: Store, id: string, hours: number) => Promise<void>;
  /** 지금까지 넣은 벡터를 hours 시간 전에 넣은 것으로 돌린다 */
  ageVectors: (hours: number) => Promise<void>;
  /** AI 봇 만들기 실행 기록이 마지막으로 바뀐 때를 hours 시간 전으로 돌린다 */
  ageAiRun: (store: Store, id: string, hours: number) => Promise<void>;
}

/** 메모리 저장소는 시계를 바꿔 끼워 시간을 흘려 보낸다 */
let memoryClock = Date.now();
const memory: Subject = {
  name: '메모리',
  open: async () => new MemoryStore(() => memoryClock),
  age: async (store, id, hours) => {
    const record = (await store.session(id))!;
    memoryClock -= hours * HOUR;
    await store.saveSession(record); // 과거 시각으로 다시 저장한다
    memoryClock += hours * HOUR;
  },
  // 시계를 앞으로 돌리면 이미 넣은 벡터가 그만큼 오래된 것이 된다
  ageVectors: async (hours) => { memoryClock += hours * HOUR; },
  ageAiRun: async (store, id, hours) => {
    const record = (await store.aiRun(id))!;
    memoryClock -= hours * HOUR;
    await store.saveAiRun(record);
    memoryClock += hours * HOUR;
  },
};

const subjects: Subject[] = [memory];

if (process.env.RUNTIME_DB_HOST) {
  const pool = mysql.createPool({ ...mysqlConfig(), connectionLimit: 2 });
  subjects.push({
    name: 'MySQL',
    open: () => MysqlStore.open(mysqlConfig(), TEST_PREFIX),
    age: async (_store, id, hours) => {
      await pool.execute(`UPDATE ${TEST_PREFIX}sessions SET updated_at = NOW() - INTERVAL ? HOUR WHERE id = ?`, [hours, id]);
    },
    ageVectors: async (hours) => {
      await pool.execute(`UPDATE ${TEST_PREFIX}knowledge_vectors SET created_at = created_at - INTERVAL ? HOUR`, [hours]);
    },
    ageAiRun: async (_store, id, hours) => {
      await pool.execute(`UPDATE ${TEST_PREFIX}ai_builder_runs SET updated_at = NOW() - INTERVAL ? HOUR WHERE id = ?`, [hours, id]);
    },
  });
  // 테스트가 만든 것을 지운다(시험용 테이블이라 다른 데이터는 없다)
  after(async () => {
    await pool.query(`DELETE FROM ${TEST_PREFIX}sessions`);
    await pool.query(`DELETE FROM ${TEST_PREFIX}bot_releases`);
    await pool.query(`DELETE FROM ${TEST_PREFIX}knowledge_vectors`);
    await pool.query(`DELETE FROM ${TEST_PREFIX}daily_usage`);
    await pool.query(`DELETE FROM ${TEST_PREFIX}ai_builder_runs`);
    await pool.end();
  });

  test('MySQL 저장소: 스키마 단계를 끝까지 한 번씩만 실행하고, 다시 열어도 그대로다', async () => {
    const first = await MysqlStore.open(mysqlConfig(), TEST_PREFIX);
    const second = await MysqlStore.open(mysqlConfig(), TEST_PREFIX);
    const [rows] = await pool.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS steps, MAX(version) AS version FROM ${TEST_PREFIX}schema_migrations`);
    const [indexes] = await pool.query<mysql.RowDataPacket[]>(`SHOW INDEX FROM ${TEST_PREFIX}sessions WHERE Key_name = 'sessions_updated'`);

    assert.equal(Number(rows[0].steps), SCHEMA_VERSION);
    assert.equal(Number(rows[0].version), SCHEMA_VERSION);
    assert.equal(indexes.length, 1);
    const [pinned] = await pool.query<mysql.RowDataPacket[]>(`SHOW INDEX FROM ${TEST_PREFIX}sessions WHERE Key_name = 'sessions_bot_release'`);
    assert.equal(pinned.length, 2, '옛 릴리스 정리가 쓰는 (bot_id, release_no) 색인');
    await first.close();
    await second.close();
  });

  test('MySQL 저장소: 테이블 앞 이름에는 영문 소문자 · 숫자 · 밑줄만 쓸 수 있다', async () => {
    await assert.rejects(MysqlStore.open(mysqlConfig(), 'drop table;'), /테이블 앞 이름/);
  });
}

for (const { name, open, age, ageVectors } of subjects) {
  // 테스트끼리 섞이지 않게 봇 ID 를 매번 새로 만든다
  const snapshotOf = (release: number) => ({ ...fixture(), botId: 't' + randomUUID().replaceAll('-', '').slice(0, 12), release });
  const newRecord = (botId = 'b1') => ({ id: randomUUID().replaceAll('-', ''), botId, release: 1, rev: 0, state: newSession('phone', 'live', {}) });

  test(`${name} 저장소: 번호가 가장 큰 릴리스가 지금 것이다`, async () => {
    const store = await open();
    const first = snapshotOf(1), second = { ...first, release: 2, name: '두 번째' }, third = { ...first, release: 3, name: '세 번째' };

    await store.putRelease(first);
    const afterThird = await store.putRelease(third);
    const afterLateSecond = await store.putRelease(second);

    assert.equal(afterThird, 3);
    assert.equal(afterLateSecond, 3);
    assert.equal((await store.currentRelease(first.botId))!.name, '세 번째');
    assert.equal((await store.release(first.botId, 2))!.name, '두 번째');
    assert.equal(await store.release(first.botId, 9), null);
    assert.equal((await store.currentReleases()).find((s) => s.botId === first.botId)!.release, 3);
    await store.removeBot(first.botId);
    assert.equal(await store.currentRelease(first.botId), null);
    await store.close();
  });

  test(`${name} 저장소: 같은 릴리스를 다시 보내면 덮어쓴다`, async () => {
    const store = await open();
    const snapshot = snapshotOf(1);
    await store.putRelease(snapshot);

    await store.putRelease({ ...snapshot, name: '다시 보낸 것' });

    assert.equal((await store.currentRelease(snapshot.botId))!.name, '다시 보낸 것');
    await store.removeBot(snapshot.botId);
    await store.close();
  });

  test(`${name} 저장소: 옛 릴리스를 지울 때 최신 몇 개와 하던 대화의 릴리스는 남긴다`, async () => {
    const store = await open();
    const first = snapshotOf(1);
    for (const release of [1, 2, 3, 4, 5, 6]) await store.putRelease({ ...first, release });
    const other = snapshotOf(1);
    await store.putRelease(other);
    const ongoing = { ...newRecord(first.botId), release: 2 }; // 2번 릴리스로 하던 대화
    await store.createSession(ongoing);

    const removed = await store.removeOldReleases(first.botId, 3);

    assert.equal(removed, 2, '1 · 3번을 지웠다');
    const left = [];
    for (const release of [1, 2, 3, 4, 5, 6]) if (await store.release(first.botId, release)) left.push(release);
    assert.deepEqual(left, [2, 4, 5, 6], '최신 셋(4 · 5 · 6)과 하던 대화의 2번');
    assert.equal((await store.currentRelease(first.botId))!.release, 6);
    assert.notEqual(await store.release(other.botId, 1), null, '다른 봇의 릴리스는 건드리지 않는다');
    assert.equal(await store.removeOldReleases(first.botId, 3), 0, '다시 불러도 더 지우지 않는다');
    assert.equal(await store.removeOldReleases('없는봇', 3), 0);
    await store.removeBot(first.botId);
    await store.removeBot(other.botId);
    await store.close();
  });

  test(`${name} 저장소: 남은 릴리스 어디에도 없는 조각의 벡터만, 만든 지 오래된 것만 지운다`, async () => {
    const store = await open();
    const snapshot = snapshotOf(1);
    const usedHash = snapshot.knowledge!.chunks[0].hash;
    const goneHash = randomUUID().replaceAll('-', '').repeat(2), freshHash = randomUUID().replaceAll('-', '').repeat(2);
    const vector = new Float32Array([0.6, 0.8]);
    await store.putRelease(snapshot);
    await store.putVectors('m@2', [{ hash: usedHash, vector }, { hash: goneHash, vector }]);
    await ageVectors(2);
    await store.putVectors('m@2', [{ hash: freshHash, vector }]); // 막 임베딩했고 릴리스는 아직 저장 전

    const removed = await store.removeUnusedVectors(HOUR);

    assert.ok(removed >= 1);
    const left = await store.vectors('m@2', [usedHash, goneHash, freshHash]);
    assert.deepEqual([...left.keys()].sort(), [usedHash, freshHash].sort(), '쓰는 조각과 방금 넣은 것은 남는다');
    await store.removeBot(snapshot.botId);
    await store.close();
  });

  test(`${name} 저장소: 큰 릴리스 · 큰 대화 · 큰 만들기 기록도 최신 것 · 최근 목록을 읽는다(본문을 든 채 정렬하지 않음)`, async (t) => {
    const store = await open();
    t.after(() => store.close());
    // MySQL 의 정렬 버퍼 기본값(256KB)보다 큰 한 줄 — 본문째 정렬하면 「Out of sort memory」로 실패한다
    const big = '가'.repeat(400_000);
    const first = snapshotOf(1);
    for (const release of [1, 2, 3]) await store.putRelease({ ...first, release, name: `릴리스 ${release}`, intro: { ...first.intro, greeting: big } });
    assert.equal((await store.currentRelease(first.botId))!.name, '릴리스 3');

    const records = [newRecord(first.botId), newRecord(first.botId), newRecord(first.botId)];
    for (const record of records) { record.state.msgs.push({ who: 'me', text: big }); await store.createSession(record); }
    assert.equal((await store.recentSessions(first.botId, 2)).length, 2);

    for (const n of [1, 2, 3]) await store.createAiRun({ id: randomUUID().replaceAll('-', ''), botId: first.botId, status: 'ended', state: { prompt: `봇 ${n}`, waitingFor: null, log: big } });
    assert.equal((await store.recentAiRuns(first.botId, 2)).length, 2);
    await store.removeBot(first.botId);
  });

  test(`${name} 저장소: 최근 대화는 고객이 말한 것만, 최근에 바뀐 순으로, 시각과 함께 준다`, async () => {
    const store = await open();
    const botId = 't' + randomUUID().replaceAll('-', '').slice(0, 12);
    const quiet = newRecord(botId), older = newRecord(botId), newer = newRecord(botId), other = newRecord('t' + randomUUID().replaceAll('-', '').slice(0, 12));
    for (const record of [older, newer, other]) record.state.msgs.push({ who: 'me', text: '안녕하세요' });
    for (const record of [quiet, older, newer, other]) await store.createSession(record);
    await age(store, older.id, 5);

    const recent = await store.recentSessions(botId, 10);

    assert.deepEqual(recent.map((r) => r.id), [newer.id, older.id], '말하지 않은 대화와 다른 봇의 대화는 없다');
    assert.ok(recent[0].createdAt! > 0 && recent[0].updatedAt! >= recent[1].updatedAt!);
    assert.equal(recent[1].state.msgs[0].text, '안녕하세요');
    assert.equal((await store.recentSessions(botId, 1)).length, 1);
    assert.deepEqual((await store.recentSessions(botId, 10, Date.now() - HOUR)).map((r) => r.id), [newer.id], '기준 시각 뒤에 바뀐 대화만');
    assert.ok((await store.session(newer.id))!.createdAt! > 0, '대화 하나를 읽을 때도 시각을 준다');
    await store.close();
  });

  test(`${name} 저장소: 그린 결과(목록 카드 · 행)는 대화 하나를 읽을 때 함께 오고, 저장 · 다시 저장해도 그대로다`, async () => {
    const store = await open();
    const botId = 't' + randomUUID().replaceAll('-', '').slice(0, 12);
    const record = newRecord(botId);
    const list = { title: '고르기', layout: 'grid' as const, cols: 3, fold: 9, pick: 'next' as const, css: '[data-lst="l1"] .a { color: red }', scope: 'l1', cards: [[{ t: 'b', c: ['강남점'] }]], names: ['강남점'], links: [''] };
    record.state.msgs.push({ who: 'me', text: '지점' }, { who: 'list', flow: 'f', node: 'n', items: [{ name: '강남점', no: '1' }], chosen: null, done: false, list });
    await store.createSession(record);
    const read = (await store.session(record.id))!;
    assert.deepEqual(read.state.msgs[1].list, list);
    assert.deepEqual(read.state.msgs[1].items, [{ name: '강남점', no: '1' }]);
    read.state.msgs[1].chosen = 0;
    await store.saveSession(read);
    const again = (await store.session(record.id))!;
    assert.equal(again.state.msgs[1].chosen, 0);
    assert.deepEqual(again.state.msgs[1].list, list);
    const [recent] = await store.recentSessions(botId, 10);
    assert.equal(recent.state.msgs[1].who, 'list', '목록 · 통계용으로 읽을 때도 메시지는 그대로 있다(그린 결과는 저장소에 따라 빠질 수 있다)');
    await store.close();
  });

  test(`${name} 저장소: 같은 대화를 둘이 동시에 바꾸면 늦은 쪽을 거절한다`, async () => {
    const store = await open();
    const record = newRecord();
    await store.createSession(record);
    const mine = (await store.session(record.id))!, theirs = (await store.session(record.id))!;
    mine.state.vars.who = '먼저';
    theirs.state.vars.who = '나중';

    await store.saveSession(mine);

    await assert.rejects(store.saveSession(theirs), Conflict);
    const saved = (await store.session(record.id))!;
    assert.equal(saved.state.vars.who, '먼저');
    assert.equal(saved.rev, 1);
    await store.close();
  });

  test(`${name} 저장소: 정한 시간 동안 입력이 없던 대화만 지운다`, async () => {
    const store = await open();
    const idle = newRecord(), recent = newRecord(), justTouched = newRecord();
    for (const record of [idle, recent, justTouched]) await store.createSession(record);
    await age(store, idle.id, 30);
    await age(store, recent.id, 2);
    await age(store, justTouched.id, 30);
    await store.saveSession((await store.session(justTouched.id))!); // 오래됐지만 방금 입력이 들어온 대화

    const removed = await store.removeIdleSessions(24 * HOUR);

    assert.ok(removed >= 1);
    assert.equal(await store.session(idle.id), null);
    assert.notEqual(await store.session(recent.id), null);
    assert.notEqual(await store.session(justTouched.id), null);
    await store.close();
  });
}

for (const { name, open, ageAiRun } of subjects) {
  test(`${name} 저장소: AI 봇 만들기 실행 기록을 넣고 · 고치고 · 읽고, 오래된 것만 지운다`, async () => {
    const store = await open();
    const botId = `bot-ai-${randomUUID().slice(0, 8)}`;
    const id = () => randomUUID().replaceAll('-', '');
    const fresh = { id: id(), botId, status: 'running' as const, state: { prompt: '환불 봇', messages: [{ role: 'user', content: '환불 봇' }] } };
    const old = { id: id(), botId, status: 'ended' as const, state: { prompt: '예약 봇' } };
    await store.createAiRun(fresh);
    await store.createAiRun(old);

    // 계획을 보이고 확인을 기다리는 상태도 그대로 읽힌다
    await store.saveAiRun({ ...fresh, status: 'waiting', state: { ...fresh.state, waitingFor: 'confirm' } });
    assert.equal((await store.aiRun(fresh.id))!.status, 'waiting');
    await store.saveAiRun({ ...fresh, status: 'ended', state: { ...fresh.state, waitingFor: null, stop: { reason: 'done' } } });
    const read = (await store.aiRun(fresh.id))!;
    assert.equal(read.status, 'ended');
    assert.deepEqual(read.state.stop, { reason: 'done' });
    assert.ok(read.createdAt! > 0 && read.updatedAt! >= read.createdAt!);

    const list = await store.recentAiRuns(botId, 10);
    assert.deepEqual(list.map((r) => r.id).sort(), [fresh.id, old.id].sort());
    // 목록은 대화를 읽지 않고 요청 문장 · 기다리는 것만 싣는다
    assert.deepEqual(list.find((r) => r.id === fresh.id)!.state, { prompt: '환불 봇', waitingFor: null, phase: null, report: null });
    assert.deepEqual(list.find((r) => r.id === old.id)!.state, { prompt: '예약 봇', waitingFor: null, phase: null, report: null });
    // 옛 기록 읽기(settledRun)에 쓰는 단계 · 끝 보고 유무
    await store.saveAiRun({ ...old, status: 'waiting', state: { ...old.state, phase: 'building', waitingFor: 'reply', report: { summary: '끝' } } });
    assert.deepEqual((await store.recentAiRuns(botId, 10)).find((r) => r.id === old.id)!.state, { prompt: '예약 봇', waitingFor: 'reply', phase: 'building', report: true });

    await ageAiRun(store, old.id, 31 * 24);
    const removed = await store.removeOldAiRuns(30 * 24 * HOUR);
    assert.ok(removed >= 1);
    assert.equal(await store.aiRun(old.id), null);
    assert.notEqual(await store.aiRun(fresh.id), null);
    await store.close();
  });
}

test('없는 대화는 null 이다', async () => {
  assert.equal(await new MemoryStore().session('nope'), null);
});

for (const subject of subjects) {
  test(`${subject.name} 저장소: 임베딩 벡터를 hash · 모델로 넣고 꺼낸다 — 다른 모델의 벡터는 섞이지 않는다`, async () => {
    const store = await subject.open();
    const hash = randomUUID().replaceAll('-', '').padEnd(64, '0');
    const vector = Float32Array.from([0.6, -0.8, 0.125]);

    await store.putVectors('test-model@3', [{ hash, vector }]);
    await store.putVectors('test-model@3', [{ hash, vector: Float32Array.from([1, 0, 0]) }]);
    const found = await store.vectors('test-model@3', [hash, 'f'.repeat(64)]);
    const otherModel = await store.vectors('other@3', [hash]);

    assert.deepEqual([...found.keys()], [hash]);
    assert.deepEqual([...found.get(hash)!], [0.6000000238418579, -0.800000011920929, 0.125], '처음 넣은 것이 남는다');
    assert.equal(otherModel.size, 0);
    await store.close();
  });
}

for (const subject of subjects) {
  test(`${subject.name} 저장소: 하루 사용량은 상한까지만 늘고, 날짜 · 종류마다 따로 센다`, async () => {
    const store = await subject.open();
    const day = `2026-01-${String(10 + Math.floor(Math.random() * 18)).padStart(2, '0')}`;
    const kind = 'llm' + randomUUID().slice(0, 4);

    const takes = await Promise.all([1, 2, 3].map(() => store.takeDaily(day, kind, 2)));
    const unlimited = await store.takeDaily(day, kind + 'x', 0);

    assert.deepEqual(takes.map((t) => t.ok).sort(), [false, true, true], '동시에 와도 상한(2)을 넘지 않는다');
    assert.equal((await store.daily(day))[kind], 2);
    assert.deepEqual(unlimited, { ok: true, used: 1 }, '상한 0 은 제한 없이 센다');
    await store.close();
  });
}
