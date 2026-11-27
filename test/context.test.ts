// 「지금 봇」 — 엔진이 문서 검색 · 언어 모델을 기다리는 동안 다른 요청이 들어와도 서로의 봇이 섞이지 않는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { curBot, curKnowledge, withBot, type Knowledge } from '../src/engine/context.ts';
import { toBot } from '../src/snapshot.ts';
import { fixture } from './helpers.ts';

const botNamed = (id: string) => toBot({ ...fixture(), botId: id });
const knowledge = (label: string): Knowledge => ({ find: async () => ({ reply: { answer: '', label, source: '', sources: [], score: 1 }, notes: [] }) });

test('기다리는 사이에 다른 봇의 요청이 끝나도, 기다리던 요청은 제 봇과 지식을 그대로 본다', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });

  const slow = withBot(botNamed('slow'), async () => {
    await gate;
    return [curBot().id, (await curKnowledge().find('q')).reply!.label];
  }, knowledge('느린 쪽 지식'));
  const fast = withBot(botNamed('fast'), async () => [curBot().id, (await curKnowledge().find('q')).reply!.label], knowledge('빠른 쪽 지식'));

  assert.deepEqual(await fast, ['fast', '빠른 쪽 지식']);
  release();
  assert.deepEqual(await slow, ['slow', '느린 쪽 지식']);
});

test('지식 없이 문서를 찾으려 하면 바로 알린다(조용히 아무 답도 안 하는 일이 없게)', () => {
  withBot(botNamed('b'), () => assert.throws(() => curKnowledge(), /지식 없이/));
});
