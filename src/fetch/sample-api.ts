// 예시 API — 예시 API 도구(catalog.ts SAMPLE_TOOLS)가 부르는 흉내 응답. 실행 서비스 안에서 바로 답하고 네트워크로 나가지 않는다(따로 띄울 서버가 없다).
// 주소는 https://sample-api.invalid/… 다. .invalid 는 실제로 있을 수 없는 이름(RFC 6761)이라 바깥 어디로도 가지 않는다.
// 입력 폼의 제출 시 검증(결과 코드 판정)과 API 선택지(지역 → 지점)를 실제 연동 없이 보여 주려는 것이다.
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

/** 지역 목록 — 입력 폼의 API 선택지(상위 없는 항목)의 예. 지점 없는 지역 · 오류 · 시간 초과 지역도 보기로 넣어 고객이 눌러 세 경우를 볼 수 있다 */
function regions(): { status: number; data: unknown } {
  return {
    status: 200,
    data: { regions: [
      { code: 'SEOUL', name: '서울' }, { code: 'GYEONGGI', name: '경기' }, { code: 'JEJU', name: '제주(지점 없음 — 0건 예)' },
      { code: 'ERROR', name: '점검 중(오류 예)' }, { code: 'TIMEOUT', name: '느린 지역(시간 초과 예)' },
    ] },
  };
}

/** 「느린 지역」이 시간 초과로 끝나기까지 기다리는 시간 — 도구 호출 시간 상한(3초)과 같다. 시험은 0 으로 바꾼다 */
let slowMs = 3000;
export const setSampleSlowMs = (ms: number) => { slowMs = ms; };

/** 지역의 지점 목록 — API 선택지의 상위값 연동 예. 지점 코드는 쿠폰 확인(GANGNAM10 은 GN 만)과 같다 */
async function branches(region: string): Promise<{ status: number; data: unknown }> {
  const code = region.trim().toUpperCase();
  if (code === 'TIMEOUT') {
    if (slowMs > 0) await new Promise((done) => setTimeout(done, slowMs));
    throw new FetchError('timeout', '예시 API: 시간 초과(흉내)');
  }
  if (code === 'ERROR') return { status: 500, data: { message: '예시 API 내부 오류(흉내)' } };
  // tel 은 선택지의 「함께 저장할 값」 예(지점 전화) — 가상 번호
  const byRegion: Record<string, { code: string; name: string; tel: string }[]> = {
    SEOUL: [{ code: 'GN', name: '강남점', tel: '02-555-0101' }, { code: 'SS', name: '성수점', tel: '02-555-0202' }],
    GYEONGGI: [{ code: 'PG', name: '판교점', tel: '031-555-0303' }],
    JEJU: [],
  };
  const found = byRegion[code];
  if (!found) return { status: 400, data: { message: '없는 지역이에요.' } };
  return { status: 200, data: { branches: found } };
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
  if (req.method === 'GET' && path === '/regions') return regions();
  if (req.method === 'GET' && path === '/branches') return branches(url.searchParams.get('region') ?? '');
  return { status: 404, data: { message: '예시 API 에 없는 주소예요.' } };
}
