// 버튼 보기 유사도 평가(4-8-c) — 버튼을 기다리는 중의 말 하나를 엔진과 같은 차례(다듬기 → 규칙 → 짧은 대답 · 물음꼴 → 유사도)로 나눈다.
// 개발 세트로 기준값을 고르고(--sweep), 봉인 세트는 정한 기준값으로 한 번만 잰다. 임베딩은 이 컴퓨터의 Ollama bge-m3(바깥으로 보내지 않음).
//   개발: EVAL_EMBEDDER=ollama node scripts/eval-choice.ts --set=choice-eval-dev.json --sweep
//   봉인: EVAL_EMBEDDER=ollama node scripts/eval-choice.ts --set=choice-eval-sealed.json --ok=0.8 --ask=0.65 --gap=0.05 --out=/app/r.json
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { isQuestion, matchOption, optionTexts, ordinal, shortAnswer, tidy, type ChoiceOption } from '../src/engine/pick.ts';
import { maskForModel } from '../src/knowledge/text.ts';
import { embedderFromEnv } from './eval-common.ts';
import { CHOICE_EMBED } from '../src/config.ts';

type Item = { text: string; expect: string; kind: 'right' | 'near' | 'new' };
type Node = { bot: string; node: string; options: string[]; items: Item[] };
const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const set = JSON.parse(readFileSync(new URL(`../test/fixtures/${arg('set') ?? 'choice-eval-dev.json'}`, import.meta.url), 'utf8')) as { nodes: Node[] };
const embedder = embedderFromEnv();
if (embedder.fake) throw new Error('EVAL_EMBEDDER=ollama 로 돌려 주세요(해시 벡터로는 잴 수 없음)');

/** 한 문장을 규칙까지 나눈 결과 — rule 이면 유사도를 보지 않는다 */
type Row = Item & { bot: string; node: string; rule: { pick: string | null; ask: string[]; why: string } | null; ranked: { label: string; score: number }[]; ms: number };
const rows: Row[] = [];
const vec = new Map<string, Float32Array>();
for (const n of set.nodes) {
  const options: ChoiceOption[] = n.options.map((label) => ({ label }));
  const texts = options.flatMap(optionTexts).filter((x) => !vec.has(x));
  if (texts.length) (await embedder.embed(texts, 'document')).forEach((v, i) => vec.set(texts[i], v));
  for (const it of n.items) {
    const said = tidy(it.text);
    let rule: Row['rule'] = null;
    const hit = matchOption(options, said.text, []);
    const ord = ordinal(said.text, options.some((o) => /^\d+$/.test(o.label)));
    if (hit && hit.how !== 'many') rule = { pick: options[hit.index].label, ask: [], why: hit.how };
    else if (hit) rule = { pick: null, ask: hit.indexes.map((i) => options[i].label), why: 'many' };
    else if (ord !== null) rule = { pick: options[ord === 'last' ? options.length - 1 : ord - 1]?.label ?? null, ask: [], why: 'ordinal' };
    else if (shortAnswer(it.text)) rule = { pick: null, ask: [], why: 'short' };
    else if (isQuestion(it.text)) rule = { pick: null, ask: [], why: 'question' };
    else if (/상담사|사람이랑|사람과 연결/.test(it.text)) rule = { pick: null, ask: [], why: 'handoff' };
    let ranked: Row['ranked'] = [], ms = 0;
    if (!rule && said.text) {
      const t0 = performance.now();
      const [v] = await embedder.embed([maskForModel(said.text)], 'query');
      ms = performance.now() - t0;
      ranked = options.map((o) => ({ label: o.label, score: Math.max(...optionTexts(o).map((x) => { const w = vec.get(x)!; let d = 0; for (let k = 0; k < v.length; k++) d += v[k] * w[k]; return d; })) })).sort((a, b) => b.score - a.score);
    }
    rows.push({ ...it, bot: n.bot, node: n.node, rule, ranked, ms });
  }
}

