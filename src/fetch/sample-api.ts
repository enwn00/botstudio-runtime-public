// 예시 API — 예시 API 도구(catalog.ts SAMPLE_TOOLS)가 부르는 흉내 응답. 실행 서비스 안에서 바로 답하고 네트워크로 나가지 않는다(따로 띄울 서버가 없다).
// 주소는 https://sample-api.invalid/… 다. .invalid 는 실제로 있을 수 없는 이름(RFC 6761)이라 바깥 어디로도 가지 않는다.
// 입력 폼의 제출 시 검증(결과 코드 판정)을 실제 연동 없이 보여 주려는 것이다.
// 상태 코드와 JSON 본문을 진짜 API 처럼 돌려준다: 2xx 인데 결과 코드가 실패인 것, 404, 500, 시간 초과까지.
import { FetchError } from './safe-fetch.ts';

export const SAMPLE_API_HOST = 'sample-api.invalid';

export const isSampleUrl = (raw: string): boolean => {
  try { return new URL(raw).hostname.toLowerCase() === SAMPLE_API_HOST; } catch { return false; }
};

/** 쿠폰 확인 — 제출 시 검증(결과 코드 판정)의 예. 2xx 에 result 가 OK 면 통과, 그 밖은 업무 실패 · 시스템 오류 */
function checkCoupon(body: Record<string, unknown>): { status: number; data: unknown } {
  const code = String(body.code ?? '').trim().toUpperCase(), branch = String(body.branch ?? '').trim().toUpperCase();
  if (code === 'TIMEOUT') throw new FetchError('timeout', '예시 API: 시간 초과(흉내)');
  if (code === 'ERROR') return { status: 500, data: { message: '예시 API 내부 오류(흉내)' } };
  if (code === 'USED10') return { status: 200, data: { result: 'E101', message: '이미 사용한 쿠폰이에요.' } };
  if (code === 'GANGNAM10' && branch !== 'GN') return { status: 200, data: { result: 'E102', message: '강남점에서만 쓸 수 있는 쿠폰이에요.' } };
  const coupons: Record<string, { name: string; until: string }> = {
    WELCOME20: { name: '첫 달 이용료 20% 할인', until: '2027-06-30' },
    GANGNAM10: { name: '강남점 10% 할인', until: '2027-03-31' },
  };
  const found = coupons[code];
  if (!found) return { status: 404, data: { result: 'E100', message: '없는 쿠폰 번호예요. 다시 확인해 주세요.' } };
  return { status: 200, data: { result: 'OK', coupon: { code, ...found } } };
}

/** 예시 API 를 부른다 — 실행 서비스의 도구 호출(toolHttp)과 같은 모양으로 답한다 */
export async function sampleApi(req: { method: 'GET' | 'POST'; url: string; body?: string }): Promise<{ status: number; data: unknown }> {
  if (!isSampleUrl(req.url)) return { status: 404, data: { message: '예시 API 의 주소가 아니에요.' } };
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '');
  let body: Record<string, unknown> = {};
  if (req.body) {
    try { const parsed: unknown = JSON.parse(req.body); if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>; } catch { return { status: 400, data: { result: 'E400', message: '요청 본문이 JSON 이 아니에요.' } }; }
  }
  if (req.method === 'POST' && path === '/coupons/check') return checkCoupon(body);
  return { status: 404, data: { message: '예시 API 에 없는 주소예요.' } };
}
