// 대화 API 호출 제한 — 한 주소가 정한 시간 안에 부를 수 있는 횟수를 센다(고정 창).
// 프로세스 메모리에 세므로, 실행 서비스를 여러 대 띄우면 대마다 따로 센다. 그때는 Redis 같은 공용 저장소로 옮긴다.

export interface RateLimitOptions {
  /** 창 하나에서 받을 수 있는 횟수 */
  max: number;
  /** 창의 길이(ms) */
  windowMs: number;
  /** 지금 시각(ms) — 테스트가 시간을 흘려 보낼 때 바꿔 넣는다 */
  now?: () => number;
}

export type RateDecision = { allowed: true; remaining: number } | { allowed: false; retryAfterSeconds: number };

/** 오래된 창을 이만큼 쌓이면 한 번 치운다 */
const PRUNE_AT = 10_000;

export class RateLimiter {
  private windows = new Map<string, { count: number; resetAt: number }>();
  private max: number;
  private windowMs: number;
  private now: () => number;

  constructor({ max, windowMs, now = Date.now }: RateLimitOptions) {
    if (!Number.isInteger(max) || max < 1) throw new Error('호출 제한 횟수는 1 이상의 정수여야 합니다.');
    if (!(windowMs > 0)) throw new Error('호출 제한 창의 길이는 0보다 커야 합니다.');
    this.max = max;
    this.windowMs = windowMs;
    this.now = now;
  }

  /** key(보통 고객 주소)가 한 번 더 불러도 되는지 보고, 되면 센다 */
  take(key: string): RateDecision {
    const now = this.now();
    if (this.windows.size >= PRUNE_AT) this.prune(now);
    let window = this.windows.get(key);
    if (!window || window.resetAt <= now) {
      window = { count: 0, resetAt: now + this.windowMs };
      this.windows.set(key, window);
    }
    if (window.count >= this.max) return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((window.resetAt - now) / 1000)) };
    window.count++;
    return { allowed: true, remaining: this.max - window.count };
  }

  private prune(now: number): void {
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key);
    }
  }
}
