// 언어 모델이 만든 답의 뒤 검사 — 인용 번호만으로는 「질문에 있던 값을 근거 없이 되풀이한 답」을 막지 못한다(작은 로컬 모델에서 실제로 나옴:
// 「L 사이즈 재고 몇 개?」 → 「L 사이즈 재고는 구매 가능」, 조각에는 「사이즈별 재고는 수집하지 않음」). 그래서 답을 내보내기 전에 세 가지를 본다.
//   1. 인용한 조각이 질문의 근거인가 — 키 없는 모드가 조각을 그대로 옮길 때와 같은 규칙(드문 낱말이 있고 낱말 겹침이 기준 이상, 또는 뜻이 훨씬 가까움).
//      그리고 질문의 낱말이 찾은 다른 조각에는 있는데 인용한 조각에는 없으면 다른 것을 답한 것으로 본다(「세탁」을 물었는데 「소재」 조각으로 답함).
//   2. 답에 나온 규격 · 수치(숫자, 영문 한두세 글자)가 인용한 조각에 글 그대로 있는가 — 없으면 지어낸 값으로 본다.
//   3. 답의 내용 낱말 가운데 인용한 조각에 있는 몫이 기준 이상인가.
// 어느 제공자에나 걸 수 있다. Claude 는 자체 인용이 있어 기본으로 끄고, Ollama 는 기본으로 켠다(LLM_GROUND_CHECK).
import type { Hit } from './search.ts';
import { typoClose, typoLimits } from '../engine/typo.ts';
import { contentWords, isQuantity, predicateWords, wordIn, wordSource, type WordSource } from './text.ts';

/** 답의 내용 낱말 가운데 인용한 조각에 있어야 하는 몫. 사례 셋(지어낸 답 0.31 · 0.64, 멀쩡한 답 0.8 이상)으로 고른 값 — 실제 모델 답으로 다시 잰다 */
export const MIN_ANSWER_SUPPORT = 0.5;

export type GroundVerdict = { ok: true; support: number } | { ok: false; reason: string; support: number };

/**
 * 질문의 내용 낱말 가운데 찾은 조각 어디에도 없는 것 — 「적립금 유효기간 있어요?」의 「유효기간」. 문서가 다루지 않는 것을 물은 것이라
 * 언어 모델에 넘기면 「명시되지 않았다」거나 옆 조각(생일 바우처 · 해외배송)으로 그럴듯하게 답한다 — 모델을 부르기 전에 답하지 않는다.
 * 용언(걸리나요) · 수량은 세지 않는다. 고객과 문서가 다르게 쓰는 말(물빨래 ↔ 물세탁)은 같은 무리(봇 엔터티의 대표값 · 동의어)의 다른 말이 있으면 있다고 본다
 */
export function absentQuestionWords(question: string, hits: Hit[], { predicates = [], groups = [] }: { predicates?: string[]; groups?: string[][] } = {}): { absent: string[]; nouns: string[] } {
  const source = sourceOf(hits);
  const kept = questionNouns(question, predicates);
  return { absent: kept.filter((w) => !nounIn(w, source, groups)), nouns: kept };
}

/** 질문의 명사 꼴 낱말 — 용언 어미로 끝나는 말(쌓여요 · 쓰려면 · 받을 · 입었던)과 기능어(따로 · 만에)는 문서가 무엇을 다루는지와 관계없다. 수량도 뺀다 */
// 가린 개인정보 표시([휴대폰 번호])는 고객이 한 말이 아니다 — 「번호」가 문서에 없다고 막지 않게 먼저 지운다(3-2).
// 한 글자 명사에 「은 · 는」이 붙은 두 글자 말(방은 · 돈은 · 차는)도 뺀다 — 한 글자로는 문서가 다루는지 가릴 수 없다(contentWords 가 한 글자를 빼는 것과 같은 까닭)
export function questionNouns(question: string, predicates: string[] = []): string[] {
  const said = String(question).toLowerCase().replace(/\[[^\]\n]{1,12}\]/g, ' ');
  const nouns = [...said.matchAll(/[가-힣a-z0-9]+/g)].map((m) => m[0]).filter((raw) => !PREDICATE_END.test(raw) && !rieulEnding(raw) && !FUNCTION_WORDS.has(raw) && !/^[가-힣][은는]$/.test(raw)).flatMap((raw) => contentWords(raw));
  return [...new Set(nouns)].filter((w) => !isQuantity(w) && !predicates.includes(w));
}

