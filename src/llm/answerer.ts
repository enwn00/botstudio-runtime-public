// 답을 만드는 곳 — 검색한 근거 조각만으로 답하고, 어느 조각을 인용했는지 함께 돌려준다.
import type { Hit } from '../knowledge/search.ts';

export type AnswerResult =
  /** cited 는 인용한 조각의 순번(hits 의 index) */
  | { kind: 'answered'; text: string; cited: number[]; model: string; ms: number; usage?: { input: number; output: number } }
  /** 근거로 답할 수 없다고 했거나, 답에 인용이 하나도 없다 — 내보내지 않는다 */
  | { kind: 'no_answer'; reason: string; model: string; ms: number }
  /** 안전 분류기가 거절했다 */
  | { kind: 'refused'; reason: string; model: string; ms: number }
  /** 시간 초과 · 연결 실패 · API 오류 */
  | { kind: 'failed'; reason: string; model: string; ms: number };

export interface Answerer {
  /** 화면 · /health 에 보여 줄 이름(모델) */
  readonly name: string;
  readonly fake: boolean;
  /**
   * 받은 조각으로 답할 수 있는지 스스로 판단하는가. 언어 모델은 「근거로 답할 수 없음」이라고 할 수 있지만(true),
   * 조각 옮기기는 받은 조각을 그대로 옮길 뿐이다(false) — 그때는 지식 서비스가 근거를 더 엄하게 본다.
   */
  readonly verifies: boolean;
  /** timeoutMs — 이 호출에 줄 수 있는 시간(한 턴의 대기 예산에서 남은 것). 없으면 제공자의 기본 시간 제한 */
  answer(input: { question: string; hits: Hit[]; timeoutMs?: number }): Promise<AnswerResult>;
}

/**
 * 조각 옮기기 — 언어 모델 없이 돌릴 때(키 없는 모드) 쓴다. 가장 앞선 근거 조각을 그대로 옮기고 그 조각을 인용한다.
 * 문장을 새로 짓지 않으므로 문서에 없는 말을 할 수 없다. 근거가 충분한지는 부르기 전에 지식 서비스가 거른다
 * (벡터가 있으면 유사도 기준, 없으면 낱말 근거 기준).
 */
export class ExtractiveAnswerer implements Answerer {
  readonly name = 'extractive';
  readonly fake = true;
  readonly verifies = false;

  async answer({ hits }: { question: string; hits: Hit[] }): Promise<AnswerResult> {
    if (!hits.length) return { kind: 'no_answer', reason: '근거 조각이 없음', model: this.name, ms: 0 };
    return { kind: 'answered', text: hits[0].chunk.text, cited: [0], model: this.name, ms: 0 };
  }
}

/**
 * 가짜 답 — 테스트에서 쓴다. 질문과 낱말이 겹치는 가장 가까운 조각을 그대로 옮기고 그 조각을 인용한다.
 * 겹치는 낱말이 있는 조각이 없으면 답하지 않는다 — 테스트용 해시 벡터는 뜻을 모르고 말끝(「있어요」)만 닮아도 가까워지므로,
 * 진짜 모델이 「근거로 답할 수 없다」고 하는 경우를 이렇게 흉내 낸다.
 * script 를 주면 그 결과를 돌려준다(인용 없음 · 거절 · 실패를 시험할 때).
 */
export class FakeAnswerer implements Answerer {
  readonly name = 'fake-extractive';
  readonly fake = true;
  readonly verifies = true;
  /** 받은 질문들 — 개인정보가 가려져 왔는지 테스트가 본다 */
  readonly questions: string[] = [];
  private readonly script?: (input: { question: string; hits: Hit[] }) => AnswerResult | undefined;

  constructor(script?: (input: { question: string; hits: Hit[] }) => AnswerResult | undefined) {
    this.script = script;
  }

  async answer(input: { question: string; hits: Hit[] }): Promise<AnswerResult> {
    this.questions.push(input.question);
    const scripted = this.script?.(input);
    if (scripted) return scripted;
    const at = input.hits.findIndex((h) => h.bm25 > 0);
    if (at < 0) return { kind: 'no_answer', reason: '질문과 낱말이 겹치는 근거 조각이 없음(가짜 답)', model: this.name, ms: 0 };
    return { kind: 'answered', text: input.hits[at].chunk.text, cited: [at], model: this.name, ms: 0 };
  }
}
