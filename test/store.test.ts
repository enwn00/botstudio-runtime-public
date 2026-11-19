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
const mysqlConfig = () => readConfig({ ...process.env, INTERNAL_SECRET: 'x'.repeat(16) }).db;

const stores: [string, () => Promise<Store>][] = [['메모리', async () => new MemoryStore()]];

if (process.env.RUNTIME_DB_HOST) {
  const pool = mysql.createPool({ ...mysqlConfig(), connectionLimit: 2 });
  stores.push(['MySQL', () => MysqlStore.open(mysqlConfig(), TEST_PREFIX)]);
  // 테스트가 만든 것을 지운다(시험용 테이블이라 다른 데이터는 없다)
  after(async () => {
    await pool.query(`DELETE FROM ${TEST_PREFIX}sessions`);
    await pool.query(`DELETE FROM ${TEST_PREFIX}bot_releases`);
    await pool.end();
  });

  test('MySQL 저장소: 스키마 단계를 끝까지 한 번씩만 실행하고, 다시 열어도 그대로다', async () => {
    const first = await MysqlStore.open(mysqlConfig(), TEST_PREFIX);
    const second = await MysqlStore.open(mysqlConfig(), TEST_PREFIX);
    const [rows] = await pool.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS steps, MAX(version) AS version FROM ${TEST_PREFIX}schema_migrations`);

    assert.equal(Number(rows[0].steps), SCHEMA_VERSION);
    assert.equal(Number(rows[0].version), SCHEMA_VERSION);
    await first.close();
    await second.close();
  });

  test('MySQL 저장소: 테이블 앞 이름에는 영문 소문자 · 숫자 · 밑줄만 쓸 수 있다', async () => {
    await assert.rejects(MysqlStore.open(mysqlConfig(), 'drop table;'), /테이블 앞 이름/);
  });
}

for (const [name, open] of stores) {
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
}

test('없는 대화는 null 이다', async () => {
  assert.equal(await new MemoryStore().session('nope'), null);
});
