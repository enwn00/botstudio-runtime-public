// 비용 상한 — 언어 모델(하루 · 대화당)과 고객 말 임베딩(하루). 넘으면 모델을 부르지 않고 사람이 읽을 안내를 하고,
// 시나리오 · 간편 답변 · 상담사 연결은 그대로 동작한다. 모델은 가짜로 바꿔 끼운다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { readConfig } from '../src/config.ts';
import { LIMIT_NOTICE } from '../src/engine/engine.ts';
import { UsageBudget, type UsageLimits } from '../src/knowledge/budget.ts';
import { HashEmbedder } from '../src/knowledge/embedder.ts';
import { KnowledgeService } from '../src/knowledge/service.ts';
import { FakeAnswerer } from '../src/llm/answerer.ts';
import { FakeIntentPicker } from '../src/llm/intent.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { SECRET, fixture, serve, talk } from './helpers.ts';

const DOC_QUESTION = '취소 수수료 있어요?';
const NO_LIMIT: UsageLimits = { llmDaily: 0, llmPerSession: 0, embeddingDaily: 0, timeZone: 'Asia/Seoul' };

function limited(limits: Partial<UsageLimits>, { store = new MemoryStore(), now, assist = true }: { store?: MemoryStore; now?: () => Date; assist?: boolean } = {}) {
  const answerer = new FakeAnswerer();
  const intentPicker = new FakeIntentPicker(() => null);
  const budget = new UsageBudget(store, { ...NO_LIMIT, ...limits }, now);
  const knowledge = new KnowledgeService({ store, embedder: new HashEmbedder(), answerer, ...(assist ? { intentPicker } : {}), budget });
  return { store, answerer, intentPicker, budget, knowledge };
}

const lastBotText = (t: Awaited<ReturnType<typeof talk>>) => t.botTexts().at(-1);

const COPIED_NOTE = '언어 모델 상한 — 조각 옮기기로 답함';
const CANCEL_CHUNK = '예약 시작 24시간 전까지는 수수료 없이 날짜와 시간을 바꾸거나 취소할 수 있고';

test('하루 상한에 닿으면 모델을 부르지 않고, 근거가 충분한 질문은 문서 조각을 그대로 옮겨 답한다 — 시나리오 · 간편 답변 · 상담사 연결은 그대로', async () => {
  const { store, answerer, budget, knowledge } = limited({ llmDaily: 1 });
  const { app } = await serve(fixture(), store, knowledge);

  const first = await talk(app);
  await first.say(DOC_QUESTION);
  assert.notEqual(lastBotText(first), LIMIT_NOTICE.daily, '상한 안에서는 문서로 답한다');

  const second = await talk(app);
  await second.say(DOC_QUESTION);
  assert.ok(lastBotText(second)!.startsWith(CANCEL_CHUNK), `상한 안내로 막지 않고 조각으로 답한다: ${lastBotText(second)}`);
  assert.equal(answerer.questions.length, 1, '상한을 넘은 뒤에는 모델을 부르지 않는다');
  assert.equal((await budget.report()).llm.used, 1, '조각 옮기기는 언어 모델 호출로 세지 않는다');
  const state = (await store.session(second.id))!.state;
  assert.equal(state.usage?.llm ?? 0, 0, '대화당 사용량에도 세지 않는다');
  assert.ok(state.trace.some((x) => x.text.includes(COPIED_NOTE)), `실행 기록에 남긴다: ${JSON.stringify(state.trace.slice(-4))}`);
  // 근거가 없는 말은 지금처럼 「안내해 드리기 어려워요」 길 — 상한 안내가 아니다
  const none = await talk(app);
  await none.say('가가가가');
  assert.equal(lastBotText(none), '죄송해요, 그 부분은 제가 정확히 안내해 드리기 어려워요. 다르게 물어봐 주시거나 「상담사」라고 하시면 연결해 드릴게요.');

  const quick = await talk(app);
  await quick.say('이용 요금이 궁금해요');
  assert.notEqual(lastBotText(quick), LIMIT_NOTICE.daily, '간편 답변은 모델 없이 답한다');
  const scenario = await talk(app);
  const started = await scenario.say('예약 변경할게요');
  assert.equal(started.wait?.type, 'form', '시나리오는 그대로 시작한다');
  const handoff = await talk(app);
  await handoff.say('상담사 연결해 주세요');
  assert.ok(handoff.botTexts().some((x) => x.includes('상담사')), '상담사 연결도 그대로');
});

