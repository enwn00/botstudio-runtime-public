// 대화 한 턴의 구조화 로그와 지표.
//   - 로그: 대화 API(시작 · 입력) 한 번마다 JSON 한 줄. Fastify 의 pino 로거로 남겨 요청 id(reqId)가 저절로 붙는다.
//     고객이 한 말 · 폼 값은 넣지 않는다 — 어디로 갔는지(route) · 걸린 시간 · 결과만 남긴다.
//   - 지표: 최근 턴을 메모리에 들고 턴 수 · 지연 p50/p95 · 오류율을 센다(GET /internal/metrics). 서비스를 다시 띄우면 0 부터.
// 실행 기록(trace)에서 「어디로 갔나」를 읽는 규칙은 대화 평가(scripts/eval-chat-lib.ts)와 같은 것을 쓴다.
import { STAGES, type Stage } from './timing.ts';

export interface TraceLine { kind: string; text: string }
export interface ShownMessage { type: string; text?: string; sources?: string[]; via?: string }

/** 나누기 결과 — intent(바로 시작) · ask(되묻기) · handoff(상담사) · doc(문서) · none(근거 없음) · other(나누기를 거치지 않음: 폼 · 보기 · 시작) */
export type Route = 'intent' | 'ask' | 'handoff' | 'doc' | 'none' | 'other';
export const ROUTES: Route[] = ['intent', 'ask', 'handoff', 'doc', 'none', 'other'];

/**
 * 지표 · 로그의 route — 나누기를 거친 턴은 나누기 결과(Route, 대화 평가와 같은 값) 그대로,
 * 거치지 않은 턴(평가의 「other」)은 그 턴에 일한 노드 종류로 더 나눈다. 무거운 일부터 본다:
 * web(웹 콘텐츠) · list(목록 그리기 · 고르기) · tool(바깥 API) · search(시나리오 안 문서 검색 노드) · form(폼) · choice(보기) · flow(그 밖의 노드만 지남) · start(대화 시작 — 인트로 또는 가벼운 시작 흐름).
 * 노드도 돌지 않고 고객이 답한 것도 없으면(거절된 턴 등) other.
 */
export type NodeRoute = 'web' | 'list' | 'tool' | 'search' | 'form' | 'choice' | 'flow' | 'start';
export type TurnRoute = Exclude<Route, 'other'> | NodeRoute | 'other';
const NODE_ROUTES: NodeRoute[] = ['web', 'list', 'tool', 'search', 'form', 'choice', 'flow', 'start'];
export const TURN_ROUTES: TurnRoute[] = ['intent', 'ask', 'handoff', 'doc', 'none', ...NODE_ROUTES, 'other'];
const NODE_ROUTE_OF: Record<string, NodeRoute> = { web: 'web', list: 'list', tool: 'tool', doc: 'search', form: 'form', choice: 'choice' };

/**
 * 한 턴의 route.
 * @param split 나누기 결과(readTurn)
 * @param nodes 이번 턴에 돌린 노드 종류(engine 의 takeRanNodes)
 * @param answered 고객이 이번 턴에 답한 것 — 턴 앞에서 기다리던 것(form · choice · list · confirm), 없으면 null
 * @param starting 대화 시작 턴인가
 */
export function turnRoute(split: Route, nodes: readonly string[], answered: string | null, starting = false): TurnRoute {
  if (split !== 'other') return split;
  const kinds = new Set([...nodes, ...(answered ? [answered] : [])].map((k) => NODE_ROUTE_OF[k]).filter(Boolean));
  const heavy = NODE_ROUTES.find((r) => kinds.has(r));
  if (heavy) return heavy;
  return starting ? 'start' : nodes.length ? 'flow' : 'other';
}

export interface TurnRead { route: Route; intent: string | null; sources: string[]; llmFailures: number }

