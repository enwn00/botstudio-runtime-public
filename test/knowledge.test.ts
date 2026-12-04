// 지식 검색과 답 — 하이브리드 검색, 근거가 약하면 답하지 않기, 개인정보 가리기, 모델이 답하지 않을 때, 한 입력에 모델 한 번.
// 모델 · 임베딩은 가짜로 바꿔 끼운다(결과가 늘 같다). 진짜 모델의 품질은 평가 스크립트(scripts/eval-*.ts)로 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HashEmbedder, EmbeddingError, type Embedder } from '../src/knowledge/embedder.ts';
import { KnowledgeIndex } from '../src/knowledge/search.ts';
import { KnowledgeService } from '../src/knowledge/service.ts';
import { maskForModel, terms } from '../src/knowledge/text.ts';
import { ExtractiveAnswerer, FakeAnswerer, type AnswerResult } from '../src/llm/answerer.ts';
import { knowledgeOf } from '../src/snapshot.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { SECRET, fixture, serve, talk, testKnowledge } from './helpers.ts';

const snapshot = fixture();
const lastBot = (t: Awaited<ReturnType<typeof talk>>) => t.view().messages.filter((m) => m.type === 'bot').at(-1)!;

test('낱말 조각: 한글은 두 글자씩, 영문 · 숫자는 낱말 그대로', () => {
  assert.deepEqual(terms('주차비 wifi 2시간'), ['주차', '차비', 'wifi', '2', '시간']);
});

test('모델로 보내기 전에 휴대폰 번호 · 사업자등록번호 · 이메일을 가린다', () => {
  assert.equal(maskForModel('010-1234-5678 로 연락 주세요, 123-45-67890 · a@b.co'), '[휴대폰 번호] 로 연락 주세요, [사업자등록번호] · [이메일]');
});

test('하이브리드 검색은 낱말이 겹치는 조각을 앞에 두고, 고른 문서 안에서만 찾는다', async () => {
  const k = knowledgeOf(snapshot);
  const e: Embedder = new HashEmbedder();
  const index = new KnowledgeIndex(k, await e.embed(k.chunks.map((c) => `${c.heading}\n${c.text}`), 'document'));
  const [qv] = await e.embed(['와이파이 비밀번호'], 'query');

  assert.equal(index.search('와이파이 비밀번호', qv)[0].chunk.heading, '이용 안내 › 와이파이');
  assert.ok(index.search('와이파이 비밀번호', qv, { sources: ['price_table'] }).every((h) => h.chunk.doc === 'price_table'));
});

test('근거가 기준보다 약하면 모델을 부르지 않고 답하지 않는다', async () => {
  const store = new MemoryStore();
  const answerer = new FakeAnswerer();
  const service = new KnowledgeService({ store, embedder: new HashEmbedder(), answerer, minScore: 0.99 });

  const { reply, notes } = await service.knowledgeFor(snapshot).find('취소 수수료 있어요?');

  assert.equal(reply, null);
  assert.equal(answerer.questions.length, 0, '모델을 부르지 않았다');
  assert.match(notes.at(-1)!, /근거가 약함 — 가장 가까운 조각 0\.\d+ < 기준 0\.99/);
});

test('고객이 친 번호는 가려서 모델에 보낸다', async () => {
  const answerer = new FakeAnswerer();
  const { app } = await serve(snapshot, undefined, testKnowledge(new MemoryStore(), { answerer }));
  const t = await talk(app);

  await t.say('010-9876-5432 인데 취소 수수료 있어요?');

  assert.ok(answerer.questions.length > 0);
  assert.ok(answerer.questions.every((q) => !q.includes('9876') && q.includes('[휴대폰 번호]')), answerer.questions.join(' / '));
});

