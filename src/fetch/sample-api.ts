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

/** 지점마다 쉬는 요일(0 일요일 ~ 6 토요일) — 일요일은 모두 쉰다. NONE 은 0건 예 */
const CLOSED: Record<string, number[]> = { GN: [0], SS: [0, 6], PG: [0, 1], YD: [0, 6], NONE: [0, 1, 2, 3, 4, 5, 6] };
/** 지점 이름도 받는다 — 보기를 직접 적은 지점 선택(예: 회의실 예약)을 그대로 이을 수 있게 */
const BRANCH_NAMES: Record<string, string> = { 강남점: 'GN', 성수점: 'SS', 판교점: 'PG', 여의도점: 'YD' };

/** 예약 가능 날짜 — 입력 폼의 API 날짜 예. 내일(한국 시각)부터 6주, 쉬는 요일을 뺀 날을 YYYY.MM.DD 로(날짜 형식 칸의 예) */
async function dates(branch: string, now: Date): Promise<{ status: number; data: unknown }> {
  const code = BRANCH_NAMES[branch.trim()] ?? branch.trim().toUpperCase();
  if (code === 'TIMEOUT') {
    if (slowMs > 0) await new Promise((done) => setTimeout(done, slowMs));
    throw new FetchError('timeout', '예시 API: 시간 초과(흉내)');
  }
  if (code === 'ERROR') return { status: 500, data: { message: '예시 API 내부 오류(흉내)' } };
  const closed = CLOSED[code];
  if (!closed) return { status: 400, data: { result: 'E400', message: '없는 지점이에요.' } };
  const kst = new Date(now.getTime() + 9 * 3600_000);
  const out: { date: string; left: number }[] = [];
  for (let i = 1; i <= 42; i++) {
    const d = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate() + i));
    if (closed.includes(d.getUTCDay())) continue;
    out.push({ date: `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(d.getUTCDate()).padStart(2, '0')}`, left: 1 + ((d.getUTCDate() * 7 + code.charCodeAt(0)) % 5) });
  }
  return { status: 200, data: { result: 'OK', dates: out } };
}
/**
 * 회사명 확인 — 입력 폼 단계 검증의 예(「확인 후 바뀌었어요」). 「(주)가람」 · 「가람 ㈜」처럼 적어도 「주식회사 가람」으로 고쳐 돌려준다.
 * 비면 통과(회사명은 고르는 공간에 따라 숨는 칸), 「없는」이 들어가면 NG, ERROR(500) · TIMEOUT
 */
async function checkCompany(body: Record<string, unknown>): Promise<{ status: number; data: unknown }> {
  const raw = String(body.name ?? '').replace(/\s+/g, ' ').trim();
  if (raw.toUpperCase() === 'TIMEOUT') {
    if (slowMs > 0) await new Promise((done) => setTimeout(done, slowMs));
    throw new FetchError('timeout', '예시 API: 시간 초과(흉내)');
  }
  if (raw.toUpperCase() === 'ERROR') return { status: 500, data: { message: '예시 API 내부 오류(흉내)' } };
  if (raw.includes('없는')) return { status: 200, data: { result: 'NG', message: '등록된 회사를 찾지 못했어요. 사업자 이름 그대로 적어 주세요.' } };
  const mark = /\(주\)|㈜|주식회사/;
  const bare = raw.replace(new RegExp(mark.source, 'g'), ' ').replace(/\s+/g, ' ').trim();
  const name = mark.test(raw) && bare ? `주식회사 ${bare}` : raw;
  return { status: 200, data: { result: 'OK', company: { name } } };
}

/** 오늘 — 시험이 바꾼다 */
let sampleNow = () => new Date();
export const setSampleNow = (fn: () => Date) => { sampleNow = fn; };

/**
 * 일별 주문 수 — 차트 노드의 예. 어제(한국 시각)까지 7일, 날짜는 「M/D」, 주문 · 취소 수는 날짜로 정해지는 지어낸 숫자.
 * BAD 는 한 줄의 주문 수가 숫자가 아님, TEXT 는 모두 숫자가 아님, NONE 은 0건, ERROR 는 500
 */
function dailyOrders(kind: string, now: Date): { status: number; data: unknown } {
  const k = kind.trim().toUpperCase();
  if (k === 'ERROR') return { status: 500, data: { message: '예시 API 내부 오류(흉내)' } };
  if (k === 'NONE') return { status: 200, data: { days: [] } };
  const kst = new Date(now.getTime() + 9 * 3600_000);
  const days = Array.from({ length: 7 }, (_x, j) => {
    const d = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate() - 7 + j));
    const seed = d.getUTCDate() * 37 + d.getUTCMonth() * 11;
    const orders = 120 + (seed % 300), cancels = 3 + (seed % 17);
    return { day: `${d.getUTCMonth() + 1}/${d.getUTCDate()}`, orders: k === 'TEXT' || (k === 'BAD' && j === 3) ? '집계 중' : orders.toLocaleString('en-US'), cancels: k === 'TEXT' ? '-' : cancels };
  });
  return { status: 200, data: { days } };
}