test('대화당 상한에 닿아도 근거가 충분한 질문은 조각을 옮겨 답하고, 새 대화는 다시 모델로 답한다', async () => {
  const { store, answerer, knowledge } = limited({ llmPerSession: 1 });
  const { app } = await serve(fixture(), store, knowledge);
  const t = await talk(app);

  await t.say(DOC_QUESTION);
  await t.say('와이파이 비밀번호 알려 주세요');
  assert.ok(lastBotText(t)!.includes('네트워크 이름과 비밀번호'), String(lastBotText(t)));
  assert.equal(answerer.questions.length, 1, '상한을 넘은 질문에는 모델을 부르지 않는다');
  const state = (await store.session(t.id))!.state;
  assert.deepEqual(state.usage, { llm: 1 }, '조각 옮기기는 세지 않는다');
  assert.ok(state.trace.some((x) => x.text.includes(`${COPIED_NOTE}(대화당 상한`)), JSON.stringify(state.trace.slice(-4)));

  const fresh = await talk(app);
  await fresh.say('와이파이 비밀번호 알려 주세요');
  assert.notEqual(lastBotText(fresh), LIMIT_NOTICE.session);
  assert.equal(answerer.questions.length, 2, '새 대화는 모델로 답한다');
});

test('대화당 사용량은 대화 상태와 함께 저장된다(서버가 다시 떠도 이어진다)', async () => {
  const { store, knowledge } = limited({ llmPerSession: 5 });
  const { app } = await serve(fixture(), store, knowledge);
  const t = await talk(app);

  await t.say(DOC_QUESTION);

  assert.deepEqual((await store.session(t.id))!.state.usage, { llm: 1 });
});

test('시나리오 중간에 상한에 닿아도 조각을 옮겨 답하고 하던 단계로 돌아온다', async () => {
  const { store, knowledge } = limited({ llmDaily: 1 });
  const { app } = await serve(fixture(), store, knowledge);
  const used = await talk(app);
  await used.say(DOC_QUESTION);
  const t = await talk(app);
  await t.say('예약 변경할게요');

  const answered = await t.say('주차 되나요?');

  const [notice, resume, form] = answered.messages.slice(-3);
  assert.ok(notice.type === 'bot' && notice.text.startsWith('건물 지하 주차장을 쓸 수 있고'), JSON.stringify(notice));
  assert.equal(resume.type === 'bot' && resume.text, '이어서 입력해 주세요.');
  assert.equal(form.type, 'form');
});

test('근거가 기준보다 약한 말에는 답을 만들지 않으므로 상한도 쓰지 않는다', async () => {
  const { store, budget, knowledge } = limited({ llmDaily: 1 }, { assist: false });
  const { app } = await serve(fixture(), store, knowledge);
  const t = await talk(app);

  await t.say('가가가가');

  assert.equal((await budget.report()).llm.used, 0);
});

test('인텐트 보조도 언어 모델 호출로 센다 — 상한에 닿으면 건너뛰고 지금처럼 못 알아들었다고 한다', async () => {
  const { store, intentPicker, knowledge } = limited({ llmDaily: 1 });
  const { app } = await serve(fixture(), store, knowledge);

  const first = await talk(app);
  await first.say('오늘 점심 뭐 먹지?'); // 근거가 약해 답은 만들지 않고, 인텐트 보조만 한 번 부른다
  const second = await talk(app);
  await second.say('가가가가');

  assert.equal(intentPicker.calls.length, 1);
  assert.equal(lastBotText(second), '죄송해요, 그 부분은 제가 정확히 안내해 드리기 어려워요. 다르게 물어봐 주시거나 「상담사」라고 하시면 연결해 드릴게요.');
});

