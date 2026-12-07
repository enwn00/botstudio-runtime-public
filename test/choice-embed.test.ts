// 버튼 보기 유사도(4단계 · 명세 2-3) — 규칙으로 못 고른 말을 보기 글과 견줘 바로 고르거나 되묻는다. 임베딩이 Ollama 일 때만 돈다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, serve, talk } from './helpers.ts';
import { KnowledgeService } from '../src/knowledge/service.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { ExtractiveAnswerer } from '../src/llm/answerer.ts';
import type { Embedder } from '../src/knowledge/embedder.ts';
import type { Snapshot } from '../src/snapshot.ts';

/** 글마다 정해 둔 벡터(시험용, 다듬은 말 기준) — 0 배송 · 1 반품 · 2 교환 · 3 그 밖 */
const TABLE: Record<string, number[]> = {
  '배송 조회': [1, 0, 0, 0], '반품 신청': [0, 1, 0, 0], '교환 신청': [0, 0, 1, 0],
  '물건 어디쯤 왔어': [0.9, 0.1, 0, 0.4243],
  '돌려보내기': [0.1, 0.65, 0.1, 0.7467],
  '돌려보내기 L': [0.1, 0.65, 0.1, 0.7467],
  '바꾸거나 돌려보내기': [0, 0.7, 0.68, 0.2184],
  '상담사 연결': [0.95, 0, 0, 0.3122],
};
class TableEmbedder implements Embedder {
  readonly fake = false;
  readonly defaultMinScore = 0.5;
  seen: string[] = [];
  readonly key: string;
  constructor(key = 'ollama:test') { this.key = key; }
  async embed(texts: string[]): Promise<Float32Array[]> {
    this.seen.push(...texts);
    return texts.map((t) => {
      // 표에 없는 글은 4번째 칸부터 글자 두 개씩 해시 — 표의 글과는 0, 서로는 말투가 같을수록 가깝다
      const v = new Array(68).fill(0);
      if (TABLE[t]) TABLE[t].forEach((x, i) => { v[i] = x; });
      else { const s = t.replace(/\s+/g, ''); for (let i = 0; i < s.length - 1; i++) v[4 + ((s.charCodeAt(i) * 31 + s.charCodeAt(i + 1)) % 64)] += 1; if (s.length < 2) v[4] = 1; }
      const n = Math.hypot(...v) || 1;
      return Float32Array.from(v.map((x) => x / n));
    });
  }
}

const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
const LABELS = ['배송 조회', '반품 신청', '교환 신청'];
function snap(sized = false): Snapshot {
  const base = fixture();
  const nodes: Record<string, unknown>[] = [{ id: 'w1', type: 'start', title: '대화 시작', cfg: {} }, { id: 'w2', type: 'choice', title: '고르기', cfg: { text: '무엇을 도와드릴까요?', saveTo: 'picked', options: LABELS.map((label) => ({ label })) } }, { id: 'w9', type: 'end', title: '끝', cfg: { text: '' } }];
  const edges = [e('we1', 'w1', '다음', 'w2')];
  LABELS.forEach((l, i) => { nodes.push({ id: `m${i}`, type: 'message', title: l, cfg: { text: `→ ${l}` } }); edges.push(e(`eo${i}`, 'w2', l, `m${i}`), e(`ee${i}`, `m${i}`, '다음', 'w9')); });
  if (sized) {
    // 반품 신청 뒤에 사이즈(값이 있으면 묻지 않기) — 보기 되묻기를 거친 뒤에도 처음 한 말로 함께 채우는지 본다
    nodes.push({ id: 'w3', type: 'choice', title: '사이즈', cfg: { text: '사이즈는요?', saveTo: 'size', skipIfSet: true, options: [{ label: 'S' }, { label: 'L' }] } });
    edges.splice(edges.findIndex((x) => x.id === 'ee1'), 1, e('ee1', 'm1', '다음', 'w3'), e('es0', 'w3', 'S', 'w9'), e('es1', 'w3', 'L', 'w9'));
  }
  const welcome = { id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1, graph: { nodes, edges } };
  return { ...base, intro: { ...base.intro, use: false }, flows: [welcome, ...base.flows.filter((f) => f.kind !== '시작')] } as unknown as Snapshot;
}

