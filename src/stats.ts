// 봇 운영 통계(4-ST) — 대화마다 남기는 작은 요약(session_facts)과 흐름 사건(session_flow_events)을 기간으로 모아 센다.
// 고객 말 · 변수 · 폼 값 · 대화 id 는 요약에도 응답에도 넣지 않는다. 흐름 · 노드는 id 로만 싣고, 이름은 관리자 화면이 그래프에서 찾는다.
import type { FlowEvent, Session } from './engine/engine.ts';
import { outcomeOf, type SessionOutcome } from './conversation.ts';

const DAY_MS = 86_400_000;
/** 한국 시간(UTC+9) — 날짜는 한국 시간 자정으로 나눈다 */
const KST_MS = 9 * 3_600_000;

/** 대화 하나의 요약 — 저장할 때마다 고쳐 쓴다 */
export interface SessionFacts {
  /** 고객이 입력한 횟수(0 이면 통계에서 뺀다) */
  turns: number;
  outcome: SessionOutcome;
  /** outcome 이 waiting 일 때 기다리는 단계 — 바깥 시나리오 · 노드 · (모듈 안이면) 모듈 */
  waitFlow: string | null;
  waitNode: string | null;
  waitModule: string | null;
}

export function factsOf(s: Session): SessionFacts {
  const outcome = outcomeOf(s);
  const step = s.wait?.type === 'confirm' ? s.wait.from : s.wait;
  const outer = step ? (s.stack[0]?.flow ?? step.flow) : null;
  return {
    turns: s.msgs.filter((m) => m.who === 'me').length,
    outcome,
    waitFlow: outcome === 'waiting' && step ? outer : null,
    waitNode: outcome === 'waiting' && step ? step.node : null,
    waitModule: outcome === 'waiting' && step && step.flow !== outer ? step.flow : null,
  };
}

/** 대화에 쌓인 흐름 사건 — 저장소는 순번(seq)으로 한 번만 넣는다 */
export const eventsOf = (s: Session): FlowEvent[] => s.events ?? [];

/** 한국 시간 날짜 번호(1970-01-01 = 0) */
export const kstDayIndex = (ms: number): number => Math.floor((ms + KST_MS) / DAY_MS);

/** 저장소가 모아 준 줄 — 기간 안에 시작했고 고객 입력이 1번 이상인 대화만 */
export interface StatsRows {
  /** 날짜(kstDayIndex) · 결과 · 멈춤(기다리는 채로 STATS_IDLE_MIN 이 지남)마다 대화 수 */
  outcomes: { day: number; outcome: SessionOutcome; stalled: boolean; n: number }[];
  /** 멈춘 대화가 기다리던 자리마다 수 */
  drops: { flow: string; node: string; module: string | null; n: number }[];
  /** 흐름 사건 — in · done · handoff 는 흐름마다 대화 수(node 없음), stop 은 흐름 · 노드마다 일어난 수 */
  events: { flow: string; kind: FlowEvent['kind']; node: string | null; module: string | null; n: number }[];
}