/** 가상 주소 30개 — 실제 주소가 아니다(도로명 · 건물 이름을 지어냈고 우편번호는 00 으로 시작) */
const ADDRESSES: { road: string; jibun: string; zip: string }[] = [
  ['서울 가람구 누리로 12', '서울 가람구 누리동 101-3', '00101'], ['서울 가람구 누리로 34 (누리타워)', '서울 가람구 누리동 115', '00102'],
  ['서울 가람구 별빛로 8', '서울 가람구 별빛동 22-1', '00103'], ['서울 가람구 별빛로 51 (별빛스퀘어)', '서울 가람구 별빛동 40', '00104'],
  ['서울 한솔구 바람길 3', '서울 한솔구 바람동 7', '00201'], ['서울 한솔구 바람길 27 (바람빌딩)', '서울 한솔구 바람동 31-2', '00202'],
  ['서울 한솔구 다솜로 100', '서울 한솔구 다솜동 88', '00203'], ['서울 한솔구 다솜로 120 (다솜센터)', '서울 한솔구 다솜동 90-5', '00204'],
  ['서울 미르구 하늘로 5', '서울 미르구 하늘동 1-1', '00301'], ['서울 미르구 하늘로 77 (하늘파크)', '서울 미르구 하늘동 64', '00302'],
  ['서울 미르구 솔빛길 14', '서울 미르구 솔빛동 19', '00303'], ['서울 미르구 솔빛길 33 (솔빛오피스)', '서울 미르구 솔빛동 25-7', '00304'],
  ['경기 새봄시 꽃내로 2', '경기 새봄시 꽃내동 3', '00401'], ['경기 새봄시 꽃내로 45 (꽃내타워)', '경기 새봄시 꽃내동 50-2', '00402'],
  ['경기 새봄시 시냇길 9', '경기 새봄시 시냇동 12', '00403'], ['경기 새봄시 시냇길 60 (시냇플라자)', '경기 새봄시 시냇동 71', '00404'],
  ['경기 너울시 물결로 18', '경기 너울시 물결동 20-4', '00501'], ['경기 너울시 물결로 88 (물결센터)', '경기 너울시 물결동 96', '00502'],
  ['경기 너울시 노을길 6', '경기 너울시 노을동 8', '00503'], ['경기 너울시 노을길 41 (노을빌딩)', '경기 너울시 노을동 44-1', '00504'],
  ['인천 바다구 등대로 3', '인천 바다구 등대동 5', '00601'], ['인천 바다구 등대로 70 (등대타워)', '인천 바다구 등대동 72', '00602'],
  ['인천 바다구 갈매길 11', '인천 바다구 갈매동 13-3', '00603'], ['부산 파도구 모래로 4', '부산 파도구 모래동 6', '00701'],
  ['부산 파도구 모래로 52 (모래스퀘어)', '부산 파도구 모래동 55', '00702'], ['부산 파도구 해오름길 19', '부산 파도구 해오름동 21-2', '00703'],
  ['대전 가온구 한빛로 7', '대전 가온구 한빛동 9', '00801'], ['대전 가온구 한빛로 66 (한빛센터)', '대전 가온구 한빛동 68', '00802'],
  ['제주 섬마을시 돌담로 1', '제주 섬마을시 돌담동 2', '00901'], ['제주 섬마을시 돌담로 25 (돌담하우스)', '제주 섬마을시 돌담동 27-1', '00902'],
].map(([road, jibun, zip]) => ({ road, jibun, zip }));

/** 주소 찾기 — 입력 폼의 주소 찾기 예. 도로명 · 지번(건물 이름 포함)에 검색어가 들어간 주소(공백 무시) */
async function address(q: string): Promise<{ status: number; data: unknown }> {
  const word = q.replace(/\s+/g, '');
  if (word.toUpperCase() === 'TIMEOUT') {
    if (slowMs > 0) await new Promise((done) => setTimeout(done, slowMs));
    throw new FetchError('timeout', '예시 API: 시간 초과(흉내)');
  }
  if (word.toUpperCase() === 'ERROR') return { status: 500, data: { message: '예시 API 내부 오류(흉내)' } };
  if (!word) return { status: 400, data: { message: '검색어를 넣어 주세요.' } };
  return { status: 200, data: { results: ADDRESSES.filter((a) => (a.road + a.jibun).replace(/\s+/g, '').includes(word)) } };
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
  if (req.method === 'POST' && path === '/companies/check') return checkCompany(body);
  if (req.method === 'GET' && path === '/regions') return regions();
  if (req.method === 'GET' && path === '/branches') return branches(url.searchParams.get('region') ?? '');
  if (req.method === 'GET' && path === '/dates') return dates(url.searchParams.get('branch') ?? '', sampleNow());
  if (req.method === 'GET' && path === '/address') return address(url.searchParams.get('q') ?? '');
  if (req.method === 'GET' && path === '/orders/daily') return dailyOrders(url.searchParams.get('case') ?? '', sampleNow());
  return { status: 404, data: { message: '예시 API 에 없는 주소예요.' } };
}
