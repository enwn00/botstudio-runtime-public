// 대화 한 턴의 구조화 로그와 지표.
//   - 로그: 대화 API(시작 · 입력) 한 번마다 JSON 한 줄. Fastify 의 pino 로거로 남겨 요청 id(reqId)가 저절로 붙는다.
//     고객이 한 말 · 폼 값은 넣지 않는다 — 어디로 갔는지(route) · 걸린 시간 · 결과만 남긴다.
//   - 지표: 최근 턴을 메모리에 들고 턴 수 · 지연 p50/p95 · 오류율을 센다(GET /internal/metrics). 서비스를 다시 띄우면 0 부터.
// 실행 기록(trace)에서 「어디로 갔나」를 읽는 규칙은 대화 평가(scripts/eval-chat-lib.ts)와 같은 것을 쓴다.

export interface TraceLine { kind: string; text: string }
export interface ShownMessage { type: string; text?: string; sources?: string[]; via?: string }

/** 나누기 결과 — intent(바로 시작) · ask(되묻기) · handoff(상담사) · doc(문서) · none(근거 없음) · other(나누기를 거치지 않음: 폼 · 보기 · 시작) */
export type Route = 'intent' | 'ask' | 'handoff' | 'doc' | 'none' | 'other';
export const ROUTES: Route[] = ['intent', 'ask', 'handoff', 'doc', 'none', 'other'];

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
  route: Route;
  intent?: string | null;
  /** 붙인 근거 수 */
  sources?: number;
  llmFailures?: number;
  /** 턴이 끝난 뒤 대화가 기다리는 것 — form · choice · list · confirm, 끝났으면 ended, 아무것도 아니면 free */
  waiting?: string;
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
  byRoute: Record<Route, { turns: number; p50: number; p95: number }>;
}

/** 최근 턴 지표 — 메모리에 최근 window 개만 든다(오래된 것부터 버림) */
export class TurnMetrics {
  private readonly rows: { at: number; route: Route; status: TurnStatus; ms: number; llmFailures: number }[] = [];
  private readonly window: number;
  private readonly now: () => number;
  constructor(window = 2000, now = () => Date.now()) { this.window = window; this.now = now; }

  record(t: Pick<TurnLog, 'route' | 'status' | 'ms' | 'llmFailures'>): void {
    this.rows.push({ at: this.now(), route: t.route, status: t.status, ms: t.ms, llmFailures: t.llmFailures ?? 0 });
    if (this.rows.length > this.window) this.rows.splice(0, this.rows.length - this.window);
  }

  snapshot(): MetricsSnapshot {
    const rows = this.rows;
    const ms = rows.map((r) => r.ms);
    const count = (s: TurnStatus) => rows.filter((r) => r.status === s).length;
    const byRoute = Object.fromEntries(ROUTES.map((route) => {
      const xs = rows.filter((r) => r.route === route).map((r) => r.ms);
      return [route, { turns: xs.length, p50: quantile(xs, 0.5), p95: quantile(xs, 0.95) }];
    })) as MetricsSnapshot['byRoute'];
    return {
      since: rows.length ? new Date(rows[0].at).toISOString() : null,
      turns: rows.length,
      ok: count('ok'),
      rejected: count('rejected'),
      errors: count('error'),
      errorRate: rows.length ? Math.round((count('error') / rows.length) * 1000) / 10 : 0,
      latencyMs: { p50: quantile(ms, 0.5), p95: quantile(ms, 0.95), max: ms.length ? Math.max(...ms) : 0 },
      llmFailures: rows.reduce((n, r) => n + r.llmFailures, 0),
      byRoute,
    };
  }
}
