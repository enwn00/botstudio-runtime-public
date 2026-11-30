// 대화 알림 — 고객이 챗봇 화면을 열어 새 대화를 시작하거나 상담사 연결로 넘어가면 운영자의 메신저로 짧게 알린다.
// { "text": "…" } 를 POST 로 받는 주소(슬랙 Incoming Webhook 등, NOTIFY_WEBHOOK_URL)면 된다.
//
// 고객이 쓴 말 · 넘긴 값 · 고객 주소는 보내지 않는다 — 봇 이름 · 시각 · 대화 번호 앞 6자리만 간다.
// 보내기는 응답을 기다리게 하지 않는다. 실패해도 대화는 그대로이고 기록에 한 줄만 남긴다(주소는 비밀이라 적지 않는다).
import { createHash } from 'node:crypto';

export type NotifyEvent = 'start' | 'handoff';
export const NOTIFY_EVENTS: NotifyEvent[] = ['start', 'handoff'];

export interface Notifier {
  /** 새 대화가 시작됐다. visitor 는 고객 주소 — 같은 사람이 다시 시작한 것을 가려내는 데만 쓰고 보내지 않는다 */
  sessionStarted(info: { botId: string; botName: string; sessionId: string; visitor: string }): void;
  /** 대화가 상담사 연결로 넘어갔다 */
  handedOff(info: { botId: string; botName: string; sessionId: string }): void;
}

/** 알림을 끈 때 */
export const noNotifier: Notifier = { sessionStarted() {}, handedOff() {} };

export interface WebhookNotifierOptions {
  url: string;
  /** 알릴 봇 id. 비면 모든 봇 */
  bots?: string[];
  /** 알릴 일. 기본은 둘 다 */
  events?: NotifyEvent[];
  /** 같은 고객 주소가 이 시간(분) 안에 다시 시작한 대화는 알리지 않는다 — 새로 고침 · 「처음부터」마다 울리지 않게. 0 이면 매번 */
  quietMinutes?: number;
  /** 한 시간에 보낼 최대 수. 넘으면 그 시간에는 보내지 않고 다음 알림에 빠진 수를 붙인다. 0 이면 제한 없음 */
  perHour?: number;
  timeZone?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  now?: () => number;
  log?: (message: string) => void;
}

const HOUR_MS = 3_600_000;
/** 「다시 시작」을 가려내려고 들고 있는 고객 수의 상한 — 넘으면 오래된 것부터 버린다 */
const MAX_VISITORS = 2000;

/** 슬랙 글에서 문법으로 읽히는 세 글자를 바꾼다(https://docs.slack.dev/messaging/formatting-message-text) */
export const slackEscape = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** 11/30(월) 11:05 */
export function stamp(at: number, timeZone: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('ko-KR', { timeZone, month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(at)).map((p) => [p.type, p.value]));
  return `${parts.month}/${parts.day}(${parts.weekday}) ${parts.hour}:${parts.minute}`;
}

export class WebhookNotifier implements Notifier {
  private readonly url: string;
  private readonly bots: Set<string>;
  private readonly events: Set<NotifyEvent>;
  private readonly quietMs: number;
  private readonly perHour: number;
  private readonly timeZone: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  /** 봇 · 고객(주소의 해시)마다 마지막으로 알린 시각 */
  private readonly lastStart = new Map<string, number>();
  private hourStart = 0;
  private sentInHour = 0;
  private dropped = 0;
  private readonly inFlight = new Set<Promise<void>>();

  constructor({ url, bots = [], events = NOTIFY_EVENTS, quietMinutes = 30, perHour = 30, timeZone = 'Asia/Seoul', timeoutMs = 5000, fetchFn = fetch, now = Date.now, log = () => {} }: WebhookNotifierOptions) {
    this.url = url;
    this.bots = new Set(bots);
    this.events = new Set(events);
    this.quietMs = quietMinutes * 60_000;
    this.perHour = perHour;
    this.timeZone = timeZone;
    this.timeoutMs = timeoutMs;
    this.fetchFn = fetchFn;
    this.now = now;
    this.log = log;
  }

  sessionStarted({ botId, botName, sessionId, visitor }: { botId: string; botName: string; sessionId: string; visitor: string }): void {
    if (!this.wants('start', botId)) return;
    const at = this.now();
    const key = botId + ':' + createHash('sha256').update(visitor).digest('base64url').slice(0, 16);
    const last = this.lastStart.get(key);
    if (this.quietMs > 0 && last !== undefined && at - last < this.quietMs) return;
    this.lastStart.delete(key);
    this.lastStart.set(key, at);
    if (this.lastStart.size > MAX_VISITORS) this.lastStart.delete(this.lastStart.keys().next().value!);
    this.send(`[${slackEscape(botName)}] 새 대화가 시작됐어요 — ${stamp(at, this.timeZone)} · 대화 ${sessionId.slice(0, 6)}`, at);
  }

  handedOff({ botId, botName, sessionId }: { botId: string; botName: string; sessionId: string }): void {
    if (!this.wants('handoff', botId)) return;
    const at = this.now();
    this.send(`[${slackEscape(botName)}] 고객이 상담사 연결을 요청했어요 — ${stamp(at, this.timeZone)} · 대화 ${sessionId.slice(0, 6)}`, at);
  }

  /** 보내는 중인 알림이 다 끝날 때까지 기다린다(시험 · 종료용) */
  async flush(): Promise<void> {
    await Promise.all([...this.inFlight]);
  }

  private wants(event: NotifyEvent, botId: string): boolean {
    return this.events.has(event) && (this.bots.size === 0 || this.bots.has(botId));
  }

  private send(text: string, at: number): void {
    if (at - this.hourStart >= HOUR_MS) { this.hourStart = at; this.sentInHour = 0; }
    if (this.perHour > 0 && this.sentInHour >= this.perHour) { this.dropped++; return; }
    this.sentInHour++;
    if (this.dropped > 0) { text += ` (앞서 ${this.dropped}건은 한 시간 상한 ${this.perHour}건에 걸려 알리지 않았어요)`; this.dropped = 0; }
    const job = this.post(text).finally(() => this.inFlight.delete(job));
    this.inFlight.add(job);
  }

  private async post(text: string): Promise<void> {
    try {
      const response = await this.fetchFn(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) this.log(`대화 알림을 보내지 못했습니다: HTTP ${response.status}`);
    } catch (error) {
      // 오류 문장에는 주소가 섞일 수 있어 종류(TimeoutError · ENOTFOUND …)만 적는다
      const code = (error as { cause?: { code?: unknown } }).cause?.code;
      this.log(`대화 알림을 보내지 못했습니다: ${error instanceof Error ? error.name : 'error'}${typeof code === 'string' ? ' ' + code : ''}`);
    }
  }
}