/** 한 턴 동안 새로 생긴 실행 기록과 봇 메시지를 읽는다 */
export function readTurn(trace: TraceLine[], messages: ShownMessage[]): TurnRead {
  let route: Route = 'other', intent: string | null = null;
  const split = trace.find((t) => t.kind === '나누기');
  if (split) {
    const label = split.text.split(' → ').slice(1).join(' → ');
    const m = /^인텐트 · (.+?) \(/.exec(label);
    if (m) { intent = m[1]; route = label.includes('되묻기') ? 'ask' : 'intent'; }
    else if (label.startsWith('상담사')) { intent = '상담사 연결'; route = 'handoff'; }
    else if (label.startsWith('문서')) route = 'doc';
    else route = 'none';
  }
  const sources = [...new Set(messages.filter((m) => m.type === 'bot').flatMap((m) => m.sources ?? []))];
  const llmFailures = trace.filter((t) => /언어 모델 실패|인텐트 보조 실패/.test(t.text)).length;
  return { route, intent, sources, llmFailures };
}

export const quantile = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };

/** ok: 2xx · rejected: 4xx(없는 대화 · 맞지 않는 입력 · 호출 제한) · error: 5xx */
export type TurnStatus = 'ok' | 'rejected' | 'error';
export const statusOf = (code: number): TurnStatus => (code >= 500 ? 'error' : code >= 400 ? 'rejected' : 'ok');

/** 로그 한 줄의 `turn` 칸 */
export interface TurnLog {
  /** start: 대화 시작 · input: 고객 입력 하나 */
  step: 'start' | 'input';
  /** 고객 입력의 종류(text · choice · form · pick …). 내용은 남기지 않는다 */
  input?: string;
  bot?: string;
  session?: string;
  release?: number;
  route: TurnRoute;
  /** 이번 턴에 돌린 노드 종류(겹치지 않게) */
  nodes?: string[];
  intent?: string | null;
  /** 붙인 근거 수 */
  sources?: number;
  llmFailures?: number;
  /** 턴이 끝난 뒤 대화가 기다리는 것 — form · choice · list · confirm, 끝났으면 ended, 아무것도 아니면 free */
  waiting?: string;
  /** 단계별 자기 시간(ms, timing.ts) — 그 턴에 있었던 단계만. model_load 는 다른 단계 안에 겹쳐 든 모델 싣기 시간 */
  stages?: Partial<Record<Stage, number>>;
  /** 모델 싣기(model_load)가 어느 단계 안에서였나(ms) — 그 단계 시간에서 싣기를 뺀 값을 보려고 */
  loads?: Partial<Record<Stage, number>>;
  status: TurnStatus;
  code: number;
  ms: number;
}

export interface MetricsSnapshot {
  /** 들고 있는 턴(최근 window 개)의 시간 범위 */
  since: string | null;
  turns: number;
  ok: number;
  rejected: number;
  errors: number;
  /** 5xx 비율(%, 소수 첫째 자리) */
  errorRate: number;
  latencyMs: { p50: number; p95: number; max: number };
  llmFailures: number;
  /** route 별 — 턴 수 · 지연 p50/p95 · 5xx 수와 비율(%). 대화 평가의 「other」는 web ~ flow · other 로 나뉘어 있다 */
  byRoute: Record<TurnRoute, RouteStats>;
  /** 단계별(timing.ts) — 창 안에서 그 단계가 있었던 턴 수와 그 단계 시간의 p50 · p95. route 와 따로 센다 */
  byStage: Record<Stage, StageStats>;
  /** 위 값을 세는 창의 크기(최근 몇 턴) */
  window: number;
  /** 창과 상관없이 서비스를 띄운 뒤 센 누적 값 — 다시 띄우면 0. 분위수는 모든 턴을 들고 있어야 해서 없고, 가장 긴 지연만 있다 */
  total: TotalStats;
}

export interface TotalStats {
  /** 첫 턴의 시각 */
  since: string | null;
  turns: number;
  ok: number;
  rejected: number;
  errors: number;
  errorRate: number;
  llmFailures: number;
  latencyMaxMs: number;
  byRoute: Record<TurnRoute, { turns: number; errors: number; errorRate: number }>;
}

export interface StageStats { turns: number; p50: number; p95: number }
export interface RouteStats { turns: number; p50: number; p95: number; errors: number; errorRate: number }
const rate = (n: number, of: number) => (of ? Math.round((n / of) * 1000) / 10 : 0);

