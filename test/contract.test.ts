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

test('스냅샷에 없는 것(학습 전 예시 · 공개 전 시나리오)은 알아듣지 못한다', async () => {
  const { app } = await serve(fromDesignService());
  const untrained = await talk(app), unpublished = await talk(app);

  await untrained.say('예약 날짜 옮기고 싶어요');
  await unpublished.say('판교점 대회의실 예약할래요');

  assert.equal(untrained.botTexts().at(-1), '잘 이해하지 못했어요. 「상담사」라고 하시면 연결해 드려요.');
  assert.equal(unpublished.botTexts().at(-1), '잘 이해하지 못했어요. 「상담사」라고 하시면 연결해 드려요.');
});
