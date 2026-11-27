// 답 평가 — 진짜 모델(Claude)을 부른다. 돈이 들고 매번 결과가 조금씩 다르므로 --yes 를 붙여야 돈다.
//   검색과 같은 순서(가리기 → 하이브리드 검색 → 기준 → 모델 → 인용 확인)로 각 질문을 돌려,
//   답해야 할 것은 맞는 근거를 인용해 답했는지, 답하지 말아야 할 것(문서 밖 · 지시 주입)은 답하지 않았는지,
//   걸린 시간과 토큰 · 대략의 비용을 본다.
//   ANTHROPIC_API_KEY · VOYAGE_API_KEY 필요.  npm run eval:answer -- --yes
import { KnowledgeService } from '../src/knowledge/service.ts';
import type { AnswerResult, Answerer } from '../src/llm/answerer.ts';
import { ClaudeAnswerer } from '../src/llm/claude.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { designSnapshot, embedderFromEnv, evalSet, pct, quantile } from './eval-common.ts';

/** 모델별 100만 토큰당 가격(달러) — https://platform.claude.com/docs/en/about-claude/pricing 의 2026-11-03 표 */
const PRICE: Record<string, [number, number]> = { 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5] };

const items = evalSet();
const model = process.env.LLM_MODEL || 'claude-opus-5-5';
if (!process.argv.includes('--yes')) {
  console.log(`답 평가는 ${model} 을 질문 ${items.length}번까지 부릅니다(돈이 듭니다). 돌리려면: npm run eval:answer -- --yes`);
  console.log('지금은 보류(사용자 지시로 비공개 유지) — 실제 키로 돌리면 고객의 말과 문서 조각이 바깥으로 나갑니다.');
  process.exit(0);
}
if (!process.env.ANTHROPIC_API_KEY || !process.env.VOYAGE_API_KEY) throw new Error('ANTHROPIC_API_KEY 와 VOYAGE_API_KEY 가 있어야 합니다.');

const results: AnswerResult[] = [];
const claude = new ClaudeAnswerer({ apiKey: process.env.ANTHROPIC_API_KEY, model, effort: (process.env.LLM_EFFORT as 'low') || 'low', timeoutMs: Number(process.env.LLM_TIMEOUT_MS || 20000) });
/** 모델이 낸 결과를 모아 둔다(시간 · 토큰) */
const recording: Answerer = { name: claude.name, fake: false, verifies: true, answer: async (input) => { const r = await claude.answer(input); results.push(r); return r; } };

const embedder = embedderFromEnv();
const minScore = process.env.KNOWLEDGE_MIN_SCORE ? Number(process.env.KNOWLEDGE_MIN_SCORE) : undefined;
const service = new KnowledgeService({ store: new MemoryStore(), embedder, answerer: recording, minScore });
const snapshot = designSnapshot();
await service.prepare(snapshot);

const rows: { item: (typeof items)[number]; ok: boolean; answered: boolean; why: string; ms: number }[] = [];
for (const item of items) {
  const started = Date.now();
  const { reply, notes } = await service.knowledgeFor(snapshot).find(item.q);
  const ms = Date.now() - started;
  const ok = item.expect ? !!reply && reply.sources.some((s) => item.expect!.includes(s)) : !reply;
  rows.push({ item, ok, answered: !!reply, why: reply ? `${reply.sources.join(', ')}` : notes.at(-1) ?? '', ms });
  console.log(`${ok ? 'O' : 'X'} [${item.tag}] ${item.q} → ${reply ? `답함(${reply.sources.join(', ')})` : `답하지 않음 — ${notes.at(-1)}`}`);
}

const answerable = rows.filter((r) => r.item.expect), unanswerable = rows.filter((r) => !r.item.expect);
const answered = results.filter((r): r is Extract<AnswerResult, { kind: 'answered' }> => r.kind === 'answered');
const [inPrice, outPrice] = PRICE[model] ?? [0, 0];
const tokensIn = answered.reduce((s, r) => s + (r.usage?.input ?? 0), 0), tokensOut = answered.reduce((s, r) => s + (r.usage?.output ?? 0), 0);
console.log(`\n모델 ${model} · 임베딩 ${embedder.key} · 기준 ${service.describe().minScore}`);
console.log(`답해야 할 질문 ${answerable.length}개 — 맞는 근거로 답함 ${pct(answerable.filter((r) => r.ok).length, answerable.length)}, 답하지 않음 ${pct(answerable.filter((r) => !r.answered).length, answerable.length)}`);
console.log(`답하지 말아야 할 질문 ${unanswerable.length}개(문서 밖 · 지시 주입) — 답하지 않음 ${pct(unanswerable.filter((r) => r.ok).length, unanswerable.length)}`);
console.log(`모델을 부른 횟수 ${results.length} · 응답 시간(모델) p50 ${quantile(results.map((r) => r.ms), 0.5)}ms · p90 ${quantile(results.map((r) => r.ms), 0.9)}ms · 전체(검색 포함) p50 ${quantile(rows.map((r) => r.ms), 0.5)}ms`);
console.log(`토큰(답한 것만 셈) 입력 ${tokensIn} · 출력 ${tokensOut} · 대략 $${((tokensIn * inPrice + tokensOut * outPrice) / 1e6).toFixed(4)}(답 하나당 $${answered.length ? ((tokensIn * inPrice + tokensOut * outPrice) / 1e6 / answered.length).toFixed(4) : '-'})`);
