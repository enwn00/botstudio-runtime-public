// 봇이 아는 낱말에 대한 자모 단위 오타 맞추기.
// 고객 말의 낱말이 봇 낱말(엔터티 값 · 동의어, 인텐트 예문의 낱말, 버튼 보기)에 그대로 없을 때만, 글자 수가 같은 봇 낱말 가운데
// 자모로 풀어 견준 거리가 가장 가까운 것 하나로 고친다(킨치 → 치킨, 떡복이 → 떡볶이, 냉고장 → 냉장고).
// 봇마다 오타를 동의어로 하나하나 넣지 않아도 되게 하려는 것이다. 문서 쪽 「질문의 명사가 문서에 있는가」(knowledge/ground.ts)도 같은 거리를 쓴다.
import type { Bot } from './types.ts';
import { extractEntities } from './nlu.ts';

/**
 * 받아들이는 기준. 거리는 자모로 센다 — 헷갈리기 쉬운 자모(ㄱ·ㄲ·ㅋ, ㅂ·ㅃ·ㅍ, ㅐ·ㅔ, 소리가 같은 받침, 받침이 빠지거나 붙음)는 1,
 * 그 밖의 자모 바뀜은 2, 이웃한 두 글자가 자리를 바꾼 것(킨치 ↔ 치킨)은 1. 글자 수가 다른 낱말끼리는 견주지 않는다.
 * maxShort: 두 · 세 글자 낱말의 최대 거리, maxLong: longFrom 글자 이상의 최대 거리, minLen: 이보다 짧은 낱말은 보지 않는다
 */
export interface TypoLimits { on: boolean; minLen: number; maxShort: number; maxLong: number; longFrom: number }
export const DEFAULT_TYPO: TypoLimits = { on: true, minLen: 2, maxShort: 1, maxLong: 2, longFrom: 4 };
let limits: TypoLimits = { ...DEFAULT_TYPO };
export const setTypoLimits = (x: Partial<TypoLimits>) => { limits = { ...DEFAULT_TYPO, ...x }; };
export const typoLimits = (): TypoLimits => limits;

/* ── 자모 거리 ── */
const parts = (ch: string) => { const c = ch.charCodeAt(0) - 0xac00; return c >= 0 && c < 11172 ? [Math.floor(c / 588), Math.floor((c % 588) / 28), c % 28] as const : null; };
// 첫소리 번호: ㄱ0 ㄲ1 ㄴ2 ㄷ3 ㄸ4 ㄹ5 ㅁ6 ㅂ7 ㅃ8 ㅅ9 ㅆ10 ㅇ11 ㅈ12 ㅉ13 ㅊ14 ㅋ15 ㅌ16 ㅍ17 ㅎ18
const FIRST = [[0, 1, 15], [3, 4, 16], [7, 8, 17], [9, 10], [12, 13, 14]];
// 가운뎃소리 번호: ㅐ1 ㅔ5, ㅒ3 ㅖ7, ㅙ10 ㅚ11 ㅞ15
const MID = [[1, 5], [3, 7], [10, 11, 15]];
// 받침 번호를 소리로 묶음: ㄱ(ㄱ ㄲ ㄳ ㄺ ㅋ) · ㄴ(ㄴ ㄵ ㄶ) · ㄷ(ㄷ ㅅ ㅆ ㅈ ㅊ ㅌ ㅎ) · ㄹ(ㄹ ㄼ ㄽ ㄾ ㅀ) · ㅁ(ㅁ ㄻ) · ㅂ(ㅂ ㅄ ㄿ ㅍ)
const LAST = [[1, 2, 3, 9, 24], [4, 5, 6], [7, 19, 20, 22, 23, 25, 27], [8, 11, 12, 13, 15], [16, 10], [17, 18, 14, 26]];
const near = (groups: number[][], a: number, b: number) => groups.some((g) => g.includes(a) && g.includes(b));
const jamoCost = (groups: number[][], a: number, b: number) => (a === b ? 0 : near(groups, a, b) ? 1 : 2);

