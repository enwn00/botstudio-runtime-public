// 공개 채널의 고객 식별 토큰 — 고객사 서버가 서명해 챗봇 페이지에 넘기고, 실행 서비스가 검증한 뒤 sys_customer_id 에 넣는다.
// 모양: base64url(JSON {bot, sub, exp}) + "." + base64url(HMAC-SHA256(키, 앞부분)). exp 는 초 단위 유닉스 시각.
// 키(CUSTOMER_TOKEN_SECRET)가 없으면 토큰을 읽지 않는다. 틀린 토큰은 막지 않고 없는 것으로 본다(고객 화면이라 대화는 연다).
import { createHmac, timingSafeEqual } from 'node:crypto';

/** 토큰을 받는 가장 긴 수명 — 고객사가 만료를 멀리 두어도 하루 넘게 쓰지 못한다 */
export const CUSTOMER_TOKEN_MAX_SEC = 24 * 3600;
/** 고객 식별값의 모양 — 영문 · 숫자와 . _ @ : + - 만, 100자까지 */
export const CUSTOMER_ID_RE = /^[A-Za-z0-9._@:+-]{1,100}$/;
const TOKEN_MAX = 600;

export type CustomerTokenResult = { ok: true; id: string } | { ok: false; why: 'malformed' | 'signature' | 'bot' | 'expired' | 'too_long' | 'id' };

const sign = (secret: string, payload: string) => createHmac('sha256', secret).update(`customer-token:${payload}`).digest('base64url');

/** 토큰을 만든다 — 고객사 서버가 할 일을 시험 · 문서 예시로 보이려는 것 */
export function signCustomerToken(secret: string, claims: { bot: string; sub: string; exp: number }): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${payload}.${sign(secret, payload)}`;
}

/** 토큰을 검증한다 — 서명 · 봇 · 만료 · 수명 · 값 모양을 모두 본 뒤에만 id 를 돌려준다 */
export function verifyCustomerToken(token: unknown, secret: string, botId: string, now = Date.now()): CustomerTokenResult {
  if (typeof token !== 'string' || token.length > TOKEN_MAX) return { ok: false, why: 'malformed' };
  const [payload, mac, extra] = token.split('.');
  if (!payload || !mac || extra !== undefined) return { ok: false, why: 'malformed' };
  const want = Buffer.from(sign(secret, payload)), given = Buffer.from(mac);
  if (want.length !== given.length || !timingSafeEqual(want, given)) return { ok: false, why: 'signature' };
  let claims: unknown;
  try { claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return { ok: false, why: 'malformed' }; }
  if (!claims || typeof claims !== 'object') return { ok: false, why: 'malformed' };
  const { bot, sub, exp } = claims as Record<string, unknown>;
  if (bot !== botId) return { ok: false, why: 'bot' };
  if (typeof exp !== 'number' || !Number.isFinite(exp)) return { ok: false, why: 'malformed' };
  const sec = Math.floor(now / 1000);
  if (exp <= sec) return { ok: false, why: 'expired' };
  if (exp - sec > CUSTOMER_TOKEN_MAX_SEC) return { ok: false, why: 'too_long' };
  if (typeof sub !== 'string' || !CUSTOMER_ID_RE.test(sub)) return { ok: false, why: 'id' };
  return { ok: true, id: sub };
}