/**
 * 명사 하나가 글에 있는가 — 그대로 있거나, 같은 무리(봇 엔터티의 대표값 · 동의어: 물빨래 ↔ 물세탁 · 반팔 ↔ t-shirt)의 다른 말이 있거나,
 * 합성어의 뒷부분(세 글자 이상: 롱스커트 ↔ 스커트)이 있으면. 두 글자 뒷부분은 너무 흔해(유효기간 ↔ 배송 기간) 보지 않는다
 */
export function nounIn(w: string, source: WordSource, groups: string[][]): boolean {
  if (wordIn(w, source)) return true;
  if (groupOf(w, groups).some((m) => memberIn(m, source))) return true;
  if (w.length >= 4 && Array.from({ length: w.length - 3 }, (_, i) => w.slice(i + 1)).some((t) => wordIn(t, source))) return true;
  return typoIn(w, source.text);
}

/** 무리의 말 하나가 글에 있는가 — 한 글자 말(앱)은 낱말 조각으로 잡히지 않아, 낱말 머리에 그대로 있는지 본다(「앱의 QR 코드」) */
const memberIn = (m: string, source: WordSource): boolean =>
  contentWords(m).some((c) => wordIn(c, source)) || (/^[가-힣]$/.test(m) && new RegExp(`(?<![가-힣a-z0-9])${m}`).test(source.text));

/** w 와 같은 무리(봇 엔터티의 대표값 · 동의어, 흔한 바꿔 말하기)의 말들 — w 자신도 들어 있다. 없으면 빈 배열 */
export const groupOf = (w: string, groups: string[][]): string[] =>
  groups.filter((g) => g.some((m) => m.replace(/\s+/g, '').toLowerCase() === w || contentWords(m).includes(w))).flat();

/**
 * 오타 — 네 글자 이상(TYPO_LONG_FROM) 한글 낱말이 글에 같은 글자 수의 가까운 말로 있으면 있다고 본다(비빌번호 ↔ 비밀번호, 3-2).
 * 거리는 대화 엔진의 봇 낱말 오타 맞추기(engine/typo.ts)와 같은 자모 거리다. 문서 글은 낱말이 많아 짧은 말은 우연히 가까운 것이 잡히므로
 * 세 글자 이하는 보지 않는다(소회의실 ↔ 대회의실은 자모 거리 4 라 맞지 않는다)
 */
function typoIn(w: string, text: string): boolean {
  if (w.length < typoLimits().longFrom || !/^[가-힣]+$/.test(w)) return false;
  for (const run of text.match(/[가-힣]+/g) ?? []) {
    for (let i = 0; i + w.length <= run.length; i++) if (typoClose(w, run.slice(i, i + w.length))) return true;
  }
  return false;
}

/**
 * 문서 말로 바꿔 찾기 — 질문의 명사가 문서 어디에도 없지만 같은 무리의 다른 말이 문서에 있으면 그 말을 돌려준다(3-2).
 * 「인터넷은 어떻게 연결해요?」 → [와이파이, 네트워크] — 고객의 말만으로는 낱말 점수가 0 이고 뜻도 기준 밑이라, 문서의 와이파이 조각을 찾지 못했다.
 * 찾는 말(낱말 · 임베딩)에만 덧붙인다. 「문서가 다루지 않는 것」 판정 · 근거 뒤 검사는 고객이 한 말 그대로 본다
 */
export function docWordsFor(question: string, vocab: WordSource, groups: string[][]): string[] {
  const out: string[] = [];
  for (const w of questionNouns(question, predicateWords(question))) {
    if (wordIn(w, vocab)) continue;
    for (const m of groupOf(w, groups)) if (!out.includes(m) && memberIn(m, vocab)) out.push(m);
  }
  return out;
}

/** 인용한 조각이 질문의 명사를 덮는 몫(명사가 없으면 1) — 낱말 겹침 · 유사도로는 근거가 약해 보여도(군말이 많은 질문) 명사를 대부분 덮으면 근거로 본다 */
export function nounCoverage(question: string, cited: Hit[], { predicates = [], groups = [] }: { predicates?: string[]; groups?: string[][] } = {}): number {
  const nouns = questionNouns(question, predicates);
  if (!nouns.length) return 1;
  const source = sourceOf(cited);
  return nouns.filter((w) => nounIn(w, source, groups)).length / nouns.length;
}