/** 두 한글 글자의 자모 거리 — 한글이 아니면 같을 때 0, 다르면 9 */
export function syllableCost(a: string, b: string): number {
  if (a === b) return 0;
  const x = parts(a), y = parts(b);
  if (!x || !y) return 9;
  const last = x[2] === y[2] ? 0 : !x[2] || !y[2] ? 1 : jamoCost(LAST, x[2], y[2]);
  return jamoCost(FIRST, x[0], y[0]) + jamoCost(MID, x[1], y[1]) + last;
}

/**
 * 같은 글자 수의 두 낱말의 거리 — 글자마다 자모 거리를 더하고, 이웃한 두 글자의 자리 바뀜은 1로 센다(Damerau-Levenshtein 의 맞바꿈).
 * 글자를 넣거나 빼는 것은 오타로 보지 않는다(글자 수가 다르면 Infinity) — 「치킨」과 「치킨집」은 다른 말이다
 */
export function typoDistance(a: string, b: string): number {
  if (a.length !== b.length) return Infinity;
  const n = a.length, d: number[] = new Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    d[i] = d[i - 1] + syllableCost(a[i - 1], b[i - 1]);
    if (i >= 2 && a[i - 1] !== b[i - 1] && a[i - 1] === b[i - 2] && a[i - 2] === b[i - 1]) d[i] = Math.min(d[i], d[i - 2] + 1);
  }
  return d[n];
}

/** 이 길이의 낱말에서 받아들이는 최대 거리(minLen 보다 짧으면 -1) */
export const maxTypo = (len: number): number => (len < limits.minLen ? -1 : len >= limits.longFrom ? limits.maxLong : limits.maxShort);
/** 오타로 볼 만큼 가까운가(같으면 거짓 — 오타가 아니다) */
export function typoClose(w: string, cand: string): boolean {
  if (w === cand || !/^[가-힣]+$/.test(w)) return false;
  const d = typoDistance(w, cand);
  return d > 0 && d <= maxTypo(w.length);
}

/* ── 봇 낱말 ── */
const PARTICLE = /(으로|에서|에게|까지|부터|이랑|을|를|이|가|은|는|에|의|도|만|로|과|와)$/;
/** 고치지 않는 흔한 말 — 봇 낱말과 거리가 가까워도(자기 ↔ 기자) 고객이 그 말을 뜻했을 수 있다 */
const KEEP = new Set(['안녕', '감사', '지금', '오늘', '내일', '어제', '자기', '우리', '여기', '거기', '저기', '이거', '그거', '저거', '진짜', '정말', '혹시', '제발', '빨리', '많이', '조금', '아까', '나중', '다음', '처음', '그냥', '근데', '아니', '그래', '네네', '아니요', '그래서', '그런데']);

interface Vocab { all: Set<string>; byLen: Map<number, string[]> }
const vocabs = new WeakMap<Bot, Vocab>();

/** 봇이 아는 낱말 — 엔터티 대표값 · 동의어, 인텐트 예문의 낱말(조사를 뗀 꼴도), 버튼 보기 글자 · 같은 뜻 말. 봇(릴리스)마다 한 번 만든다 */
export function botWords(bot: Bot): Vocab {
  let v = vocabs.get(bot);
  if (v) return v;
  const all = new Set<string>();
  const add = (text: unknown) => {
    for (const run of String(text ?? '').match(/[가-힣]+/g) ?? []) {
      if (run.length >= limits.minLen) all.add(run);
      const stem = run.replace(PARTICLE, '');
      if (stem !== run && stem.length >= limits.minLen) all.add(stem);
    }
  };
  bot.entities.forEach((e) => e.type === 'list' && e.values.forEach((x) => { [x.value, ...x.synonyms].forEach((w) => { add(w); add(String(w).replace(/\s+/g, '')); }); }));
  bot.intents.forEach((it) => it.examples.forEach((e) => add(e.text)));
  bot.flows.forEach((f) => f.graph?.nodes?.forEach((n) => {
    if (n.type !== 'choice') return;
    ((n.cfg?.options ?? []) as { label?: string; syn?: string[] }[]).forEach((o) => [o?.label, ...(o?.syn ?? [])].forEach(add));
  }));
  const byLen = new Map<number, string[]>();
  all.forEach((w) => { if (!byLen.has(w.length)) byLen.set(w.length, []); byLen.get(w.length)!.push(w); });
  v = { all, byLen };
  vocabs.set(bot, v);
  return v;
}

