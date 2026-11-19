// 추론(낱말 단위) 테스트 — 관계없는 말을 알아듣지 않는지, 같은 말의 활용은 알아듣는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scoreIntents, tokens, wordSim } from '../src/engine/nlu.ts';
import { toBot } from '../src/snapshot.ts';
import { fixture, serve, talk } from './helpers.ts';

test('첫 글자와 둘째 글자의 첫소리만 같은 낱말은 다른 말이다', () => {
  assert.equal(wordSim('가구', '가격'), 0);
  assert.equal(wordSim('가게', '가격'), 0);
  assert.equal(wordSim('가가가', '가격'), 0);
});

test('같은 말의 활용은 닮은 말로 본다', () => {
  assert.equal(wordSim('바꿀', '바꾸'), 0.7);
  assert.equal(wordSim('바꿔', '바꾸'), 0.7, 'ㅜ → ㅝ');
  assert.equal(wordSim('알려', '알리'), 0.7, 'ㅣ → ㅕ');
  assert.equal(wordSim('예약한', '예약'), 0.85);
});

test('엔터티를 지우고 남은 조사는 낱말로 세지 않는다', () => {
  const bot = toBot(fixture());

  assert.deepEqual(tokens('강남점 대회의실 내일 오후 2시에 예약하고 싶어요', bot.entities), ['예약']);
});

test('확신도가 같으면 발화의 엔터티를 슬롯으로 더 많이 받는 인텐트가 먼저다', () => {
  const bot = toBot(fixture());

  const [first, second] = scoreIntents('8인실 예약 돼요?', bot.intents, bot.entities);

  assert.equal(first.conf, second.conf);
  assert.equal(first.intent.name, '회의실 예약');
});

test('관계없는 말은 간편 답변으로 답하지 않고 모른다고 안내한다', async () => {
  for (const said of ['가구 있어요?', '가게 있어요?', '가가가가']) {
    const { app } = await serve();
    const t = await talk(app);

    await t.say(said);

    assert.equal(t.botTexts().at(-1), '잘 이해하지 못했어요. 「상담사」라고 하시면 연결해 드려요.', `「${said}」`);
  }
});

test('지점 · 회의실 · 날짜 · 시간을 말하며 예약하겠다고 하면 예약 변경이 아니라 회의실 예약으로 알아듣는다', async () => {
  const { app, store } = await serve();
  const t = await talk(app);

  const started = await t.say('강남점 대회의실 내일 오후 2시에 예약하고 싶어요');

  assert.notEqual(started.wait?.type, 'confirm');
  const vars = (await store.session(t.id))!.state.vars;
  assert.deepEqual([vars.branch, vars.room_type, vars.want_date, vars.want_time], ['강남점', '대회의실', '내일', '오후 2시']);
});