/**
 * 문서가 다루지 않는 것을 물었다고 볼 만큼 빠졌는가 — 질문의 명사 가운데 절반 이상이 찾은 조각 어디에도 없을 때.
 * 하나라도 빠지면 막는 규칙은 고객과 문서의 표기 차이(상자 ↔ 박스 · 블루태그 ↔ Blue Tag)로 맞는 답을 절반 가까이 막았다(평가 44문항 30 → 17).
 * 「적립금 유효기간」(2개 중 1개) · 「군부대로도 배송돼요」(1개 중 1개)는 막고, 「따로 주문한 두 건을 한 상자로」(3개 중 1개)는 통과시킨다
 */
export const ABSENT_SHARE = 0.5;
export const mostlyAbsent = ({ absent, nouns }: { absent: string[]; nouns: string[] }): boolean => absent.length > 0 && absent.length / nouns.length >= ABSENT_SHARE;

/** 용언 어미로 끝나는 말(한국어 문의에 흔한 꼴) — 「무게 · 재고」처럼 이 글자로 끝나는 명사도 빠지지만, 빠지면 검사가 느슨해질 뿐 맞는 답을 막지는 않는다 */
// 「도 · 서」는 조사(로도 · 에서)로도 끝나므로 용언 꼴(어도 · 해서)일 때만
// 「는」은 조사(주차는)로도 끝나므로 받침 없는 용언 줄기 뒤(가는 · 쓰는 · 들어가는)일 때만
const PREDICATE_END = /(요|려면|으면|면|나|니|까|죠|지|고|야|래|게|네|는데|은데|인데|던|든|다|어|아|여|해|돼|봐|줘|함|음|[어아여해와워가]서|[어아여해와워가]도|[가오하되쓰보주]는)$/;
/** 「ㄹ」 받침으로 끝나는 두 글자 이상의 말 — 관형형 용언(받을 · 할 · 쓸 · 입을). 「겨울 · 가을」 같은 명사도 빠지지만 검사가 느슨해질 뿐이다 */
const rieulEnding = (raw: string) => { const c = raw.charCodeAt(raw.length - 1) - 0xac00; return raw.length >= 2 && c >= 0 && c < 11172 && c % 28 === 8; };
/** 기능어 — 조사가 붙은 대명사 · 묻는 말 */
const FUNCTION_WORDS = new Set(['안에', '안으로', '뭘로', '뭐로', '무엇으로', '어디로', '어디서', '어디에', '언제까지', '얼마까지', '얼마나', '몇일', '며칠', '이걸로', '그걸로', '저걸로', '여기서', '거기서',
  '만에', '전에', '후에', '그만', '장에', '걸로', '나서', '바로', '따로', '같이', '함께', '먼저', '나중에', '다른', '다른걸로', '이번', '이번에', '정말', '진짜', '혹시', '아직', '벌써', '계속', '그냥', '이미', '느낌', '한번', '두번']);

/**
 * 흔한 바꿔 말하기 — 고객은 줄여 쓰거나 입말로 묻고(비번 · 공짜 · 프린트) 문서는 바른 말로 쓴다(비밀번호 · 무료 · 인쇄).
 * 봇 엔터티의 동의어와 같은 자리(「문서에 없는 질문 낱말」 판정)에 더한다. 어느 봇에나 맞는 일상어만 둔다 — 업종 낱말은 봇 엔터티에 적는다.
 * 1-3 평가(공유오피스 봇 50문항)에서 맞는 답을 막던 표기 차이에서 골랐다
 */
export const COMMON_SYNONYMS: string[][] = [
  ['비밀번호', '비번', '패스워드'],
  ['와이파이', 'wifi', '무선 인터넷', '인터넷', '네트워크'],
  ['무료', '공짜'],
  ['요금', '가격', '금액', '비용'],
  ['인쇄', '프린트', '출력'],
  ['주말', '토요일', '일요일'],
  ['휴대폰', '핸드폰', '스마트폰', '휴대전화', '모바일', '앱'],
  // 3-2 — 2026-12-04 평가에서 바꿔 말한 지식 질문을 막던 표기 차이
  ['당일', '그날', '24시간 이내'],
  ['장비', '비품', '기기', '설비'],
];

const sourceOf = (hits: Hit[]) => wordSource(hits.map((h) => `${h.chunk.heading}\n${h.chunk.text}`).join('\n'));
const flat = (text: string) => text.toLowerCase().replace(/(\d),(?=\d{3}(?!\d))/g, '$1');

