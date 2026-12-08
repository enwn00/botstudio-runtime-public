// 봇 운영 통계(4-ST) — 대화마다 남기는 작은 요약(session_facts)과 흐름 사건(session_flow_events)을 기간으로 모아 센다.
// 고객 말 · 변수 · 폼 값 · 대화 id 는 요약에도 응답에도 넣지 않는다. 흐름 · 노드는 id 로만 싣고, 이름은 관리자 화면이 그래프에서 찾는다.
import type { FlowEvent, Session } from './engine/engine.ts';
import { outcomeOf, type SessionOutcome } from './conversation.ts';

/** 고객 답을 기다리는 채로 이만큼(분) 입력이 없으면 「중간에 멈춤」, 그보다 짧으면 「진행 중」 */
export const STATS_IDLE_MIN = 30;
/** 한 번에 볼 수 있는 기간(일) */
export const MAX_STATS_RANGE_DAYS = 90;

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
const dateOfIndex = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** 저장소가 모아 준 줄 — 기간 안에 시작했고 고객 입력이 1번 이상인 대화만 */
export interface StatsRows {
  /** 날짜(kstDayIndex) · 결과 · 멈춤(기다리는 채로 STATS_IDLE_MIN 이 지남)마다 대화 수 */
  outcomes: { day: number; outcome: SessionOutcome; stalled: boolean; n: number }[];
  /** 멈춘 대화가 기다리던 자리마다 수 — 그 대화에 그 시나리오로 들어온 흐름 사건이 있는 것만 */
  drops: { flow: string; node: string; module: string | null; n: number }[];
  /** 흐름 사건 — in · done · handoff 는 흐름마다 대화 수(node 없음), stop 은 흐름 · 노드마다 일어난 수. 같은 흐름에서 상담사로 넘긴 대화의 done 은 뺀다 */
  events: { flow: string; kind: FlowEvent['kind']; node: string | null; module: string | null; n: number }[];
}

export interface StatsRange { from: string; to: string; fromMs: number; toMs: number }

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayIndexOf = (date: string): number | null => {
  if (!DATE_RE.test(date)) return null;
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== date ? null : Math.round(ms / DAY_MS);
};

/** 기간을 읽는다 — 한국 시간 날짜 둘(포함). 틀리면 사람이 읽을 까닭 */
export function parseRange(from: unknown, to: unknown, now = Date.now()): StatsRange | string {
  const a = typeof from === 'string' ? dayIndexOf(from) : null;
  const b = typeof to === 'string' ? dayIndexOf(to) : null;
  if (a === null || b === null) return '기간은 from · to 에 YYYY-MM-DD 꼴 날짜로 주세요.';
  if (a > b) return '시작일이 끝일보다 뒤에 있어요.';
  if (b > kstDayIndex(now)) return '오늘보다 뒤의 날짜는 고를 수 없어요.';
  if (b - a + 1 > MAX_STATS_RANGE_DAYS) return `기간은 ${MAX_STATS_RANGE_DAYS}일까지 고를 수 있어요.`;
  return { from: from as string, to: to as string, fromMs: a * DAY_MS - KST_MS, toMs: (b + 1) * DAY_MS - KST_MS };
}

const SOLVED: SessionOutcome[] = ['done', 'doc', 'answered'];
const MAX_NODES = 10;

export interface BotStats {
  botId: string;
  from: string;
  to: string;
  idleMin: number;
  generatedAt: string;
  /** stopped 는 그만두는 말로 단계를 멈춘 채 끝난 대화 수, stops 는 그만둠이 일어난 수(한 대화에 여러 번일 수 있다) */
  totals: { sessions: number; inProgress: number; done: number; doc: number; answered: number; handoff: number; waiting: number; stopped: number; missed: number; limited: number; stops: number };
  rates: { solved: number | null; handoff: number | null; dropped: number | null; missed: number | null };
  daily: { date: string; sessions: number; solved: number; handoff: number; dropped: number; missed: number; other: number }[];
  flows: { flowId: string; entered: number; done: number; handoff: number; dropped: number; stops: number; nodes: { nodeId: string; moduleId: string | null; dropped: number; stops: number }[] }[];
  flowsSince: string | null;
}

