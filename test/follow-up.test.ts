// 이어지는 질문 — 바로 앞이 문서 답이고 이번 말이 앞 말에 기댈 때만 검색어를 다시 쓴다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeQueryRewriter } from '../src/llm/rewrite.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { fixture, serve, talk, testKnowledge } from './helpers.ts';

const withRewriter = (rewriter: FakeQueryRewriter) => serve(fixture(), undefined, testKnowledge(new MemoryStore(), { rewriter }));
const lastSource = (v: Awaited<ReturnType<Awaited<ReturnType<typeof talk>>['say']>>) => {
  const m = v.messages.filter((x) => x.type === 'bot').at(-1)!;
  return m.type === 'bot' ? m.source : undefined;
};

test('문서로 답한 뒤 「그럼 …은요?」라고 물으면 앞 대화를 보고 다시 쓴 검색어로 찾는다', async () => {
  const rewriter = new FakeQueryRewriter((said) => (said.includes('판교점') ? '판교점 주차 무료 시간' : said));
  const { app } = await withRewriter(rewriter);
  const t = await talk(app);

  await t.say('주차 몇 시간 무료예요?');
  const next = await t.say('그럼 판교점은요?');

  assert.equal(lastSource(next), '이용 안내 › 주차');
  assert.equal(rewriter.calls.length, 1);
  assert.deepEqual(rewriter.calls[0].history.map((h) => h.who), ['me', 'bot'], '앞 대화(고객 말 · 문서 답)를 함께 보낸다');
  assert.equal(t.view().messages.filter((m) => m.type === 'user').at(-1)!.type === 'user' && (t.view().messages.filter((m) => m.type === 'user').at(-1) as { text: string }).text, '그럼 판교점은요?', '화면의 고객 말은 그대로');
});

test('앞이 문서 답이 아니거나, 앞 말에 기대지 않는 긴 문장이면 다시 쓰지 않는다', async () => {
  const rewriter = new FakeQueryRewriter(() => '바뀐 검색어');
  const { app } = await withRewriter(rewriter);
  const t = await talk(app);

  await t.say('그럼 판교점은요?'); // 앞에 문서 답이 없다
  await t.say('주차 몇 시간 무료예요?');
  await t.say('회의실에 화상회의 카메라도 있는지 궁금합니다'); // 혼자 통하는 긴 문장

  assert.equal(rewriter.calls.length, 0);
});