/** 답에 나온 규격 · 수치 — 숫자(쉼표는 뗀다)와 영문 1~3글자 낱말(사이즈 · 규격 표기) */
export function specTokens(answer: string): string[] {
  const text = flat(answer);
  const numbers = [...text.matchAll(/(?<![\d.])\d+(?:\.\d+)?(?![\d.])/g)].map((m) => m[0]);
  const codes = [...text.matchAll(/(?<![a-z0-9])[a-z]{1,3}(?![a-z0-9])/g)].map((m) => m[0]);
  return [...new Set([...numbers, ...codes])];
}

const hasToken = (token: string, text: string) =>
  new RegExp(/^\d/.test(token) ? `(?<![\\d.])${token.replace('.', '\\.')}(?![\\d.])` : `(?<![a-z0-9])${token}(?![a-z0-9])`).test(text);

/** 고유어 수 — 「두 시간」 · 「세 명」처럼 고객이 수를 글로 적을 때(하나 ~ 열아홉) */
const NATIVE_DIGITS: Record<string, number> = { 한: 1, 하나: 1, 두: 2, 둘: 2, 세: 3, 셋: 3, 석: 3, 네: 4, 넷: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9 };
function nativeNumber(word: string): number | null {
  const m = /^(열)?(한|하나|두|둘|세|셋|석|네|넷|다섯|여섯|일곱|여덟|아홉)?$/.exec(word);
  if (!m || (!m[1] && !m[2])) return null;
  return (m[1] ? 10 : 0) + (m[2] ? NATIVE_DIGITS[m[2]] : 0);
}
/** 글에 나온 수 — 숫자(쉼표는 뗀 글)와 낱말로 적은 고유어 수 */
const numbersIn = (text: string): number[] => [
  ...[...text.matchAll(/(?<![\d.])\d+(?:\.\d+)?(?![\d.])/g)].map((m) => Number(m[0])),
  ...[...text.matchAll(/[가-힣]+/g)].map((m) => nativeNumber(m[0])).filter((n): n is number => n !== null),
];
/**
 * 조각의 값과 질문의 수로 셈한 값 — 「대회의실 두 시간 빌리면 얼마예요」에 「120,000원」(60,000 × 2)은 지어낸 값이 아니다(3-5).
 * 조각의 값 × 질문의 수, 조각의 값 ± 질문의 수, 조각의 값의 퍼센트 몫과 그만큼 뺀 값(「10% 할인」 → 35,000 의 31,500)만 본다.
 * 두 수 모두 조각이나 질문에 글로 있어야 하므로, 아무 데도 없는 수를 만든 답은 그대로 막힌다
 */
export function derivedNumbers(chunkText: string, question: string): Set<string> {
  const base = numbersIn(chunkText), asked = numbersIn(flat(question));
  const out = new Set<string>();
  const put = (n: number) => { if (Number.isFinite(n) && n > 0) out.add(String(Math.round(n * 100) / 100)); };
  for (const a of base) {
    for (const q of asked) { put(a * q); put(a + q); put(a - q); }
    for (const p of base) if (p > 0 && p < 100 && p !== a) { put((a * p) / 100); put((a * (100 - p)) / 100); }
  }
  return out;
}

/**
 * 답을 내보내도 되는가. groundedQuestion 은 1번(인용 조각이 질문의 근거인가)을 지식 서비스가 판정해 넘긴 것이고,
 * missingQuestionWords 는 그때 인용 조각에 없던 질문의 낱말(실행 기록용)
 */