const declines: [string, AnswerResult][] = [
  ['인용 없는 답', { kind: 'no_answer', reason: '답에 인용이 없음', model: 'm', ms: 1 }],
  ['거절', { kind: 'refused', reason: '모델이 거절함', model: 'm', ms: 1 }],
  ['시간 초과', { kind: 'failed', reason: '모델 응답 시간 초과', model: 'm', ms: 20000 }],
];
for (const [name, result] of declines) {
  test(`모델이 답하지 않으면(${name}) 문서로 답하지 않고 「못 알아들었을 때」 흐름으로 간다`, async () => {
    const answerer = new FakeAnswerer(() => result);
    const { app } = await serve(snapshot, undefined, testKnowledge(new MemoryStore(), { answerer }));
    const t = await talk(app);

    await t.say('취소 수수료 있어요?');

    assert.equal(t.botTexts().at(-1), '죄송해요, 그 부분은 제가 정확히 안내해 드리기 어려워요. 다르게 물어봐 주시거나 「상담사」라고 하시면 연결해 드릴게요.');
  });
}

test('한 입력에 모델은 한 번만 부른다 — 말을 나눌 때와 「못 알아들었을 때」 흐름의 문서 검색 노드가 같은 답을 쓴다', async () => {
  const answerer = new FakeAnswerer();
  const { app } = await serve(snapshot, undefined, testKnowledge(new MemoryStore(), { answerer }));
  const t = await talk(app);

  await t.say('취소 수수료 있어요?');

  assert.equal(answerer.questions.length, 1);
  assert.equal(lastBot(t).type === 'bot' && lastBot(t).source, '환불 규정 › 제2조 예약 변경 · 취소 수수료');
});

test('관리자 미리보기의 실행 기록에 찾은 조각과 점수, 모델 정보가 남는다', async () => {
  const { app } = await serve();
  const start = await app.inject({ method: 'POST', url: '/internal/preview/sessions', headers: { 'x-internal-secret': SECRET }, payload: { snapshot: fixture() } });
  const id = start.json().sessionId as string;

  const res = await app.inject({ method: 'POST', url: `/internal/preview/sessions/${id}/input`, headers: { 'x-internal-secret': SECRET }, payload: { input: { type: 'text', text: '취소 수수료 있어요?' } } });
  const trace = (res.json().debug.trace as { kind: string; text: string }[]).filter((x) => x.kind === '검색').map((x) => x.text);

  assert.ok(trace.some((x) => x.startsWith('찾은 조각: 환불 규정 › 제2조 예약 변경 · 취소 수수료(뜻 ')), trace.join('\n'));
  assert.ok(trace.some((x) => x.startsWith('답을 만듦 (fake-extractive')), trace.join('\n'));
});

test('관리자 화면의 나누기 확인은 모델을 부르지 않는다', async () => {
  const answerer = new FakeAnswerer();
  const { app } = await serve(snapshot, undefined, testKnowledge(new MemoryStore(), { answerer }));

  const res = await app.inject({ method: 'POST', url: '/internal/preview/classify', headers: { 'x-internal-secret': SECRET }, payload: { snapshot: fixture(), texts: ['취소 수수료 있어요?'] } });

  assert.equal(res.json().results[0].kind, 'doc');
  assert.equal(answerer.questions.length, 0);
});

test('임베딩을 못 하면 릴리스를 받지 않고(503) 이유를 알려 준다 — 설계 서비스가 다시 보낸다', async () => {
  const broken: Embedder = { key: 'broken@1', fake: false, defaultMinScore: 0.5, embed: async () => { throw new EmbeddingError('임베딩 서비스(Voyage)가 401 로 답했습니다 — VOYAGE_API_KEY 를 확인해 주세요.'); } };
  const store = new MemoryStore();
  const { put } = await serve(null, store, testKnowledge(store, { embedder: broken }));

  const res = await put(fixture());

  assert.equal(res.statusCode, 503);
  assert.match(res.json().message, /지식 문서를 임베딩하지 못해 릴리스를 받지 않았습니다.*VOYAGE_API_KEY/);
  assert.equal(await store.currentRelease('b1'), null);
});

