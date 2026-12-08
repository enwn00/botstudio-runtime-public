// 한 턴 안의 단계별 시간(timing.ts) — 자기 시간 · 모델 싣기 · 턴 로그의 stages · 지표의 byStage
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { OllamaEmbedder } from '../src/knowledge/embedder.ts';
import { FakeAnswerer, type Answerer } from '../src/llm/answerer.ts';
import { OllamaAnswerer } from '../src/llm/ollama.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { noteModelLoad, StageTimer, STAGES, timed, withTimer } from '../src/timing.ts';
import { TurnMetrics } from '../src/turn-log.ts';
import { sampleHttp } from '../src/engine/context.ts';
import { SECRET, serve, talk, testKnowledge } from './helpers.ts';

test('단계 시간은 자기 시간 — 안쪽 단계의 시간은 바깥 단계에서 빼고, 같은 단계는 더한다', async () => {
  const timer = new StageTimer();
  // 위쪽 상한은 고정 값 대신 실제로 걸린 전체 시간으로 본다 — 전체 시험을 한꺼번에 돌리면 sleep 이 늘어나 고정 상한에 걸렸다
  const started = performance.now();
  await withTimer(timer, () => timed('search', async () => {
    await sleep(30);
    await timed('embed', () => sleep(40));
    await timed('embed', () => sleep(10));
  }));
  const total = performance.now() - started;
  const r = timer.result();
  assert.deepEqual(Object.keys(r), ['embed', 'search'], '있었던 단계만, STAGES 순서로');
  assert.ok(r.embed! >= 45, `embed 는 두 번을 더한 값 ${r.embed}`);
  assert.ok(r.search! >= 25, `search ${r.search}`);
  assert.ok(r.search! + r.embed! <= total + 5, `search 는 안쪽 embed 를 뺀 값 — 둘의 합이 전체(${total})를 넘지 않는다: ${r.search} + ${r.embed}`);
});

test('기록기 밖에서는 그냥 돈다 — 관리자 미리보기 · 시험', async () => {
  assert.equal(await timed('answer', () => 7), 7);
  noteModelLoad(100); // 아무 일도 없다
  await assert.rejects(timed('answer', () => Promise.reject(new Error('실패'))), /실패/);
});

test('실패한 단계도 잰 만큼 남는다', async () => {
  const timer = new StageTimer();
  await assert.rejects(withTimer(timer, () => timed('answer', async () => { await sleep(15); throw new Error('모델 실패'); })));
  assert.ok(timer.result().answer! >= 10);
});

