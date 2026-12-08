// 봇 얼굴 표정 — 답하지 못한 말에만 miss 가 붙어 화면이 「못 찾음」 표정을 그린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryStore } from '../src/store/memory.ts';
import { fixture, serve, talk, testKnowledge } from './helpers.ts';

type View = ReturnType<Awaited<ReturnType<typeof talk>>['view']>;
const lastBot = (v: View) => v.messages.filter((m) => m.type === 'bot').at(-1) as { text: string; miss?: true; source?: string };

test('되물음에 아니라고 해 답하지 못한 말에는 miss 가 붙는다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('시간 좀 바꿀 수 있을까요');
  assert.equal(lastBot(t.view()).miss, undefined, '되묻는 말은 못 찾은 말이 아니다');

  await t.choose('아니에요');

  assert.equal(lastBot(t.view()).miss, true);
});

test('문서로 답한 말에는 miss 가 없고 근거가 붙는다 — 앞 턴의 miss 가 넘어오지 않는다', async () => {
  const { app } = await serve(fixture(), undefined, testKnowledge(new MemoryStore()));
  const t = await talk(app);
  await t.say('우리 집 고양이 이름 지어 줘');
  assert.equal(lastBot(t.view()).miss, true);

  await t.say('주차 몇 시간 무료예요?');

  const m = lastBot(t.view());
  assert.ok(m.source, '문서 근거가 있다');
  assert.equal(m.miss, undefined);
});
