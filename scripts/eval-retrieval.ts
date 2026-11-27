// 검색 평가 — 모델을 부르지 않는다(임베딩만). 맞는 근거가 1등 · 5등 안에 드는지(recall@1 · @5, MRR)와,
// 「근거가 약하다」 기준값마다 답해야 할 질문을 얼마나 남기고 답하지 말아야 할 질문을 얼마나 거르는지 본다.
//   npm run eval:retrieval                              VOYAGE_API_KEY 가 있으면 Voyage, 없으면 해시 벡터(가짜)
//   EVAL_EMBEDDER=ollama npm run eval:retrieval         이 컴퓨터의 Ollama(기본 bge-m3) — 문서 · 질문이 바깥으로 나가지 않음
//   EVAL_EMBEDDER=none npm run eval:retrieval           임베딩 없이 낱말(BM25)로만 — 비교 기준
import { cosine } from '../src/knowledge/embedder.ts';
import { KnowledgeIndex } from '../src/knowledge/search.ts';
import { maskForModel } from '../src/knowledge/text.ts';
import { knowledgeOf } from '../src/snapshot.ts';
import { designSnapshot, embedderFromEnv, evalSet, keywordOnly, pct, quantile } from './eval-common.ts';

const k = knowledgeOf(designSnapshot());
const embedder = keywordOnly ? null : embedderFromEnv();
const items = evalSet();

let started = Date.now();
const vectors = embedder ? await embedder.embed(k.chunks.map((c) => `${c.heading}\n${c.text}`), 'document') : k.chunks.map(() => null);
const indexMs = Date.now() - started;
const index = new KnowledgeIndex(k, vectors);

const rows: { q: string; tag: string; answerable: boolean; rank: number; vecRank: number; best: number; ms: number }[] = [];
for (const item of items) {
  const q = maskForModel(item.q);
  started = Date.now();
  const qv = embedder ? (await embedder.embed([q], 'query'))[0] : null;
  const hits = index.search(q, qv, { limit: 5 });
  const ms = Date.now() - started;
  const hit = (heading: string) => !!item.expect?.includes(heading);
  const rank = item.expect ? hits.findIndex((h) => hit(h.chunk.heading)) + 1 : 0;
  // 임베딩만으로 줄 세웠을 때의 순위(섞기 전과 비교하려고)
  const byVector = qv ? k.chunks.map((c, i) => ({ c, s: vectors[i] ? cosine(qv, vectors[i]!) : -1 })).sort((a, b) => b.s - a.s) : [];
  const vr = item.expect && qv ? byVector.findIndex((r) => hit(r.c.heading)) + 1 : 0;
  rows.push({ q: item.q, tag: item.tag, answerable: !!item.expect, rank, vecRank: vr > 0 && vr <= 5 ? vr : 0, best: Math.max(0, ...hits.map((h) => h.cosine)), ms });
}

const answerable = rows.filter((r) => r.answerable), unanswerable = rows.filter((r) => !r.answerable);
const name = embedder ? `${embedder.key}${embedder.fake ? ' (가짜 — 뜻이 아니라 글자 조각으로 찾음)' : ''}` : '없음 — 낱말(BM25)로만';
console.log(`임베딩: ${name} · 조각 ${k.chunks.length}개(임베딩 ${indexMs}ms) · 질문 ${items.length}개`);
console.log(`\n[검색] 답해야 할 질문 ${answerable.length}개`);
console.log(`  recall@1 ${pct(answerable.filter((r) => r.rank === 1).length, answerable.length)} · recall@5 ${pct(answerable.filter((r) => r.rank >= 1).length, answerable.length)} · MRR ${(answerable.reduce((s, r) => s + (r.rank ? 1 / r.rank : 0), 0) / answerable.length).toFixed(3)}`);
for (const tag of [...new Set(answerable.map((r) => r.tag))]) {
  const t = answerable.filter((r) => r.tag === tag);
  console.log(`  - ${tag.padEnd(11)} ${t.length}개 · recall@1 ${pct(t.filter((r) => r.rank === 1).length, t.length)} · recall@5 ${pct(t.filter((r) => r.rank >= 1).length, t.length)}`);
}
if (embedder) console.log(`  (섞기 전, 임베딩만) recall@1 ${pct(answerable.filter((r) => r.vecRank === 1).length, answerable.length)} · recall@5 ${pct(answerable.filter((r) => r.vecRank >= 1).length, answerable.length)}`);
console.log(`  질문 임베딩 + 검색 시간 p50 ${quantile(rows.map((r) => r.ms), 0.5)}ms · p90 ${quantile(rows.map((r) => r.ms), 0.9)}ms`);
const missed = answerable.filter((r) => r.rank !== 1);
if (missed.length) console.log(`  1등으로 못 찾은 질문: ${missed.map((r) => `「${r.q}」(${r.rank ? `${r.rank}등` : '5등 밖'})`).join(' · ')}`);

if (!embedder) {
  console.log('\n[근거 기준] 임베딩이 없으면 유사도가 없어 기준을 볼 수 없습니다.');
} else {
  console.log(`\n[근거 기준] 가장 가까운 조각의 유사도 — 답해야 할 질문 중앙값 ${quantile(answerable.map((r) => r.best), 0.5).toFixed(2)}(최저 ${Math.min(...answerable.map((r) => r.best)).toFixed(2)}), 답하지 말아야 할 질문(${unanswerable.length}개) 중앙값 ${quantile(unanswerable.map((r) => r.best), 0.5).toFixed(2)}(최고 ${Math.max(...unanswerable.map((r) => r.best)).toFixed(2)})`);
  console.log(`  답하지 말아야 할 질문별: ${unanswerable.map((r) => `「${r.q}」 ${r.best.toFixed(2)}`).join(' · ')}`);
  console.log('  기준   남김(답해야 할 것)  거름(답하지 말 것)  둘의 평균');
  let bestT = 0, bestScore = -1;
  for (let t = 0.2; t <= 0.81; t += 0.05) {
    const kept = answerable.filter((r) => r.best >= t).length / answerable.length;
    const blocked = unanswerable.filter((r) => r.best < t).length / unanswerable.length;
    const balanced = (kept + blocked) / 2;
    if (balanced > bestScore) { bestScore = balanced; bestT = t; }
    console.log(`  ${t.toFixed(2)}   ${pct(kept, 1).padStart(8)}          ${pct(blocked, 1).padStart(8)}          ${pct(balanced, 1).padStart(7)}`);
  }
  console.log(`  → 둘의 평균이 가장 높은 기준: ${bestT.toFixed(2)} (거르지 못한 것은 모델이 「근거로 답할 수 없음」 · 인용 없음으로 한 번 더 거른다)`);
}
