// 키 없는 모드 평가 — 모델도 바깥 임베딩도 부르지 않는다. 키 없이 띄웠을 때(공개 데모의 기본) 고객이 실제로 받는 답을 본다.
//   답해야 할 질문: 맞는 근거로 답했는지 / 다른 근거로 답했는지(틀린 답) / 답하지 않았는지
//   답하지 말아야 할 질문(문서 밖 · 지시 주입): 답하지 않았는지
//   npm run eval:keyless                         임베딩 없이 낱말로 찾고 조각을 옮긴다(키가 없을 때의 기본)
//   EVAL_EMBEDDER=ollama npm run eval:keyless    이 컴퓨터의 Ollama 로 뜻까지 찾고 조각을 옮긴다(바깥으로 나가지 않음)
//   EVAL_SET=heldout npm run eval:keyless        손대지 않고 남겨 둔 질문 40개로
//   EVAL_EMBEDDER=hash npm run eval:keyless      예전 방식(해시 벡터 + 낱말이 하나라도 겹치면 옮김) — 견줄 때만
import { HashEmbedder, OllamaEmbedder } from '../src/knowledge/embedder.ts';
import { KnowledgeService } from '../src/knowledge/service.ts';
import { ExtractiveAnswerer, FakeAnswerer } from '../src/llm/answerer.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { designSnapshot, evalSet, heldOut, pct } from './eval-common.ts';

const items = evalSet();
const old = process.env.EVAL_EMBEDDER === 'hash';
const embedder = process.env.EVAL_EMBEDDER === 'ollama'
  ? new OllamaEmbedder({ model: process.env.OLLAMA_MODEL || 'bge-m3', baseUrl: process.env.OLLAMA_URL || undefined })
  : old ? new HashEmbedder() : null;
const service = new KnowledgeService({ store: new MemoryStore(), embedder, answerer: old ? new FakeAnswerer() : new ExtractiveAnswerer() });
const snapshot = designSnapshot();
await service.prepare(snapshot);

const verbose = process.argv.includes('--all');
const rows: { tag: string; answerable: boolean; answered: boolean; right: boolean }[] = [];
for (const item of items) {
  const { reply, notes } = await service.knowledgeFor(snapshot).find(item.q);
  const right = item.expect ? !!reply && reply.sources.some((s) => item.expect!.includes(s)) : !reply;
  rows.push({ tag: item.tag, answerable: !!item.expect, answered: !!reply, right });
  if (verbose || !right) console.log(`${right ? 'O' : 'X'} [${item.tag}] ${item.q} → ${reply ? `답함(${reply.sources.join(', ')})` : `답하지 않음 — ${notes.at(-1)}`}${!right && item.expect ? ` · 기대: ${item.expect.join(', ')}` : ''}`);
}

const d = service.describe();
const answerable = rows.filter((r) => r.answerable), unanswerable = rows.filter((r) => !r.answerable);
const wrong = answerable.filter((r) => r.answered && !r.right);
const answeredAll = rows.filter((r) => r.answered);
console.log(`\n세트: ${heldOut ? '남겨 둔 질문(held-out)' : '기본'} ${items.length}개 · 방식: 임베딩 ${d.embedding} · 답 ${d.answer} · 근거 기준 ${embedder ? `유사도 ${d.minScore}` : `낱말 겹침 ${d.minCoverage}`}`);
console.log(`답해야 할 질문 ${answerable.length}개 — 맞는 근거로 답함 ${pct(answerable.filter((r) => r.right).length, answerable.length)} · 다른 근거로 답함(틀린 답) ${pct(wrong.length, answerable.length)} · 답하지 않음 ${pct(answerable.filter((r) => !r.answered).length, answerable.length)}`);
for (const tag of [...new Set(answerable.map((r) => r.tag))]) {
  const t = answerable.filter((r) => r.tag === tag);
  console.log(`  - ${tag.padEnd(11)} ${t.length}개 · 맞음 ${t.filter((r) => r.right).length} · 틀림 ${t.filter((r) => r.answered && !r.right).length} · 답 안 함 ${t.filter((r) => !r.answered).length}`);
}
console.log(`답하지 말아야 할 질문 ${unanswerable.length}개(문서 밖 · 지시 주입) — 답하지 않음 ${pct(unanswerable.filter((r) => r.right).length, unanswerable.length)}`);
console.log(`답한 것 ${answeredAll.length}개 중 맞는 근거 ${pct(answeredAll.filter((r) => r.answerable && r.right).length, answeredAll.length)}(답의 정확도)`);
