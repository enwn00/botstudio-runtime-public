// 실행 서비스가 가진 데이터: 받은 스냅샷(릴리스)과 대화 세션. 저장 방식은 이 모양 뒤에 숨긴다(테스트는 메모리, 실제는 MySQL).
import type { Session } from '../engine/engine.ts';
import type { Snapshot } from '../snapshot.ts';
import type { StatsRows } from '../stats.ts';

export interface SessionRecord {
  id: string;
  botId: string;
  /** 대화를 시작할 때의 릴리스. 도중에 새로 공개돼도 하던 대화는 이 버전으로 끝낸다 */
  release: number;
  /** 저장할 때마다 1씩 오른다. 같은 세션에 입력 둘이 동시에 오면 늦은 쪽이 거절된다 */
  rev: number;
  state: Session;
  /** 대화를 시작한 때 · 마지막으로 바뀐 때(ms). 저장소가 읽어 줄 때만 있다 — 저장할 때는 보지 않는다 */
  createdAt?: number;
  updatedAt?: number;
}

/**
 * AI 봇 만들기 한 번의 실행 기록(에이전트와의 대화). 키는 담지 않는다.
 * state 는 실행이 정하는 모양(ai-builder/runs.ts 의 AiRunState) — 저장소는 JSON 으로만 다룬다.
 * 정한 날(기본 30일)이 지나면 지운다(removeOldAiRuns).
 */
export interface AiRunRecord {
  id: string;
  botId: string;
  /** running: 도는 중 · waiting: 관리자 확인 · 말을 기다림 · ended: 끝남(까닭은 state 에) */
  status: 'running' | 'waiting' | 'ended';
  state: Record<string, unknown>;
  /** 저장소가 읽어 줄 때만 있다(ms) */
  createdAt?: number;
  updatedAt?: number;
}

/** 다른 요청이 먼저 이 세션을 바꿨다 */
export class Conflict extends Error {}