type Th = { ok: number; ask: number; gap: number };
const decide = (r: Row, th: Th): { pick: string | null; ask: string[] } => {
  if (r.rule) return { pick: r.rule.pick, ask: r.rule.ask };
  const [a, b] = r.ranked; if (!a) return { pick: null, ask: [] };
  const gap = a.score - (b?.score ?? 0);
  if (a.score >= th.ok && gap >= th.gap) return { pick: a.label, ask: [] };
  if (a.score >= th.ask) return { pick: null, ask: b && gap < th.gap ? [a.label, b.label] : [a.label] };
  return { pick: null, ask: [] };
};
/** 채점 — 맞게 고름 · 되물어 맞는 보기를 보임 · 놓침(맞는 말인데 고르지도 묻지도 않음) · 잘못 고름(다른 보기 · 고르면 안 되는 말) · 쓸데없이 물음 · 맞게 안 고름 */
const score = (th: Th) => {
  const c = { pick: 0, askRight: 0, miss: 0, wrong: 0, askNone: 0, keep: 0, wrongItems: [] as string[] };
  for (const r of rows) {
    const d = decide(r, th);
    if (r.expect !== 'none') {
      if (d.pick === r.expect) c.pick++;
      else if (d.pick) { c.wrong++; c.wrongItems.push(`${r.text}→${d.pick}`); }
      else if (d.ask.includes(r.expect)) c.askRight++;
      else c.miss++;
    } else if (d.pick) { c.wrong++; c.wrongItems.push(`${r.text}→${d.pick}`); }
    else if (d.ask.length) c.askNone++;
    else c.keep++;
  }
  return c;
};
const right = rows.filter((r) => r.expect !== 'none').length, none = rows.length - right;
const line = (th: Th) => { const c = score(th); return `| ${th.ok} | ${th.ask} | ${th.gap} | ${c.pick}/${right} | ${c.askRight} | ${c.miss} | ${c.wrong} | ${c.askNone} | ${c.keep}/${none} |`; };
const head = ['| 바로 | 되물음 | 차이 | 맞게 고름 | 되물어 맞는 보기 | 놓침 | 잘못 고름 | 고르면 안 되는 말에 되물음 | 맞게 안 고름 |', '|---|---|---|---|---|---|---|---|---|'];

const ms = rows.filter((r) => r.ms).map((r) => r.ms).sort((a, b) => a - b);
const pct = (p: number) => ms.length ? Math.round(ms[Math.min(ms.length - 1, Math.floor(p * ms.length))]) : 0;
console.log(`문장 ${rows.length}개(맞는 말 ${right} · 고르면 안 되는 말 ${none}) · 규칙으로 끝 ${rows.filter((r) => r.rule).length} · 유사도로 잰 것 ${ms.length} · 말 임베딩 p50 ${pct(0.5)}ms · p95 ${pct(0.95)}ms`);
if (process.argv.includes('--sweep')) {
  const out: { th: Th; c: ReturnType<typeof score> }[] = [];
  for (let ok = 0.6; ok <= 0.9001; ok += 0.01) for (let ask = 0.5; ask <= ok + 1e-9; ask += 0.01) for (const gap of [0.02, 0.03, 0.05, 0.08]) {
    const th = { ok: +ok.toFixed(2), ask: +ask.toFixed(2), gap };
    out.push({ th, c: score(th) });
  }
  // 잘못 고름이 가장 적은 것 가운데 맞게 고름 + 되물어 맞는 보기가 많고, 쓸데없는 되물음이 적은 것
  out.sort((a, b) => a.c.wrong - b.c.wrong || (b.c.pick + b.c.askRight) - (a.c.pick + a.c.askRight) || b.c.pick - a.c.pick || a.c.askNone - b.c.askNone);
  console.log([...head, ...out.slice(0, 15).map((x) => line(x.th)), '', '처음 값:', ...head, line({ ...CHOICE_EMBED })].join('\n'));
  // 고르는 규칙: 잘못 고름 0, 고르면 안 되는 말에 되물음은 그 말의 10% 안 — 그 가운데 맞게 고름 + 되물어 맞는 보기가 가장 많고, 같으면 바로 고름이 많은 것
  for (const cap of [1, 2, 3]) {
    const best = out.filter((x) => x.c.wrong === 0 && x.c.askNone <= cap)
      .sort((a, b) => (b.c.pick + b.c.askRight) - (a.c.pick + a.c.askRight) || b.c.pick - a.c.pick || b.th.ok - a.th.ok)[0];
    if (best) console.log(`잘못 고름 0 · 쓸데없는 되물음 ${cap}개 안 최선: ${line(best.th)}`);
  }
} else {
  const th = { ok: Number(arg('ok') ?? CHOICE_EMBED.ok), ask: Number(arg('ask') ?? CHOICE_EMBED.ask), gap: Number(arg('gap') ?? CHOICE_EMBED.gap) };
  const c = score(th);
  console.log([...head, line(th)].join('\n'));
  console.log('잘못 고름:', c.wrongItems.join(', ') || '없음');
}
const out = arg('out');
if (out) writeFileSync(out, JSON.stringify(rows.map((r) => ({ bot: r.bot, node: r.node, text: r.text, expect: r.expect, kind: r.kind, rule: r.rule, top: r.ranked.slice(0, 2), ms: Math.round(r.ms) })), null, 1));
