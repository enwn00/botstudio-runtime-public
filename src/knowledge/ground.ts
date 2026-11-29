// 언어 모델이 만든 답의 뒤 검사 — 인용 번호만으로는 「질문에 있던 값을 근거 없이 되풀이한 답」을 막지 못한다(작은 로컬 모델에서 실제로 나옴:
// 「L 사이즈 재고 몇 개?」 → 「L 사이즈 재고는 구매 가능」, 조각에는 「사이즈별 재고는 수집하지 않음」). 그래서 답을 내보내기 전에 세 가지를 본다.
//   1. 인용한 조각이 질문의 근거인가 — 키 없는 모드가 조각을 그대로 옮길 때와 같은 규칙(드문 낱말이 있고 낱말 겹침이 기준 이상, 또는 뜻이 훨씬 가까움).
//      그리고 질문의 낱말이 찾은 다른 조각에는 있는데 인용한 조각에는 없으면 다른 것을 답한 것으로 본다(「세탁」을 물었는데 「소재」 조각으로 답함).
//   2. 답에 나온 규격 · 수치(숫자, 영문 한두세 글자)가 인용한 조각에 글 그대로 있는가 — 없으면 지어낸 값으로 본다.
//   3. 답의 내용 낱말 가운데 인용한 조각에 있는 몫이 기준 이상인가.
// 어느 제공자에나 걸 수 있다. Claude 는 자체 인용이 있어 기본으로 끄고, Ollama 는 기본으로 켠다(LLM_GROUND_CHECK).
import type { Hit } from './search.ts';
import { contentWords, isQuantity, wordIn, wordSource } from './text.ts';

/** 답의 내용 낱말 가운데 인용한 조각에 있어야 하는 몫. 사례 셋(지어낸 답 0.31 · 0.64, 멀쩡한 답 0.8 이상)으로 고른 값 — 실제 모델 답으로 다시 잰다 */
export const MIN_ANSWER_SUPPORT = 0.5;

export type GroundVerdict = { ok: true; support: number } | { ok: false; reason: string; support: number };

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

/**
 * 답을 내보내도 되는가. groundedQuestion 은 1번(인용 조각이 질문의 근거인가)을 지식 서비스가 판정해 넘긴 것이고,
 * missingQuestionWords 는 그때 인용 조각에 없던 질문의 낱말(실행 기록용)
 */
export function checkAnswer({ answer, cited, groundedQuestion, missingQuestionWords, others = [], predicates = [] }: { answer: string; cited: Hit[]; groundedQuestion: boolean; missingQuestionWords: string[]; others?: Hit[]; predicates?: string[] }): GroundVerdict {
  const source = sourceOf(cited);
  const words = contentWords(answer);
  const support = words.length ? words.filter((w) => wordIn(w, source)).length / words.length : 0;
  const round = (n: number) => Math.round(n * 100);
  if (!groundedQuestion) {
    const what = missingQuestionWords.length ? `질문의 ${missingQuestionWords.slice(0, 3).map((w) => `「${w}」`).join(' · ')}${missingQuestionWords.length > 3 ? ' 등' : ''}이 근거 조각에 없음` : '인용한 조각이 질문의 근거로 약함';
    return { ok: false, reason: `근거 뒤 검사 — ${what}`, support };
  }
  // 질문의 낱말(수량 · 용언 말고)이 찾은 다른 조각에는 있고 인용한 조각에는 없다 — 문서가 그것을 다루는데 다른 조각으로 답했다
  const elsewhere = others.length ? sourceOf(others) : null;
  const offTopic = elsewhere ? missingQuestionWords.filter((w) => !isQuantity(w) && !predicates.includes(w) && wordIn(w, elsewhere)) : [];
  if (offTopic.length) return { ok: false, reason: `근거 뒤 검사 — 질문의 ${offTopic.slice(0, 3).map((w) => `「${w}」`).join(' · ')}이 인용한 조각에 없음(찾은 다른 조각에 있음 — 다른 것을 답함)`, support };
  const text = flat(cited.map((h) => `${h.chunk.heading}\n${h.chunk.text}`).join('\n'));
  const invented = specTokens(answer).filter((t) => !hasToken(t, text));
  if (invented.length) return { ok: false, reason: `근거 뒤 검사 — 답의 ${invented.slice(0, 3).map((t) => `「${t}」`).join(' · ')}이 인용한 조각에 없음(지어낸 값으로 봄)`, support };
  if (support < MIN_ANSWER_SUPPORT) return { ok: false, reason: `근거 뒤 검사 — 답의 내용 낱말 중 인용한 조각에 있는 것이 ${round(support)}%(기준 ${round(MIN_ANSWER_SUPPORT)}%)`, support };
  return { ok: true, support };
}

/** 질문의 내용 낱말 가운데 조각들에 없는 것(실행 기록에 「질문의 ○○ 가 근거 조각에 없음」으로) */
export function missingWords(question: string, hits: Hit[]): string[] {
  const source = sourceOf(hits);
  return contentWords(question).filter((w) => !wordIn(w, source));
}

/**
 * 모델이 실패해 조각을 그대로 옮길 때 고를 조각 — 융합 순위 1위가 아니라 낱말 근거가 가장 큰 것(같으면 원래 순서).
 * 「가디건 세탁은 어떻게 해?」에서 뜻으로는 「소재」가 1위여도, 질문의 낱말이 모두 있는 「세탁 · 취급」을 옮긴다.
 */
export function bestForCopy(hits: Hit[]): Hit[] {
  const score = (h: Hit) => (h.specific ? 1 : 0) * 10 + h.coverage;
  return hits.map((h, i) => ({ h, i })).sort((a, b) => score(b.h) - score(a.h) || a.i - b.i).map((x) => x.h);
}