const ollamaFetch = (body: Record<string, unknown>) => (async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch;

test('Ollama 응답의 load_duration(나노초)을 모델 싣기(model_load)로 남긴다 — 언어 모델 · 임베딩 둘 다', async () => {
  const timer = new StageTimer();
  const hits = [{ chunk: { id: 'a#1', doc: 'a', heading: '환불 규정 › 제2조', text: '24시간 전까지는 무료입니다.', hash: 'a'.repeat(64) }, title: '환불 규정', cosine: 0.7, bm25: 3, rrf: 0.03, coverage: 1, specific: true }];
  const answerer = new OllamaAnswerer({ baseUrl: 'http://127.0.0.1:11434', model: 'qwen3:8b', timeoutMs: 5000,
    fetch: ollamaFetch({ model: 'qwen3:8b', message: { role: 'assistant', content: JSON.stringify({ answer: '24시간 전까지는 무료예요.', cited: [1] }) }, done_reason: 'stop', load_duration: 4_600_000_000 }) });
  const embedder = new OllamaEmbedder({ fetch: ollamaFetch({ embeddings: [[1, 0]], load_duration: 1_200_000_000 }) });
  await withTimer(timer, async () => {
    await timed('embed', () => embedder.embed(['q']));
    await timed('answer', () => answerer.answer({ question: '취소 수수료 있어요?', hits }));
  });
  assert.equal(timer.result().model_load, 5800, '두 번의 싣기를 더함');
  assert.deepEqual(timer.loads(), { embed: 1200, answer: 4600 }, '어느 단계 안에서 실었나');
});

test('지표 byStage — 창 안에서 그 단계가 있었던 턴만 세어 p50 · p95, route 와 따로', () => {
  const m = new TurnMetrics(3);
  m.record({ route: 'doc', status: 'ok', ms: 100, stages: { embed: 10, answer: 80, model_load: 50 } });
  m.record({ route: 'none', status: 'ok', ms: 20, stages: { embed: 30, intent_assist: 6000 } });
  m.record({ route: 'intent', status: 'ok', ms: 1 });
  m.record({ route: 'doc', status: 'ok', ms: 300, stages: { embed: 20, answer: 250 } });
  const s = m.snapshot().byStage;
  assert.deepEqual(Object.keys(s), STAGES, '없던 단계도 0 으로 늘 있다');
  assert.deepEqual(s.embed, { turns: 2, p50: 30, p95: 30 }, '창 밖으로 나간 첫 턴은 빠짐');
  assert.deepEqual(s.answer, { turns: 1, p50: 250, p95: 250 });
  assert.deepEqual(s.model_load, { turns: 0, p50: 0, p95: 0 });
  assert.deepEqual(s.intent_assist, { turns: 1, p50: 6000, p95: 6000 });
});

/** 답 만들기에 시간이 드는 가짜 모델 */
class SlowAnswerer implements Answerer {
  readonly fake = true;
  readonly verifies = false;
  readonly name = 'slow-fake';
  private readonly inner = new FakeAnswerer();
  async answer(input: Parameters<Answerer['answer']>[0]) { await sleep(25); return this.inner.answer(input); }
}

test('대화 API 로그 한 줄에 stages(단계 이름 · ms)만 남고, 지표 byStage 에 쌓인다', async () => {
  const lines: string[] = [];
  const store = new MemoryStore();
  const { app } = await serve(undefined, store, testKnowledge(store, { answerer: new SlowAnswerer() }), { logger: { level: 'info', stream: { write: (line: string) => { lines.push(line); } } } });
  const t = await talk(app);
  await t.say('취소 수수료 있어요?');
  const turns = lines.map((l) => JSON.parse(l)).filter((l) => l.msg === 'turn').map((l) => l.turn);
  const doc = turns.find((x) => x.route === 'doc');
  assert.ok(doc, `문서로 답한 턴: ${JSON.stringify(turns.map((x) => x.route))}`);
  assert.ok(doc.stages.answer >= 20, `answer ${JSON.stringify(doc.stages)}`);
  assert.ok(Object.keys(doc.stages).every((k) => STAGES.includes(k as never)));
  assert.ok(Object.values(doc.stages).every((v) => Number.isInteger(v)), '이름과 정수 ms 만');
  assert.ok(!JSON.stringify(doc).includes('취소 수수료'), '고객이 한 말은 남기지 않는다');
  const metrics = (await app.inject({ method: 'GET', url: '/internal/metrics', headers: { 'x-internal-secret': SECRET } })).json();
  assert.equal(metrics.byStage.answer.turns, 1);
  assert.ok(metrics.byStage.answer.p50 >= 20);
});

test('턴 단계 — other 는 엔진이 돈 시간에서 잰 단계를 뺀 나머지, 모델 싣기는 빼지 않고, 합이 넘으면 남기지 않는다(#6)', () => {
  const t = new StageTimer();
  t.add('classify', 3); t.add('tool', 10); t.addLoad('answer', 50);
  t.finish(20);
  assert.deepEqual(t.result(), { classify: 3, tool: 10, other: 7, model_load: 50 });
  const busy = new StageTimer();
  busy.add('tool', 30); busy.add('web', 30); // 동시에 돈 두 단계 — 합이 턴 시간을 넘는다
  busy.finish(40);
  assert.deepEqual(busy.result(), { tool: 30, web: 30 }, '0 인 단계는 남기지 않는다');
  const empty = new StageTimer();
  empty.finish(0);
  assert.deepEqual(empty.result(), {});
});

test('턴 단계 — API 도구 호출(예시 API 포함)은 tool 로 잰다(#6)', async () => {
  // 예시 API 는 1ms 안에 끝나 반올림하면 0 일 수 있다 — 기록기에 tool 로 더해졌는지를 본다
  const added: string[] = [];
  const t = new (class extends StageTimer { override add(stage: Parameters<StageTimer['add']>[0], ms: number) { added.push(stage); super.add(stage, ms); } })();
  await withTimer(t, async () => { await sampleHttp({ method: 'GET', url: 'https://sample-api.invalid/dates?branch=GN' }); });
  assert.deepEqual(added, ['tool']);
});

test('대화 API — 말 한 턴에 classify · other 가 남고, 지표 byStage 에 새 단계가 들어가며 없었던 단계는 0 턴 · 0 ms(#6)', async () => {
  const lines: string[] = [];
  const store = new MemoryStore();
  const { app } = await serve(undefined, store, testKnowledge(store), { logger: { level: 'info', stream: { write: (line: string) => { lines.push(line); } } } });
  const t = await talk(app);
  await t.say('회의실 예약하고 싶어요');
  const turns = lines.map((l) => JSON.parse(l)).filter((l) => l.msg === 'turn').map((l) => l.turn);
  const said = turns.find((x) => x.step === 'input');
  assert.ok(said && 'classify' in said.stages && 'other' in said.stages, JSON.stringify(said));
  assert.ok(!JSON.stringify(said).includes('회의실 예약하고'), '고객이 한 말은 남기지 않는다');
  const metrics = (await app.inject({ method: 'GET', url: '/internal/metrics', headers: { 'x-internal-secret': SECRET } })).json();
  assert.deepEqual(Object.keys(metrics.byStage), STAGES);
  assert.ok(metrics.byStage.other.turns >= 1);
  assert.deepEqual(metrics.byStage.web, { turns: 0, p50: 0, p95: 0 });
});