test('임베딩 모델을 바꾸면 같은 조각도 새로 임베딩한다(벡터는 모델마다 따로)', async () => {
  const store = new MemoryStore();
  const first = new KnowledgeService({ store, embedder: new HashEmbedder(256), answerer: new FakeAnswerer() });
  const second = new KnowledgeService({ store, embedder: new HashEmbedder(128), answerer: new FakeAnswerer() });

  assert.equal((await first.prepare(snapshot)).embedded, 18);
  assert.equal((await first.prepare(snapshot)).embedded, 0);
  assert.equal((await second.prepare(snapshot)).embedded, 18);
});

test('노드가 지식에 없는 문서(지식이 들어가기 전의 「환불규정.pdf」 같은 이름)를 가리키면 빼고 찾고, 그 사실을 남긴다', async () => {
  const service = new KnowledgeService({ store: new MemoryStore(), embedder: new HashEmbedder(), answerer: new FakeAnswerer() });

  const { reply, notes } = await service.knowledgeFor(snapshot).find('취소 수수료 있어요?', { sources: ['환불규정.pdf', '이용안내.pdf'] });

  assert.equal(reply?.source, '환불 규정 › 제2조 예약 변경 · 취소 수수료');
  assert.equal(notes[0], '노드가 고른 문서 중 지식에 없는 것은 빼고 찾음: 환불규정.pdf, 이용안내.pdf — 남은 것이 없어 모든 문서에서 찾음');
});

test('검색 시험은 찾은 조각마다 뜻 · 낱말 · 섞은 점수와 만든 답을 돌려준다', async () => {
  const { app } = await serve();

  const res = await app.inject({ method: 'POST', url: '/internal/preview/knowledge', headers: { 'x-internal-secret': SECRET }, payload: { snapshot: fixture(), query: '와이파이 비밀번호 알려 주세요' } });

  const body = res.json();
  assert.equal(res.statusCode, 200);
  assert.equal(body.hits[0].heading, '이용 안내 › 와이파이');
  assert.ok(body.hits[0].bm25 > 0 && body.hits[0].cosine > 0 && body.hits[0].rrf > 0);
  assert.equal(body.reply.source, '이용 안내 › 와이파이');
  assert.equal(body.service.fake, true);
});

test('언어 모델이 꺼져 있으면(실패) 조각 옮기기로 떨어진다 — 모델 없이 옮길 때의 엄한 기준을 넘는 조각만, 까닭은 실행 기록에', async () => {
  const down = new FakeAnswerer(() => ({ kind: 'failed', reason: '언어 모델(Ollama, http://192.168.0.9:11434)에 닿지 못함', model: 'ollama:qwen3:8b', ms: 3 }));
  const service = new KnowledgeService({ store: new MemoryStore(), embedder: null, answerer: down, fallback: new ExtractiveAnswerer() });
  const { reply, notes } = await service.knowledgeFor(snapshot).find('취소 수수료 있어요?');
  assert.ok(reply, notes.join(' / '));
  assert.ok(notes.some((n) => n.includes('언어 모델 실패') && n.includes('닿지 못함') && n.includes('조각을 그대로 옮김')), notes.join(' / '));
  const weak = await service.knowledgeFor(snapshot).find('겨울에 입을 따뜻한 옷 있어?');
  assert.equal(weak.reply, null, '근거가 약한 말은 떨어져서도 옮기지 않는다');
  const noFallback = new KnowledgeService({ store: new MemoryStore(), embedder: null, answerer: down });
  const kept = await noFallback.knowledgeFor(snapshot).find('취소 수수료 있어요?');
  assert.equal(kept.reply, null, '대신 쓸 답이 없으면 지금처럼 답하지 않는다');
  assert.ok(kept.notes.some((n) => n.includes('닿지 못함')));
});