async function chat(embedder: Embedder = new TableEmbedder(), sized = false) {
  const store = new MemoryStore();
  const knowledge = new KnowledgeService({ store, embedder, answerer: new ExtractiveAnswerer() });
  const { app } = await serve(snap(sized), store, knowledge);
  await new Promise((r) => setTimeout(r, 10)); // 릴리스를 받을 때 시작한 보기 벡터 만들기
  const t = await talk(app);
  return { t, trace: async () => (await store.session(t.id))!.state.trace.map((x) => x.text) };
}

test('유사도 — 기준 이상이고 2위와 벌어지면 바로 고르고, 실행 기록에 점수와 차이를 남긴다', async () => {
  const { t, trace } = await chat();
  await t.say('물건 어디쯤 왔어요');
  assert.equal(t.botTexts().at(-1), '→ 배송 조회');
  assert.ok((await trace()).some((x) => x.startsWith('보기 유사도: 「배송 조회」 0.9 · 2위와 차이 0.8')), (await trace()).join('\n'));
});

test('유사도 — 되묻기 구간은 「혹시 ○○ 말씀이세요?」, 맞다면 그 보기 · 아니면 보기 다시', async () => {
  const a = await chat();
  await a.t.say('돌려보내기 할래요');
  assert.equal(a.t.botTexts().at(-1), '혹시 「반품 신청」 말씀이세요?', (await a.trace()).join('\n'));
  await a.t.choose('네, 맞아요');
  assert.equal(a.t.botTexts().at(-1), '→ 반품 신청');
  const b = await chat();
  await b.t.say('돌려보내기 할래요');
  const back = await b.t.choose('아니에요');
  assert.equal(b.t.botTexts().at(-1), '아래에서 골라 주세요.');
  assert.equal(back.wait?.type, 'choice');
});

test('유사도 — 1 · 2위가 가까우면 두 보기만 버튼으로 되묻는다', async () => {
  const { t } = await chat();
  const v = await t.say('바꾸거나 돌려보내기');
  assert.equal(t.botTexts().at(-1), '「반품 신청」과 「교환 신청」 중 어느 것을 말씀하신 걸까요?');
  const m = v.messages.at(-1);
  assert.ok(m?.type === 'bot' && JSON.stringify(m.replies) === JSON.stringify(['반품 신청', '교환 신청', '둘 다 아니에요']), JSON.stringify(m));
});

test('유사도 — 상담사 낱말은 유사도보다 먼저 가로채고, 물음꼴은 유사도를 보지 않는다', async () => {
  const a = await chat();
  await a.t.say('상담사 연결해 주세요');
  assert.ok(!a.t.botTexts().includes('→ 배송 조회'), a.t.raw());
  assert.ok((await a.trace()).includes('유사도보다 가로채기가 먼저(상담사 · 시나리오 확신)'), (await a.trace()).join('\n'));
  const embedder = new TableEmbedder();
  const b = await chat(embedder);
  await b.t.say('물건 어디쯤 왔어요?');
  assert.ok(!b.t.botTexts().includes('→ 배송 조회'));
  assert.ok(!embedder.seen.includes('물건 어디쯤 왔어'));
});

