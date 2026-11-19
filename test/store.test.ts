// 저장소 규칙 — 메모리 저장소는 늘 돌리고, RUNTIME_DB_HOST 가 있으면(컨테이너 안) MySQL 저장소에도 같은 것을 돌린다.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { readConfig } from '../src/config.ts';
import { newSession } from '../src/engine/engine.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { MysqlStore } from '../src/store/mysql.ts';
import { Conflict, type Store } from '../src/store/store.ts';
import { fixture } from './helpers.ts';

const stores: [string, () => Promise<Store>][] = [['메모리', async () => new MemoryStore()]];
if (process.env.RUNTIME_DB_HOST) stores.push(['MySQL', () => MysqlStore.open(readConfig({ ...process.env, INTERNAL_SECRET: 'x'.repeat(16) }).db)]);

for (const [name, open] of stores) {
  // 테스트끼리 섞이지 않게 봇 ID 를 매번 새로 만든다(MySQL 은 실제 DB 를 쓴다)
  const snapshotOf = (release: number) => ({ ...fixture(), botId: 't' + randomUUID().replaceAll('-', '').slice(0, 12), release });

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
    const id = randomUUID().replaceAll('-', '');
    await store.createSession({ id, botId: 'b1', release: 1, rev: 0, state: newSession('phone', 'live', {}) });
    const mine = (await store.session(id))!, theirs = (await store.session(id))!;
    mine.state.vars.who = '먼저';
    theirs.state.vars.who = '나중';

    await store.saveSession(mine);

    await assert.rejects(store.saveSession(theirs), Conflict);
    const saved = (await store.session(id))!;
    assert.equal(saved.state.vars.who, '먼저');
    assert.equal(saved.rev, 1);
    await store.close();
  });
}

test('없는 대화는 null 이다', async () => {
  assert.equal(await new MemoryStore().session('nope'), null);
});
