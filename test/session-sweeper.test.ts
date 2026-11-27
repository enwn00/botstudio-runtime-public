// 오래된 대화 세션 정리 — 지운 수를 알리고, 실패해도 서버를 멈추지 않는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sweepIdleSessions } from '../src/session-sweeper.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { serve, talk } from './helpers.ts';

const HOUR = 3_600_000;

const recorder = () => {
  const lines: string[] = [];
  return { lines, log: { info: (m: string) => lines.push('info ' + m), error: (m: string) => lines.push('error ' + m) } };
};

test('오래된 세션을 지우면 몇 개를 지웠는지 남기고, 지운 대화는 이어 갈 수 없다', async () => {
  let now = Date.now();
  const { app, store } = await serve(undefined, new MemoryStore(() => now));
  const old = await talk(app);
  now += 30 * HOUR;
  const fresh = await talk(app);
  const { lines, log } = recorder();

  const removed = await sweepIdleSessions(store, 24 * HOUR, log);
  const oldInput = await app.inject({ method: 'POST', url: `/v1/sessions/${old.id}/input`, payload: { type: 'text', text: '안녕하세요' } });
  await fresh.say('요금이 얼마예요');

  assert.equal(removed, 1);
  assert.deepEqual(lines, ['info 오래된 대화 세션 1개를 지웠습니다.']);
  assert.equal(oldInput.statusCode, 404);
  assert.match(fresh.botTexts().at(-1)!, /^회의실은 1시간에/);
  await app.close();
});

test('지울 것이 없으면 아무것도 남기지 않는다', async () => {
  const { lines, log } = recorder();

  assert.equal(await sweepIdleSessions(new MemoryStore(), 24 * HOUR, log), 0);
  assert.deepEqual(lines, []);
});

test('저장소가 실패해도 던지지 않고 오류를 남긴다', async () => {
  const broken = new MemoryStore();
  broken.removeIdleSessions = async () => { throw new Error('DB 연결 끊김'); };
  const { lines, log } = recorder();

  const removed = await sweepIdleSessions(broken, 24 * HOUR, log);

  assert.equal(removed, 0);
  assert.deepEqual(lines, ['error 오래된 대화 세션을 지우지 못했습니다: DB 연결 끊김']);
});