test('유사도 — 임베딩이 Ollama 가 아니면 돌지 않고 실행 기록에 남기며, 고객의 말은 가려서 보낸다', async () => {
  const off = await chat(new TableEmbedder('voyage:test'));
  await off.t.say('물건 어디쯤 왔어요');
  assert.ok(!off.t.botTexts().includes('→ 배송 조회'));
  assert.ok((await off.trace()).includes('유사도 꺼짐 · 임베딩이 Ollama 가 아님'));
  const embedder = new TableEmbedder();
  const on = await chat(embedder);
  await on.t.say('010-1234-5678 번호로 물건 보내 주세요');
  assert.ok(embedder.seen.some((x) => x.includes('물건 보내') && !x.includes('1234-5678')), JSON.stringify(embedder.seen));
});

test('유사도 — 보기 벡터가 준비되기 전이면 건너뛰고 지금처럼 처리한다', async () => {
  const embedder = new TableEmbedder();
  const service = new KnowledgeService({ store: new MemoryStore(), embedder, answerer: new ExtractiveAnswerer() });
  const k = service.knowledgeFor(snap());
  const opts = LABELS.map((label) => ({ label, texts: [label] }));
  const first = await k.matchChoice!('물건 어디쯤 왔어', opts);
  assert.deepEqual([first.pick, first.ask, first.notes], [null, [], ['보기 유사도: 보기 벡터 준비 중이라 건너뜀']]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal((await k.matchChoice!('물건 어디쯤 왔어', opts)).pick, '배송 조회');
});

test('유사도 — 보기 되묻기에 「네」로 답한 뒤에도 처음 한 말로 다른 노드를 함께 채운다', async () => {
  const { t } = await chat(new TableEmbedder(), true);
  await t.say('돌려보내기 L로요');
  assert.equal(t.botTexts().at(-1), '혹시 「반품 신청」 말씀이세요?');
  await t.choose('네, 맞아요');
  assert.deepEqual(t.botTexts().slice(-2), ['→ 반품 신청', '「L」로 진행할게요.']);
});

test('유사도 — 미리보기 세션을 열 때도 보기 벡터를 미리 만들기 시작한다(관리자 시험 대화의 첫 턴부터)', async () => {
  const service = new KnowledgeService({ store: new MemoryStore(), embedder: new TableEmbedder(), answerer: new ExtractiveAnswerer() });
  service.warm(snap());
  await new Promise((r) => setTimeout(r, 10));
  const k = service.knowledgeFor(snap());
  assert.equal((await k.matchChoice!('물건 어디쯤 왔어', LABELS.map((label) => ({ label, texts: [label] })))).pick, '배송 조회');
});

test('유사도로 고를 보기가 정해진 짧은 대답은 다른 시나리오의 확신보다 먼저 받는다(고칠목록 E-1)', async () => {
  const base = snap();
  // 「물건 어디쯤 왔어」를 예시로 가진 다른 시나리오 — 고치기 전에는 버튼 대신 이 시나리오로 튀었다
  const ship = { id: 'f_ship', name: '배송 문의(내부)', kind: '일반', active: true, ver: 1, graph: { nodes: [{ id: 's1', type: 'start', title: '시작', cfg: { intent: '배송 문의' } }, { id: 's2', type: 'message', title: '안내', cfg: { text: '배송 흐름' } }, { id: 's9', type: 'end', title: '끝', cfg: { text: '' } }], edges: [e('se1', 's1', '다음', 's2'), e('se2', 's2', '다음', 's9')] } };
  const snapshot = { ...base, intents: [...base.intents, { name: '배송 문의', examples: ['물건 어디쯤 왔어', '물건 어디쯤 왔어요'], slots: [], answer: '' }], flows: [...base.flows, ship] } as unknown as Snapshot;
  const store = new MemoryStore();
  const knowledge = new KnowledgeService({ store, embedder: new TableEmbedder(), answerer: new ExtractiveAnswerer() });
  const { app } = await serve(snapshot, store, knowledge);
  await new Promise((r) => setTimeout(r, 10));
  const t = await talk(app);
  await t.say('물건 어디쯤 왔어요');
  assert.equal(t.botTexts().at(-1), '→ 배송 조회', t.raw());
  assert.ok(!t.botTexts().includes('배송 흐름'));
});

