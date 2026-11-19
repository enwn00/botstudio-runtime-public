import assert from 'node:assert/strict';
import { test } from 'node:test';
import { snapshotErrors, toBot } from '../src/snapshot.ts';
import { fixture } from './helpers.ts';

test('처음 데이터로 만든 스냅샷은 검사를 통과한다', () => {
  assert.deepEqual(snapshotErrors(fixture()), []);
});

test('객체가 아니면 그 이유만 돌려준다', () => {
  assert.deepEqual(snapshotErrors([]), ['스냅샷은 JSON 객체여야 합니다.']);
});

test('틀린 곳마다 이유를 하나씩 돌려준다', () => {
  const broken = fixture() as unknown as Record<string, unknown>;
  broken.botId = '한글';
  broken.release = 0;
  broken.name = ' ';
  (broken.flows as { id: string }[])[1].id = 'f_welcome';

  assert.deepEqual(snapshotErrors(broken), [
    'botId 는 영문 · 숫자 · 밑줄 1~40자여야 합니다.',
    'release 는 1 이상의 정수여야 합니다.',
    'name(봇 이름)이 비어 있습니다.',
    '흐름 id 가 겹칩니다: f_welcome',
  ]);
});

test('스냅샷의 예시 문장은 엔진에서 모두 학습된 것으로 쓰인다', () => {
  const bot = toBot(fixture());

  const change = bot.intents.find((i) => i.name === '예약 변경')!;
  assert.equal(change.examples.length, 7);
  assert.equal(change.examples.every((e) => e.trained), true);
  assert.equal(bot.flows.find((f) => f.kind === '모듈')!.name, '본인 확인');
});