/** 최근 턴 지표 — 메모리에 최근 window 개만 든다(오래된 것부터 버림) */
export class TurnMetrics {
  private readonly rows: { at: number; route: TurnRoute; status: TurnStatus; ms: number; llmFailures: number; stages?: Partial<Record<Stage, number>> }[] = [];
  private readonly window: number;
  private readonly now: () => number;
  /** 창 밖으로 버린 턴까지 센 누적 — 숫자 몇 개라 턴이 늘어도 메모리가 늘지 않는다 */
  private readonly total = {
    since: null as number | null, turns: 0, ok: 0, rejected: 0, errors: 0, llmFailures: 0, latencyMaxMs: 0,
    byRoute: Object.fromEntries(TURN_ROUTES.map((r) => [r, { turns: 0, errors: 0 }])) as Record<TurnRoute, { turns: number; errors: number }>,
  };
  constructor(window = 2000, now = () => Date.now()) { this.window = window; this.now = now; }

  record(t: Pick<TurnLog, 'route' | 'status' | 'ms' | 'llmFailures' | 'stages'>): void {
    const at = this.now(), llmFailures = t.llmFailures ?? 0, tot = this.total;
    this.rows.push({ at, route: t.route, status: t.status, ms: t.ms, llmFailures, ...(t.stages ? { stages: t.stages } : {}) });
    tot.since ??= at;
    tot.turns++;
    if (t.status === 'ok') tot.ok++; else if (t.status === 'rejected') tot.rejected++; else tot.errors++;
    tot.llmFailures += llmFailures;
    tot.latencyMaxMs = Math.max(tot.latencyMaxMs, t.ms);
    const r = tot.byRoute[t.route];
    r.turns++;
    if (t.status === 'error') r.errors++;
    if (this.rows.length > this.window) this.rows.splice(0, this.rows.length - this.window);
  }

  snapshot(): MetricsSnapshot {
    const rows = this.rows;
    const ms = rows.map((r) => r.ms);
    const count = (s: TurnStatus) => rows.filter((r) => r.status === s).length;
    const byRoute = Object.fromEntries(TURN_ROUTES.map((route) => {
      const mine = rows.filter((r) => r.route === route), xs = mine.map((r) => r.ms);
      const errors = mine.filter((r) => r.status === 'error').length;
      return [route, { turns: xs.length, p50: quantile(xs, 0.5), p95: quantile(xs, 0.95), errors, errorRate: rate(errors, xs.length) }];
    })) as MetricsSnapshot['byRoute'];
    return {
      since: rows.length ? new Date(rows[0].at).toISOString() : null,
      turns: rows.length,
      ok: count('ok'),
      rejected: count('rejected'),
      errors: count('error'),
      errorRate: rate(count('error'), rows.length),
      latencyMs: { p50: quantile(ms, 0.5), p95: quantile(ms, 0.95), max: ms.length ? Math.max(...ms) : 0 },
      llmFailures: rows.reduce((n, r) => n + r.llmFailures, 0),
      byRoute,
      byStage: Object.fromEntries(STAGES.map((stage) => {
        const xs = rows.flatMap((r) => (r.stages?.[stage] ? [r.stages[stage]] : []));
        return [stage, { turns: xs.length, p50: quantile(xs, 0.5), p95: quantile(xs, 0.95) }];
      })) as MetricsSnapshot['byStage'],
      window: this.window,
      total: this.totalSnapshot(),
    };
  }

  private totalSnapshot(): TotalStats {
    const t = this.total;
    return {
      since: t.since === null ? null : new Date(t.since).toISOString(),
      turns: t.turns, ok: t.ok, rejected: t.rejected, errors: t.errors, errorRate: rate(t.errors, t.turns),
      llmFailures: t.llmFailures, latencyMaxMs: t.latencyMaxMs,
      byRoute: Object.fromEntries(TURN_ROUTES.map((route) => {
        const r = t.byRoute[route];
        return [route, { turns: r.turns, errors: r.errors, errorRate: rate(r.errors, r.turns) }];
      })) as TotalStats['byRoute'],
    };
  }
}