/** 봇 낱말 가운데 w 와 가장 가까운 것 하나 — 기준 밖이거나 같은 거리 후보가 둘 이상이면 null */
export function nearestWord(w: string, vocab: Vocab): string | null {
  const max = maxTypo(w.length);
  if (max <= 0 || !/^[가-힣]+$/.test(w) || vocab.all.has(w) || KEEP.has(w)) return null;
  let best = Infinity, hits: string[] = [];
  for (const c of vocab.byLen.get(w.length) ?? []) {
    const d = typoDistance(w, c);
    if (d < best) { best = d; hits = [c]; } else if (d === best) hits.push(c);
  }
  return best <= max && hits.length === 1 ? hits[0] : null;
}

/* ── 고객 말 고치기 ── */
export interface TypoFix { from: string; to: string }
const hasLast = (ch: string) => (parts(ch)?.[2] ?? 0) > 0;
/** 고친 낱말의 받침에 맞게 조사를 바꾼다 — 글자 수가 같은 짝만(을/를 · 이/가 · 은/는 · 과/와) */
function fitParticle(word: string, particle: string): string {
  const pairs: Record<string, [string, string]> = { 을: ['을', '를'], 를: ['을', '를'], 이: ['이', '가'], 가: ['이', '가'], 은: ['은', '는'], 는: ['은', '는'], 과: ['과', '와'], 와: ['과', '와'] };
  const p = pairs[particle];
  return p ? p[hasLast(word[word.length - 1]) ? 0 : 1] : particle;
}

/**
 * 고객 말에서 봇 낱말의 오타를 고친다. 글자 수가 바뀌지 않으므로 고친 말에서 뽑은 엔터티의 자리(s · e)는 원문 자리와 같다.
 * 건드리지 않는 것: 봇 낱말에 그대로 있는 말, 엔터티로 이미 잡힌 자리(날짜 · 숫자 · 휴대폰 등), 가린 표시([휴대폰 번호]), 한글이 아닌 것
 */
export function fixTypos(text: string, bot: Bot): { text: string; fixes: TypoFix[] } {
  const t = String(text ?? '');
  if (!limits.on || !/[가-힣]{2}/.test(t)) return { text: t, fixes: [] };
  const vocab = botWords(bot);
  if (!vocab.all.size) return { text: t, fixes: [] };
  const taken = extractEntities(t, bot.entities).map((g) => [g.s, g.e] as const);
  const masked = [...t.matchAll(/\[[^\]\n]{1,20}\]/g)].map((m) => [m.index, m.index + m[0].length] as const);
  const skip = [...taken, ...masked];
  let out = t;
  const fixes: TypoFix[] = [];
  for (const m of t.matchAll(/[가-힣]+/g)) {
    const s = m.index, run = m[0], e = s + run.length;
    if (run.length < limits.minLen || vocab.all.has(run) || skip.some(([a, b]) => s < b && e > a)) continue;
    // 낱말 그대로, 안 되면 조사를 뗀 꼴로(조사는 고친 낱말의 받침에 맞춘다)
    let fix: TypoFix | null = null, fixed = '';
    const whole = nearestWord(run, vocab);
    if (whole) { fix = { from: run, to: whole }; fixed = whole; } else {
      const stem = run.replace(PARTICLE, '');
      const to = stem !== run && !vocab.all.has(stem) ? nearestWord(stem, vocab) : null;
      if (to) { fix = { from: stem, to }; fixed = to + fitParticle(to, run.slice(stem.length)); }
    }
    if (!fix || fixed.length !== run.length) continue;
    out = out.slice(0, s) + fixed + out.slice(e);
    fixes.push(fix);
  }
  return { text: out, fixes };
}

/** 판단 메모(실행 기록) 한 줄 — 「오타 맞춤: 킨치 → 치킨」 */
export const typoNote = (fixes: TypoFix[]): string => `오타 맞춤: ${fixes.map((f) => `${f.from} → ${f.to}`).join(', ')}`;
