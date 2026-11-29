// 예시 API — 예시 봇의 등록 도구가 부르는 흉내 응답. 실행 서비스 안에서 바로 답하고 네트워크로 나가지 않는다(따로 띄울 서버가 없다).
// 주소는 https://sample-api.invalid/… 다. .invalid 는 실제로 있을 수 없는 이름(RFC 6761)이라 바깥 어디로도 가지 않는다.
// 입력 폼의 바깥 호출 — 제출 시 검증(결과 코드 판정) · API 선택지 · 주소 찾기 — 을 실제 연동 없이 보여 주려는 것이다.
// 상태 코드와 JSON 본문을 진짜 API 처럼 돌려준다: 2xx 인데 결과 코드가 실패인 것, 404, 500, 시간 초과까지.
import { FetchError } from './safe-fetch.ts';

export const SAMPLE_API_HOST = 'sample-api.invalid';

export const isSampleUrl = (raw: string): boolean => {
  try { return new URL(raw).hostname.toLowerCase() === SAMPLE_API_HOST; } catch { return false; }
};

/** 지점 · 공간 — API 선택지(상위값 연동)의 예 */
const BRANCHES = [
  { code: 'GN', name: '강남점' }, { code: 'PG', name: '판교점' }, { code: 'SS', name: '성수점' }, { code: 'YD', name: '여의도점' },
];
const ROOMS: Record<string, { code: string; name: string }[]> = {
  GN: [{ code: 'GN-301', name: '3층 라운지석' }, { code: 'GN-502', name: '5층 1인실' }, { code: 'GN-701', name: '7층 4인실' }],
  PG: [{ code: 'PG-201', name: '2층 라운지석' }, { code: 'PG-405', name: '4층 2인실' }],
  SS: [{ code: 'SS-101', name: '1층 라운지석' }, { code: 'SS-303', name: '3층 6인실' }],
  YD: [{ code: 'YD-1201', name: '12층 1인실' }],
};

/** 주소 찾기의 예 — 지어낸 길 이름(실제 주소가 아니다) */
const ADDRESSES = [
  { zip: '06100', road: '서울특별시 강남구 새봄로 12', jibun: '서울특별시 강남구 예시동 101-1' },
  { zip: '06101', road: '서울특별시 강남구 새봄로 34', jibun: '서울특별시 강남구 예시동 102-5' },
  { zip: '06240', road: '서울특별시 강남구 한빛대로 210', jibun: '서울특별시 강남구 샘플동 55' },
  { zip: '04780', road: '서울특별시 성동구 물빛길 8', jibun: '서울특별시 성동구 시범동 12-3' },
  { zip: '04781', road: '서울특별시 성동구 물빛길 27', jibun: '서울특별시 성동구 시범동 14' },
  { zip: '07320', road: '서울특별시 영등포구 강바람로 77', jibun: '서울특별시 영등포구 보기동 7' },
  { zip: '13480', road: '경기도 성남시 분당구 별내음로 15', jibun: '경기도 성남시 분당구 모범동 300' },
  { zip: '13481', road: '경기도 성남시 분당구 별내음로 42', jibun: '경기도 성남시 분당구 모범동 302-1' },
];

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
  if (req.method === 'GET' && path === '/branches') return { status: 200, data: { items: BRANCHES } };
  const rooms = /^\/branches\/([A-Za-z]+)\/rooms$/.exec(path);
  if (req.method === 'GET' && rooms) {
    const list = ROOMS[rooms[1].toUpperCase()];
    return list ? { status: 200, data: { items: list } } : { status: 404, data: { message: '없는 지점이에요.' } };
  }
  if (req.method === 'GET' && path === '/address') {
    const q = (url.searchParams.get('q') ?? '').trim().replace(/\s+/g, ' ');
    if ([...q].length < 2) return { status: 400, data: { message: '두 글자 이상 적어 주세요.' } };
    const words = q.split(' ');
    return { status: 200, data: { items: ADDRESSES.filter((a) => words.every((w) => a.road.includes(w) || a.jibun.includes(w) || a.zip === w)) } };
  }
  if (req.method === 'POST' && path === '/coupons/check') return checkCoupon(body);
  return { status: 404, data: { message: '예시 API 에 없는 주소예요.' } };
}