test('고객 말 임베딩이 하루 상한에 닿으면 막지 않고 낱말 검색으로만 찾는다', async () => {
  const { store, knowledge } = limited({ embeddingDaily: 1 });

  await knowledge.knowledgeFor(fixture()).find('와이파이 비밀번호');
  const { reply, notes } = await knowledge.knowledgeFor(fixture()).find('와이파이 비밀번호');

  assert.equal(reply?.source, '이용 안내 › 와이파이');
  assert.ok(notes.includes('질문 임베딩 하루 상한에 닿아 낱말로만 찾음'), notes.join('\n'));
  assert.equal((await store.daily(new UsageBudget(store, NO_LIMIT).day())).embedding, 1);
});

test('하루 집계는 저장소에 있어 다시 떠도 이어지고, 날짜가 바뀌면 새로 센다', async () => {
  const store = new MemoryStore();
  let clock = new Date('2026-11-19T23:59:00+09:00');
  const before = limited({ llmDaily: 1 }, { store, now: () => clock });
  await before.knowledge.knowledgeFor(fixture()).find(DOC_QUESTION);

  const restarted = limited({ llmDaily: 1 }, { store, now: () => clock }); // 같은 저장소로 다시 뜬 서버
  const capped = await restarted.knowledge.knowledgeFor(fixture()).find(DOC_QUESTION);
  assert.ok(capped.notes.some((n) => n.includes(COPIED_NOTE)), '다시 떠도 오늘 상한은 닿은 채다(조각 옮기기로 답함)');
  assert.equal(restarted.answerer.questions.length, 0);

  clock = new Date('2026-11-20T00:01:00+09:00'); // 서울 기준 다음 날
  const next = await restarted.knowledge.knowledgeFor(fixture()).find(DOC_QUESTION);
  assert.ok(!next.notes.some((n) => n.includes('상한')), next.notes.join('\n'));
  assert.equal(restarted.answerer.questions.length, 1, '날짜가 바뀌면 다시 모델로 답한다');
  assert.equal((await restarted.budget.report()).day, '2026-11-20');
});

test('/health 에 오늘의 사용량과 상한이 보인다', async () => {
  const { store, knowledge } = limited({ llmDaily: 50, llmPerSession: 5, embeddingDaily: 500 });
  const { app } = await serve(fixture(), store, knowledge);
  const t = await talk(app);
  await t.say(DOC_QUESTION);

  const usage = (await app.inject({ method: 'GET', url: '/health' })).json().knowledge.usage;

  assert.deepEqual({ llm: usage.llm, embedding: usage.embedding, timeZone: usage.timeZone }, {
    llm: { used: 1, dailyLimit: 50, perSessionLimit: 5 }, embedding: { used: 1, dailyLimit: 500 }, timeZone: 'Asia/Seoul',
  });
});

test('데모 안내를 켜면 채팅창 정보에 함께 내려 주고, 끄면 내려 주지 않는다', async () => {
  const store = new MemoryStore();
  const knowledge = new KnowledgeService({ store, embedder: new HashEmbedder(), answerer: new FakeAnswerer() });
  const on = buildApp({ store, knowledge, internalSecret: SECRET, demoNotice: '포트폴리오 데모입니다. 실제 개인정보를 넣지 마세요.' });
  const off = buildApp({ store, knowledge, internalSecret: SECRET });
  await on.inject({ method: 'PUT', url: '/internal/bots/b1/releases/1', headers: { 'x-internal-secret': SECRET }, payload: fixture() });

  assert.equal((await on.inject({ method: 'GET', url: '/v1/bots/b1' })).json().notice, '포트폴리오 데모입니다. 실제 개인정보를 넣지 마세요.');
  assert.equal('notice' in (await off.inject({ method: 'GET', url: '/v1/bots/b1' })).json(), false);
});