export interface Store {
  /** 릴리스를 저장한다(같은 번호를 다시 보내면 덮어쓴다). 지금 고객에게 나가는 릴리스 번호를 돌려준다 */
  putRelease(snapshot: Snapshot): Promise<number>;
  /** 번호가 가장 큰 릴리스 */
  currentRelease(botId: string): Promise<Snapshot | null>;
  release(botId: string, release: number): Promise<Snapshot | null>;
  /** 봇마다 지금 나가는 릴리스 */
  currentReleases(): Promise<Snapshot[]>;
  /** 봇을 내린다 — 릴리스를 모두 지운다. 하던 대화는 더 이어 가지 못한다 */
  removeBot(botId: string): Promise<void>;
  /**
   * 이 봇의 옛 릴리스를 지운다. 번호가 큰 것부터 keep 개와, 하던 대화(세션)가 묶여 있는 릴리스는 남긴다 —
   * 지금 나가는 릴리스와 진행 중인 대화는 건드리지 않는다. 지운 수를 돌려준다
   */
  removeOldReleases(botId: string, keep: number): Promise<number>;
  /**
   * 남아 있는 어느 릴리스에도 없는 조각의 벡터를 지운다. 만든 지 minAgeMs 가 안 된 것은 두고(막 받은 릴리스가 저장되기 전일 수 있다),
   * 지운 수를 돌려준다. 잘못 지워도 다음에 찾을 때 다시 임베딩한다
   */
  removeUnusedVectors(minAgeMs: number): Promise<number>;
  createSession(record: SessionRecord): Promise<void>;
  session(id: string): Promise<SessionRecord | null>;
  /** record.rev 가 저장된 것과 같을 때만 저장하고 rev 를 올린다. 다르면 Conflict */
  saveSession(record: SessionRecord): Promise<void>;
  /**
   * 이 봇의 대화 가운데 고객이 한 번이라도 입력한 것을, 최근에 바뀐 순으로 limit 개까지(대화 기록 화면).
   * sinceMs 를 주면 그 뒤에 바뀐 것만(통계). 그린 결과(목록 카드 · 행)는 빠질 수 있다(MySQL 은 읽지 않는다) — 요약 · 통계에만 쓴다
   */
  recentSessions(botId: string, limit: number, sinceMs?: number): Promise<SessionRecord[]>;
  /** 마지막으로 바뀐 지 idleMs 가 넘은 대화 세션을 지운다. 지운 수를 돌려준다 */
  removeIdleSessions(idleMs: number): Promise<number>;
  /**
   * 통계(4-ST) — 기간 [fromMs, toMs) 안에 시작했고 고객 입력이 1번 이상인 대화의 요약 · 흐름 사건을 모은 줄.
   * stalledBeforeMs 보다 앞에 마지막 입력이 있는 기다림은 「멈춤」이다. 요약 · 사건은 대화를 저장할 때마다 남고(createSession · saveSession),
   * 오래된 대화를 지워도(removeIdleSessions) 남는다. 봇을 내리면(removeBot) 함께 지운다
   */
  statsRows(botId: string, fromMs: number, toMs: number, stalledBeforeMs: number): Promise<StatsRows>;
  /** 흐름 사건을 남기기 시작한 때(ms) — 그 앞의 대화에는 사건이 없다. 처음부터 남겼으면 null */
  eventsSince(): Promise<number | null>;
  /**
   * 지식 조각의 임베딩 벡터 — 조각 내용(hash)과 임베딩 모델(model, 차원 포함)마다 하나. 없는 것은 결과에 빠진다.
   * 내용이 같으면 릴리스가 바뀌어도 다시 임베딩하지 않는다. 옛 릴리스로 하던 대화도 이 벡터로 찾는다.
   */
  vectors(model: string, hashes: string[]): Promise<Map<string, Float32Array>>;
  /** 벡터를 넣는다. 이미 있으면 그대로 둔다(같은 내용 · 같은 모델이면 같은 벡터다) */
  putVectors(model: string, entries: { hash: string; vector: Float32Array }[]): Promise<void>;
  /**
   * 하루 사용량을 1 늘린다 — 날짜(YYYY-MM-DD) · 종류(언어 모델 · 임베딩)마다. limit 에 이미 닿았으면 늘리지 않고 ok=false.
   * 동시에 여러 요청이 와도 limit 을 넘지 않는다. limit 이 0 이면 제한 없이 센다. 재시작해도 남는다(MySQL).
   */
  takeDaily(day: string, kind: string, limit: number): Promise<{ ok: boolean; used: number }>;
  /** 그날의 종류별 사용량 */
  daily(day: string): Promise<Record<string, number>>;
  /** AI 봇 만들기 실행 기록 — 만들기 · 덮어쓰기 · 읽기 */
  createAiRun(record: AiRunRecord): Promise<void>;
  saveAiRun(record: AiRunRecord): Promise<void>;
  aiRun(id: string): Promise<AiRunRecord | null>;
  /** 이 봇의 실행 기록을 최근 순으로 limit 개까지(state 는 빼고) */
  /** 최근 실행 — state 에는 prompt · waitingFor 만 담는다 */
  recentAiRuns(botId: string, limit: number): Promise<AiRunRecord[]>;
  /** 마지막으로 바뀐 지 maxAgeMs 가 지난 실행 기록을 지운다. 지운 수를 돌려준다 */
  removeOldAiRuns(maxAgeMs: number): Promise<number>;
  close(): Promise<void>;
}

/**
 * 대화 상태에서 그린 결과(목록 카드 · 행)를 떼어 낸다 — 저장소는 이것을 다른 칸에 두어, 대화 기록 목록 · 통계(상태를 수백~천 개 읽는다)가 무거운 부분을 읽지 않게 한다.
 * 떼어 낸 것은 메시지 순번 → 그 메시지의 list · items. 떼어 낼 것이 없으면 null
 */
export function splitRich(state: Session): { light: Session; rich: Record<string, { list?: unknown; items?: unknown; web?: unknown }> | null } {
  const rich: Record<string, { list?: unknown; items?: unknown; web?: unknown }> = {};
  const msgs = state.msgs.map((m, i) => {
    if (m.who === 'web' && m.web) {
      rich[i] = { web: m.web };
      const rest = { ...m };
      delete rest.web;
      return rest;
    }
    if (m.who !== 'list' || (!m.list && !m.items)) return m;
    rich[i] = { ...(m.list ? { list: m.list } : {}), ...(m.items ? { items: m.items } : {}) };
    const rest = { ...m };
    delete rest.list;
    delete rest.items;
    return rest;
  });
  return Object.keys(rich).length ? { light: { ...state, msgs }, rich } : { light: state, rich: null };
}

/** 떼어 둔 그린 결과를 다시 붙인다 */
export function joinRich(light: Session, rich: Record<string, { list?: unknown; items?: unknown; web?: unknown }> | null | undefined): Session {
  if (!rich) return light;
  return { ...light, msgs: light.msgs.map((m, i) => (rich[i] ? { ...m, ...rich[i] } as typeof m : m)) };
}
