// 폼 대기 중 다른 질문의 문서 답 하한(고칠목록 E-3) — 근거가 뚜렷하면 지금처럼 답하고 폼으로 돌아오고,
// 낱말 근거 없이 뜻만 약하게 가깝거나 낱말 겹침이 절반에 못 미치면 엉뚱한 조각 대신 「입력부터 마쳐 주세요 / 그만두기」 안내
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serve, talk, testKnowledge } from './helpers.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { FORM_ASIDE_REPLY } from '../src/engine/engine.ts';
import type { DocReply } from '../src/engine/context.ts';

const ASIDE = '보드게임 빌려 주나요?';
const ANSWER = '보드게임은 라운지에서 빌릴 수 있어요.';

/** ASIDE 에만 정해 둔 근거의 답을 주는 지식(나머지 말은 원래대로) */
async function chat(score: number, basis: DocReply['basis']) {
  const store = new MemoryStore();
  const knowledge = testKnowledge(store);
  const orig = knowledge.knowledgeFor.bind(knowledge);
  knowledge.knowledgeFor = (snap, o) => {
    const base = orig(snap, o);
    return { ...base, find: async (q, opt) => (q === ASIDE ? { reply: { answer: ANSWER, label: '이용 안내', source: '이용 안내 › 라운지', sources: ['이용 안내 › 라운지'], score, basis }, notes: [] } : base.find(q, opt)) };
  };
  const { app } = await serve(undefined, store, knowledge);
  const t = await talk(app);
  await t.say('예약 변경할게요');
  assert.equal(t.view().wait?.type, 'form');
  const v = await t.say(ASIDE);
  return { t, v };
}

test('폼 대기 중 — 낱말 근거가 있거나 하한을 넘으면 지금처럼 답하고 폼으로 돌아온다', async () => {
  for (const [score, basis] of [[0.52, { by: 'vector', min: 0.5, grounded: true }], [0.61, { by: 'vector', min: 0.5, grounded: false }], [0.5, { by: 'words', min: 0.3, grounded: true }], [1, undefined]] as const) {
    const { t, v } = await chat(score, basis);
    assert.ok(t.botTexts().includes(ANSWER), JSON.stringify(basis));
    assert.equal(v.wait?.type, 'form');
  }
});

test('폼 대기 중 — 낱말 근거 없이 약한 유사도 · 낱말 겹침 절반 미만이면 답하지 않고 입력부터 마치라고 안내한다', async () => {
  for (const [score, basis] of [[0.55, { by: 'vector', min: 0.5, grounded: false }], [0.4, { by: 'words', min: 0.3, grounded: true }]] as const) {
    const { t, v } = await chat(score, basis);
    assert.ok(!t.botTexts().includes(ANSWER), JSON.stringify(basis));
    assert.ok(t.botTexts().includes(FORM_ASIDE_REPLY), t.raw());
    assert.equal(t.botTexts().at(-1), FORM_ASIDE_REPLY, '안내 뒤 「이어서 입력해 주세요」는 붙이지 않는다(G-4)');
    assert.ok(!t.botTexts().includes('이어서 입력해 주세요.'), t.raw());
    assert.equal(v.wait?.type, 'form', '폼은 그대로 — 맨 아래로 다시 붙는다');
    assert.equal(t.last().type, 'form');
  }
});
