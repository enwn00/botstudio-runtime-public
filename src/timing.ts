// 한 턴 안의 단계별 시간 — 턴 로그 한 줄(`turn.stages`)과 지표(`byStage`)에 남긴다.
//   - 대화 API 핸들러가 턴마다 기록기를 하나 만들어 그 안에서 엔진을 돌린다(AsyncLocalStorage). 엔진 · 지식 · 모델 클라이언트는
//     기록기를 인자로 받지 않고 timed() 로 감싸기만 한다 — 기록기가 없으면(관리자 미리보기 · 시험) 그냥 돈다.
//   - 단계 시간은 「자기 시간」이다: 단계 안에서 다른 단계를 부르면 그 시간은 안쪽 단계에만 센다(search 안의 embed · answer 등).
//     그래서 단계 시간을 더하면 턴 시간을 넘지 않는다(동시에 돈 단계가 있으면 넘을 수 있다).
//   - model_load 는 따로 센 값이다: 모델 응답이 알려 준 모델 싣기 시간(Ollama 의 load_duration)으로, embed · intent_assist · answer 안에 이미 들어 있다.
//   - 이름과 밀리초만 남긴다. 고객이 한 말 · 값은 넣지 않는다.
import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * classify(발화 나누기 — 규칙 · 낱말 점수, 안에서 부른 embed · search · intent_assist 는 뺀 자기 시간) · embed(질문 임베딩) ·
 * search(문서 찾기 — 임베딩 · 답 만들기를 뺀 나머지: 낱말 찾기 · 순위 · 조각 옮기기) · intent_assist(인텐트 보조 모델) ·
 * rewrite(이어지는 질문 다시 쓰기 모델) · answer(답 만들기 모델) · ground(근거 뒤 검사) ·
 * tool(API 도구 호출 — 도구 노드 · 폼 검증 · 목록 · 보기 불러오기, 예시 API 포함) · web(웹 콘텐츠 페이지 가져오기) ·
 * other(그 밖 — 엔진이 턴을 돈 시간에서 위 단계를 뺀 나머지: 노드 실행 · 상태 정리) · model_load(위 단계 안의 모델 싣기, 겹쳐 셈)
 */
export type Stage = 'classify' | 'embed' | 'search' | 'intent_assist' | 'rewrite' | 'list_ask' | 'answer' | 'ground' | 'tool' | 'web' | 'other' | 'model_load';
export const STAGES: Stage[] = ['classify', 'embed', 'search', 'intent_assist', 'rewrite', 'list_ask', 'answer', 'ground', 'tool', 'web', 'other', 'model_load'];
/** 재어 넣는 단계 — other(나머지) · model_load(겹쳐 셈)는 따로 정한다 */
export type TimedStage = Exclude<Stage, 'other' | 'model_load'>;

export class StageTimer {
  private readonly ms = new Map<Stage, number>();
  private readonly loadsIn = new Map<Stage, number>();
  add(stage: Stage, ms: number): void { this.ms.set(stage, (this.ms.get(stage) ?? 0) + Math.max(0, ms)); }
  /** 모델 싣기 — model_load 합계에 더하고, 어느 단계 안에서였는지도 따로 든다 */
  addLoad(inStage: Stage | null, ms: number): void {
    this.add('model_load', ms);
    if (inStage) this.loadsIn.set(inStage, (this.loadsIn.get(inStage) ?? 0) + ms);
  }
  /** 단계별 모델 싣기(ms) — answer 에서 싣기를 뺀 시간을 볼 때 쓴다. 싣기가 있었던 단계만 */
  loads(): Partial<Record<Stage, number>> {
    return Object.fromEntries(STAGES.filter((s) => (this.loadsIn.get(s) ?? 0) > 0).map((s) => [s, Math.round(this.loadsIn.get(s)!)]));
  }
  /** 턴 전체(엔진이 돈 시간)에서 잰 단계를 뺀 나머지를 other 로 둔다 — 동시에 돈 단계로 합이 넘으면 0(남기지 않음) */
  finish(totalMs: number): void {
    let used = 0;
    for (const [stage, ms] of this.ms) if (stage !== 'model_load' && stage !== 'other') used += ms;
    this.ms.set('other', Math.max(0, totalMs - used));
  }
  /** 0 보다 큰 단계만, 밀리초 정수로 */
  result(): Partial<Record<Stage, number>> {
    return Object.fromEntries(STAGES.filter((s) => (this.ms.get(s) ?? 0) > 0).map((s) => [s, Math.round(this.ms.get(s)!)]));
  }
}

interface Frame { timer: StageTimer; child: number; stage: Stage | null }
const current = new AsyncLocalStorage<Frame>();

/** 기록기 안에서 fn 을 돌린다 — 대화 API 핸들러가 한 턴을 감싼다 */
export const withTimer = <T>(timer: StageTimer, fn: () => Promise<T>): Promise<T> => current.run({ timer, child: 0, stage: null }, fn);

/** 한 단계를 잰다. 기록기가 없으면 그냥 돈다 */
export async function timed<T>(stage: TimedStage, fn: () => Promise<T> | T): Promise<T> {
  const parent = current.getStore();
  if (!parent) return fn();
  const frame: Frame = { timer: parent.timer, child: 0, stage };
  const started = performance.now();
  try {
    return await current.run(frame, fn);
  } finally {
    const elapsed = performance.now() - started;
    parent.timer.add(stage, elapsed - frame.child);
    parent.child += elapsed;
  }
}

/** 모델 응답이 알려 준 싣기 시간(밀리초)을 더한다 — 단계 시간과 겹쳐 센다 */
export function noteModelLoad(ms: number): void {
  const frame = current.getStore();
  if (ms > 0 && frame) frame.timer.addLoad(frame.stage, ms);
}

/** Ollama 응답의 load_duration(나노초) → 밀리초 */
export const ollamaLoadMs = (body: { load_duration?: unknown }) => (typeof body.load_duration === 'number' ? body.load_duration / 1e6 : 0);