/** 모은 줄을 응답 모양으로. eventsSince 는 흐름 사건을 남기기 시작한 때(ms) — 기간 시작보다 뒤면 그날을 알린다 */
export function buildStats(botId: string, range: StatsRange, rows: StatsRows, eventsSince: number | null, now = Date.now()): BotStats {
  const totals = { sessions: 0, inProgress: 0, done: 0, doc: 0, answered: 0, handoff: 0, waiting: 0, stopped: 0, missed: 0, limited: 0, stops: 0 };
  const first = kstDayIndex(range.fromMs), last = kstDayIndex(range.toMs - 1);
  const daily = Array.from({ length: last - first + 1 }, (_, i) => ({ date: dateOfIndex(first + i), sessions: 0, solved: 0, handoff: 0, dropped: 0, missed: 0, other: 0 }));
  for (const r of rows.outcomes) {
    const day = daily[r.day - first];
    totals.sessions += r.n;
    if (r.outcome === 'waiting') {
      if (r.stalled) totals.waiting += r.n; else totals.inProgress += r.n;
    } else totals[r.outcome] += r.n;
    if (!day) continue;
    day.sessions += r.n;
    if (SOLVED.includes(r.outcome)) day.solved += r.n;
    else if (r.outcome === 'handoff') day.handoff += r.n;
    else if (r.outcome === 'waiting' && r.stalled) day.dropped += r.n;
    else if (r.outcome === 'missed') day.missed += r.n;
    else day.other += r.n;
  }
  const base = totals.sessions - totals.inProgress;
  const rate = (n: number) => (base > 0 ? Math.round((n / base) * 10_000) / 10_000 : null);

  type FlowRow = BotStats['flows'][number] & { byNode: Map<string, { nodeId: string; moduleId: string | null; dropped: number; stops: number }> };
  const flows = new Map<string, FlowRow>();
  const flowOf = (id: string) => {
    let f = flows.get(id);
    if (!f) flows.set(id, (f = { flowId: id, entered: 0, done: 0, handoff: 0, dropped: 0, stops: 0, nodes: [], byNode: new Map() }));
    return f;
  };
  const nodeOf = (f: FlowRow, node: string, module: string | null) => {
    const key = `${module ?? ''}\u0000${node}`;
    let n = f.byNode.get(key);
    if (!n) f.byNode.set(key, (n = { nodeId: node, moduleId: module, dropped: 0, stops: 0 }));
    return n;
  };
  for (const e of rows.events) {
    const f = flowOf(e.flow);
    if (e.kind === 'in') f.entered += e.n;
    else if (e.kind === 'done') f.done += e.n;
    else if (e.kind === 'handoff') f.handoff += e.n;
    else {
      f.stops += e.n;
      totals.stops += e.n;
      if (e.node) nodeOf(f, e.node, e.module).stops += e.n;
    }
  }
  // 멈춘 대화는 시나리오로 들어온 사건이 있는 흐름에만 붙인다 — 「못 알아들었을 때」 흐름은 표에 넣지 않는다(사건이 없는 대화는 저장소가 이미 뺐다)
  for (const d of rows.drops) {
    const f = flows.get(d.flow);
    if (!f?.entered) continue;
    f.dropped += d.n;
    nodeOf(f, d.node, d.module).dropped += d.n;
  }
  const list = [...flows.values()]
    .filter((f) => f.entered > 0)
    .sort((a, b) => b.entered - a.entered || (a.flowId < b.flowId ? -1 : 1))
    .map(({ byNode, ...f }) => ({
      ...f,
      nodes: [...byNode.values()].sort((a, b) => b.dropped + b.stops - (a.dropped + a.stops) || (a.nodeId < b.nodeId ? -1 : 1)).slice(0, MAX_NODES),
    }));
  return {
    botId,
    from: range.from,
    to: range.to,
    idleMin: STATS_IDLE_MIN,
    generatedAt: new Date(now).toISOString(),
    totals,
    rates: { solved: rate(totals.done + totals.doc + totals.answered), handoff: rate(totals.handoff), dropped: rate(totals.waiting), missed: rate(totals.missed) },
    daily,
    flows: list,
    flowsSince: eventsSince !== null && eventsSince > range.fromMs ? dateOfIndex(kstDayIndex(eventsSince)) : null,
  };
}

/**
 * GET /internal/bots/:botId/stats 응답의 계약(JSON Schema) — 관리자 화면(설계 서비스를 거쳐)이 보는 모양.
 * 고객용 대화 API 문서(openapi.ts)에는 넣지 않는다(내부 경로라서). test/stats.test.ts 가 실제 응답을 이 스키마로 검사한다 —
 * 칸을 더하거나 바꾸면 여기도 고쳐야 통과한다. 모르는 칸(고객 말 · 대화 id 등)은 받지 않는다(additionalProperties: false)
 */
const count = { type: 'integer', minimum: 0 } as const;
const ratio = { type: ['number', 'null'], minimum: 0, maximum: 1 } as const;
const date = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } as const;
const closed = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
export const botStatsSchema = closed({
  botId: { type: 'string' },
  from: date,
  to: date,
  idleMin: count,
  generatedAt: { type: 'string' },
  totals: closed(Object.fromEntries(['sessions', 'inProgress', 'done', 'doc', 'answered', 'handoff', 'waiting', 'stopped', 'missed', 'limited', 'stops'].map((k) => [k, count]))),
  rates: closed({ solved: ratio, handoff: ratio, dropped: ratio, missed: ratio }),
  daily: { type: 'array', items: closed({ date, sessions: count, solved: count, handoff: count, dropped: count, missed: count, other: count }) },
  flows: {
    type: 'array',
    items: closed({
      flowId: { type: 'string' }, entered: count, done: count, handoff: count, dropped: count, stops: count,
      nodes: { type: 'array', maxItems: 10, items: closed({ nodeId: { type: 'string' }, moduleId: { type: ['string', 'null'] }, dropped: count, stops: count }) },
    }),
  },
  flowsSince: { anyOf: [date, { type: 'null' }] },
});