export function checkAnswer({ answer, cited, groundedQuestion, missingQuestionWords, questionWords, question = '', others = [], predicates = [], groups = [] }: { answer: string; cited: Hit[]; groundedQuestion: boolean; missingQuestionWords: string[]; questionWords?: string[]; question?: string; others?: Hit[]; predicates?: string[]; groups?: string[][] }): GroundVerdict {
  const source = sourceOf(cited);
  const words = contentWords(answer);
  // 답이 고객의 말(프린트)로 조각의 말(인쇄)을 옮겨 적은 것은 지어낸 것이 아니다 — 같은 무리의 말이 조각에 있으면 있다고 본다(3-2)
  const support = words.length ? words.filter((w) => wordIn(w, source) || groupOf(w, groups).some((m) => memberIn(m, source))).length / words.length : 0;
  const round = (n: number) => Math.round(n * 100);
  if (!groundedQuestion) {
    const what = missingQuestionWords.length ? `질문의 ${missingQuestionWords.slice(0, 3).map((w) => `「${w}」`).join(' · ')}${missingQuestionWords.length > 3 ? ' 등' : ''}이 근거 조각에 없음` : '인용한 조각이 질문의 근거로 약함';
    return { ok: false, reason: `근거 뒤 검사 — ${what}`, support };
  }
  // 질문의 낱말(수량 · 용언 말고)이 찾은 다른 조각에는 있고 인용한 조각에는 없다 — 문서가 그것을 다루는데 다른 조각으로 답했다.
  // 다른 조각은 하나씩 본다 — 여러 조각을 합쳐 보면 낱말 조각이 이 조각 저 조각에서 모여 없는 말이 있다고 나온다(「영업시간」 ↔ 「영업일」 + 「운영 시간」, 3-5).
  // 그리고 그 조각이 질문의 낱말을 인용한 조각만큼은 덮어야 「그쪽이 질문의 답」이다. 질문의 다른 명사를 인용한 조각이 더 많이 덮으면
  // 빠진 말은 고객이 문서와 다르게 쓴 말일 뿐이다(「판교 지점은 차 몇 시간까지 공짜예요」의 「지점」 — 주차 조각이 판교 · 공짜 · 시간을 덮음)
  // 덮는 몫은 질문의 내용 낱말 전부(용언 꼴 「공짜예요」 포함, 수량 빼고)로 센다 — 명사만 세면 「판교 · 지점」 1 대 1 로 비긴다
  const asked = (questionWords ?? missingQuestionWords).filter((w) => !isQuantity(w));
  const covers = (src: WordSource) => asked.filter((w) => nounIn(w, src, groups)).length;
  const citedCover = covers(source);
  const offTopic = [...new Set(others.flatMap((h) => {
    const src = sourceOf([h]);
    const there = missingQuestionWords.filter((w) => !isQuantity(w) && !predicates.includes(w) && wordIn(w, src));
    return there.length && covers(src) >= citedCover ? there : [];
  }))];
  if (offTopic.length) return { ok: false, reason: `근거 뒤 검사 — 질문의 ${offTopic.slice(0, 3).map((w) => `「${w}」`).join(' · ')}이 인용한 조각에 없음(찾은 다른 조각에 있음 — 다른 것을 답함)`, support };
  const text = flat(cited.map((h) => `${h.chunk.heading}\n${h.chunk.text}`).join('\n'));
  const derived = derivedNumbers(text, question);
  const invented = specTokens(answer).filter((t) => !hasToken(t, text) && !derived.has(t));
  if (invented.length) return { ok: false, reason: `근거 뒤 검사 — 답의 ${invented.slice(0, 3).map((t) => `「${t}」`).join(' · ')}이 인용한 조각에 없음(지어낸 값으로 봄)`, support };
  if (support < MIN_ANSWER_SUPPORT) return { ok: false, reason: `근거 뒤 검사 — 답의 내용 낱말 중 인용한 조각에 있는 것이 ${round(support)}%(기준 ${round(MIN_ANSWER_SUPPORT)}%)`, support };
  return { ok: true, support };
}

/** 질문의 내용 낱말 가운데 조각들에 없는 것(실행 기록에 「질문의 ○○ 가 근거 조각에 없음」으로) */
export function missingWords(question: string, hits: Hit[], { predicates = [], groups = [] }: { predicates?: string[]; groups?: string[][] } = {}): string[] {
  const source = sourceOf(hits);
  // 명사 꼴만 — 「받을 · 만든」 같은 용언이 다른 조각에만 있다고 「다른 것을 답함」으로 보지 않는다
  return questionNouns(question, predicates).filter((w) => !nounIn(w, source, groups));
}

/**
 * 모델이 실패해 조각을 그대로 옮길 때 고를 조각 — 융합 순위 1위가 아니라 낱말 근거가 가장 큰 것(같으면 원래 순서).
 * 「가디건 세탁은 어떻게 해?」에서 뜻으로는 「소재」가 1위여도, 질문의 낱말이 모두 있는 「세탁 · 취급」을 옮긴다.
 */
export function bestForCopy(hits: Hit[]): Hit[] {
  const score = (h: Hit) => (h.specific ? 1 : 0) * 10 + h.coverage;
  return hits.map((h, i) => ({ h, i })).sort((a, b) => score(b.h) - score(a.h) || a.i - b.i).map((x) => x.h);
}