test('환경 값 — 기본 상한, 0 은 제한 없음, 잘못된 시간대 · 너무 긴 안내는 뜨지 않는다', () => {
  const base = { INTERNAL_SECRET: 'x'.repeat(16) };
  assert.deepEqual(readConfig(base).usage, { llmDaily: 300, llmPerSession: 20, embeddingDaily: 3000, timeZone: 'Asia/Seoul' });
  assert.equal(readConfig({ ...base, LLM_DAILY_LIMIT: '0' }).usage.llmDaily, 0);
  assert.equal(readConfig(base).demoNotice, '');
  assert.throws(() => readConfig({ ...base, USAGE_TIMEZONE: 'Mars/Base' }), /USAGE_TIMEZONE/);
  assert.throws(() => readConfig({ ...base, DEMO_NOTICE: '가'.repeat(301) }), /DEMO_NOTICE/);
  assert.throws(() => readConfig({ ...base, LLM_SESSION_LIMIT: '-1' }), /LLM_SESSION_LIMIT/);
});

test('모델이 아닌 답 제공자(조각 옮기기)는 상한을 세지도 막지도 않는다 — LLM 을 끈 구성이 하루 상한 뒤에도 문서로 답한다', async () => {
  const { ExtractiveAnswerer } = await import('../src/llm/answerer.ts');
  const store = new MemoryStore();
  const budget = new UsageBudget(store, { ...NO_LIMIT, llmDaily: 1 });
  await budget.takeLlm(); // 오늘 상한을 이미 다 씀
  const knowledge = new KnowledgeService({ store, embedder: null, answerer: new ExtractiveAnswerer(), budget });
  const { app } = await serve(fixture(), store, knowledge);
  const t = await talk(app);
  await t.say(DOC_QUESTION);
  assert.notEqual(lastBotText(t), LIMIT_NOTICE.daily, t.raw());
});

test('상한에 닿았고 모델 없이 옮기기에는 근거가 약하면 그때만 상한 안내로 간다 — 상한 안에서는 지금과 같다', async () => {
  // 기준을 낮춰, 모델에게는 넘기지만(기준 통과) 그대로 옮기기에는 약한(낱말 근거 없음 · 유사도 여유 못 미침) 말을 만든다
  const weak = { minScore: 0.1 };
  const open = limited({ llmDaily: 5 });
  const inLimit = await open.knowledge.knowledgeFor(fixture()).find('가가가가', weak);
  assert.equal(inLimit.limited, undefined);
  assert.equal(open.answerer.questions.length, 1, '상한 안에서는 모델에 묻는다');
  const grounded = await open.knowledge.knowledgeFor(fixture()).find(DOC_QUESTION);
  assert.ok(grounded.notes.some((n) => n.startsWith('답을 만듦')) && !grounded.notes.some((n) => n.includes('상한')), grounded.notes.join('\n'));

  const { answerer, budget, knowledge } = limited({ llmDaily: 1 });
  await budget.takeLlm(); // 오늘 상한을 다 씀
  const capped = await knowledge.knowledgeFor(fixture()).find('가가가가', weak);
  assert.deepEqual([capped.reply, capped.limited], [null, 'daily']);
  assert.ok(capped.notes.at(-1)!.includes('모델 없이 옮기기에는 근거가 약해'), capped.notes.join('\n'));
  const copied = await knowledge.knowledgeFor(fixture()).find(DOC_QUESTION);
  assert.equal(copied.limited, undefined);
  assert.ok(copied.reply!.answer.startsWith(CANCEL_CHUNK), copied.reply!.answer);
  assert.equal(copied.reply!.source, grounded.reply!.source, '근거(출처)도 함께 준다');
  assert.equal(answerer.questions.length, 0);
  assert.equal((await budget.report()).llm.used, 1);
});
