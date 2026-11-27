// 계약 테스트 — 설계 서비스(botstudio-api)가 실제로 만든 스냅샷을 그대로 받아 대화할 수 있는지 본다.
// test/fixtures/snapshot-from-design-service.json 은 설계 서비스의 bot_releases 테이블에서 꺼낸 것이다(처음 데이터 상태).
// 설계 서비스가 스냅샷의 모양을 바꾸면 이 파일을 다시 꺼내 넣고, 여기서 깨지는지 본다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { snapshotErrors, type Snapshot } from '../src/snapshot.ts';
import { serve, talk } from './helpers.ts';

const fromDesignService = (): Snapshot => JSON.parse(readFileSync(new URL('./fixtures/snapshot-from-design-service.json', import.meta.url), 'utf8')) as Snapshot;

test('설계 서비스가 만든 스냅샷은 검사를 통과한다', () => {
  assert.deepEqual(snapshotErrors(fromDesignService()), []);
});

test('설계 서비스가 만든 스냅샷을 받아 그 릴리스로 대화한다', async () => {
  const snapshot = fromDesignService();
  const { app, put } = await serve(null);

  const received = await put(snapshot);
  const t = await talk(app, snapshot.botId);
  const started = await t.say('예약 변경할게요');

  assert.equal(received.statusCode, 200);
  assert.equal(t.release, snapshot.release);
  const form = started.messages.at(-1)!;
  assert.equal(form.type === 'form' && form.title, '회원 확인');
});

test('스냅샷에 없는 것(학습 전 예시 · 공개 전 시나리오)으로는 시나리오를 시작하지 않는다', async () => {
  const { app } = await serve(fromDesignService());
  const untrained = await talk(app), unpublished = await talk(app);

  const a = await untrained.say('예약 날짜 옮기고 싶어요');
  const b = await unpublished.say('판교점 대회의실 예약할래요');

  // 시나리오(입력 폼)도 되물음도 없다 — 인텐트로 알아듣지 못한 말은 지식 문서로 넘어가, 근거가 있으면 문서로 답한다
  for (const v of [a, b]) {
    assert.equal(v.wait, null);
    assert.ok(!v.messages.some((m) => m.type === 'form'));
  }
});

test('설계 서비스가 실은 지식 문서로 답하고 근거를 붙인다', async () => {
  const { app } = await serve(fromDesignService());
  const t = await talk(app);

  const answered = await t.say('취소 수수료 있어요?');

  const last = answered.messages.at(-1)!;
  assert.equal(last.type === 'bot' && last.source, '환불 규정 › 제2조 예약 변경 · 취소 수수료');
});

test('공개 전인 시나리오의 인텐트는 간편 답변으로 답하고, 감사 인사에는 인사로 답한다', async () => {
  const { app } = await serve(fromDesignService());
  const t = await talk(app);

  await t.say('환불받고 싶어요');
  const refund = t.botTexts().at(-1)!;
  await t.say('회의실 예약하고 싶어요');
  const booking = t.botTexts().at(-1)!;
  await t.say('고마워요');
  const thanks = t.botTexts().at(-1)!;

  assert.match(refund, /^예약 시작 24시간 전까지 취소하면 전액/, '「환불 요청」 시나리오는 공개 전이라 간편 답변이 나간다');
  assert.match(booking, /^새 예약은 이 챗봇에서 아직 받지 않아요/);
  assert.equal(thanks, '도움이 되었다니 다행이에요. 더 궁금한 점이 있으면 편하게 물어봐 주세요.');
  assert.equal(t.view().wait, null, '시나리오를 시작하지 않았다');
});
