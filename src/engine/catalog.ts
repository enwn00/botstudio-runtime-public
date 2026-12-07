// API 도구 계약 · 노드 종류 · 출구 규칙. 지식 문서는 봇마다 설계 서비스에 있다(지식 화면) — 여기에 두지 않는다.
import { openToolSecret } from './tool-secret.ts';
import { curBot } from './context.ts';
import { formPorts } from './form.ts';
import { listPorts } from './list.ts';
import type { ApiTool, Cfg, Flow, GNode, NodeType } from './types.ts';
import { newId } from './util.ts';

export interface Reservation { no: string; when: string; branch: string; room: string; status: string }

/** 오늘에서 days 일 뒤의 날짜를 「11/20(금)」 꼴로(한국 시간) */
const dayLabel = (now: Date, days: number): string => {
  const parts = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short' }).formatToParts(new Date(now.getTime() + days * 86_400_000));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('month')}/${part('day')}(${part('weekday')})`;
};

/**
 * 예약 조회 도구가 돌려주는 흉내 값 — 실제 연동 전이라 정해 둔 예약 둘을 준다.
 * 날짜는 조회하는 날에서 사흘 · 열흘 뒤로 잡는다. 날짜를 박아 두면 시간이 지나 「바꿀 예약」이 지난 날짜가 되고 요일도 어긋난다.
 */
export const mockReservations = (now: Date = new Date()): Reservation[] => [
  { no: 'R-2411-0031', when: `${dayLabel(now, 3)} 14:00~16:00`, branch: '강남점', room: '3번 회의실', status: '예약 확정' },
  { no: 'R-2411-0057', when: `${dayLabel(now, 10)} 10:00~11:00`, branch: '판교점', room: '라운지 B', status: '예약 확정' },
];

/** 예시 도구 목록의 칸. 등록 도구의 목록은 도구 정의의 칸을 쓴다(listColumnsOf) — 첫 칸이 고른 뒤 「나」의 말풍선에 남는 이름이다 */
export const LIST_COLUMNS: Record<string, [string, string][]> = {
  reservations: [['when', '이용일시'], ['branch', '지점'], ['room', '회의실'], ['status', '상태'], ['no', '예약번호']],
};

/**
 * 고른 값을 두는 예약 칸 — 등록 도구 목록의 항목마다 idPath 의 값을 이 이름으로 둔다. 칸 이름(영문 소문자로 시작)과 겹칠 수 없다.
 * 옛 대화 상태의 항목은 고른 값을 no 에 두었다(그때는 도구 칸 no 와 겹쳐 칸 값이 지워졌다) — 읽을 때는 _id 가 없으면 no 를 본다(list.ts listRows · pickValues)
 */
export const PICK_ID = '_id';
/** 목록 항목 — 고르면 _id(옛 항목은 no)가 saveTo 변수에 들어간다 */
export type ListItem = Record<string, string>;

/** 실제로 부르는 도구의 결과 — result 는 도구의 출구 이름 */
export interface PartCall { result: string; vars: Record<string, unknown> }

/**
 * 등록 도구가 받아 오는 목록의 상한 — 바깥 API 가 많이 · 길게 돌려줘도 대화 상태를 키우지 않는다.
 * 목록은 목록 노드가 보여 줄 수 있는 만큼(20개), 값 하나는 500자. 다만 주소(http(s)로 시작하는 값)는 잘리면 깨진 주소가 되므로
 * 자르지 않고 통째로 두되, 주소 검사(safeLink)의 상한 1,000자를 넘으면 빈 값으로 둔다. 목록 하나의 JSON 은 32KB 까지 — 넘치면 뒤 항목부터 덜어 낸다.
 */
export const TOOL_MAX_ITEMS = 60;
const MAX_VALUE = 500;
const MAX_URL = 1000;
const MAX_LIST_BYTES = 32 * 1024;
/** 바깥 호출 — 실행 서비스가 넣어 준다(안전한 가져오기: 허용 호스트 · 사설 주소 · 리다이렉트 · 시간 · 크기). 실패는 예외 */
export type ToolHttp = (req: { method: 'GET' | 'POST'; url: string; body?: string; headers?: Record<string, string> }) => Promise<{ status: number; data: unknown }>;
const clip = (v: unknown): string => {
  const text = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/^https?:\/\//i.test(text)) return text.length > MAX_URL ? '' : text;
  return text.slice(0, MAX_VALUE);
};
const byteLength = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
/** 응답에서 점으로 이은 경로의 값(비우면 전체) */
export const pathGet = (data: unknown, path: string | undefined): unknown =>
  String(path || '').split('.').filter(Boolean).reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), data);

/**
 * 등록 도구를 부르기만 한다 — 주소 · 본문의 {입력}을 채워 보내고 상태 코드와 받은 본문을 그대로 돌려준다.
 * 도구 노드는 mapOutputs 로 결과를 꺼내고, 입력 폼의 제출 시 검증은 상태 코드 · 본문으로 직접 판정한다. http 는 실행 서비스의 안전한 가져오기(허용 호스트만)
 */
export function requestTool(t: ApiTool, inputs: Record<string, string>, http: ToolHttp): Promise<{ status: number; data: unknown }> {
  const url = t.url.replace(/\{([^{}]+)\}/g, (_m, k: string) => encodeURIComponent(inputs[k] ?? ''));
  const body = t.method === 'POST' ? String(t.body || '{}').replace(/\{([^{}]+)\}/g, (_m, k: string) => JSON.stringify(inputs[k] ?? '').slice(1, -1)) : undefined;
  // 요청 헤더 — 잠근 값을 이번 호출에서만 푼다(풀지 못하면 부르지 않고 「시스템 오류」). 이름은 소문자로(기본 머리말과 겹쳐 두 번 가지 않게)
  let headers: Record<string, string> | undefined;
  try {
    if (t.headers?.length) headers = Object.fromEntries(t.headers.map((h) => [h.name.toLowerCase(), openToolSecret(h.secret)]));
  } catch (error) { return Promise.reject(error); }
  return http({ method: t.method, url, body, ...(headers ? { headers } : {}) });
}

/** 등록 도구를 부르고 결과를 꺼낸다 — 도구 노드가 쓴다 */
async function callTool(t: ApiTool, inputs: Record<string, string>, http: ToolHttp): Promise<PartCall> {
  return mapOutputs(t, await requestTool(t, inputs, http));
}

/** 받은 응답에서 도구 노드의 결과(출구 · 변수)를 꺼낸다 — 2xx 성공(첫 목록이 비면 대상 없음) · 404 대상 없음 · 그 밖 시스템 오류, 값의 상한 */
export function mapOutputs(t: ApiTool, res: { status: number; data: unknown }): PartCall {
  if (res.status === 404) return { result: '대상 없음', vars: {} };
  if (res.status < 200 || res.status >= 300) return { result: '시스템 오류', vars: {} };
  const data = res.data;
  const vars: Record<string, unknown> = {};
  let empty = false, firstList = true;
  for (const o of t.outputs) {
    const v = pathGet(data, o.path);
    if (o.type === 'list') {
      const items: ListItem[] = [];
      let size = 2;
      for (const it of (Array.isArray(v) ? v : []).slice(0, TOOL_MAX_ITEMS)) {
        const row = { ...Object.fromEntries((o.columns || []).map((c) => [c.key, clip(pathGet(it, c.key))])), [PICK_ID]: clip(pathGet(it, o.idPath || 'id')) } as ListItem;
        size += byteLength(row) + 1;
        if (size > MAX_LIST_BYTES) break;
        items.push(row);
      }
      vars[o.key] = items;
      if (firstList) { empty = items.length === 0; firstList = false; }
    } else vars[o.key] = o.type === 'number' ? Number(v) || 0 : clip(v);
  }
  return { result: empty ? '대상 없음' : '성공', vars };
}

/** 등록 도구를 다른 도구와 같은 모양(Part)으로 */
export function toolPart(t: ApiTool): Part {
  return {
    id: t.id, name: t.name, desc: t.desc,
    inputs: t.inputs.map((i) => ({ label: i.label, req: i.req })),
    outputs: t.outputs.map((o) => ({ key: o.key, label: o.label, type: o.type })),
    results: ['성공', '대상 없음', '시스템 오류'],
    dev: [`${t.method} ${t.url}`, ...(t.body ? [`본문: ${t.body}`] : []), ...t.outputs.map((o) => `${o.key} ← $.${o.path || ''}${o.type === 'list' ? `[*] (고르면 ${o.idPath || 'id'})` : ''}`), '2xx 성공(첫 목록이 비면 대상 없음) · 404 대상 없음 · 그 밖 · 3초 초과 · 1MB 초과 · 허용 호스트 밖(리다이렉트 포함) 시스템 오류', `목록은 ${TOOL_MAX_ITEMS}개 · 값 500자(주소는 자르지 않고 1,000자까지) · 32KB 까지`],
    mock: () => Object.fromEntries(t.outputs.map((o) => [o.key, o.type === 'list' ? [] : o.type === 'number' ? 0 : ''])),
    call: (inputs, http) => callTool(t, inputs, http),
    custom: true,
  };
}

export interface PartInput { label: string; req?: boolean }
export interface PartOutput { key: string; label: string; type: 'text' | 'number' | 'list' }
export interface Part {
  id: string;
  name: string;
  desc: string;
  inputs: PartInput[];
  outputs: PartOutput[];
  results: string[];
  dev: string[];
  mock: (vars: Record<string, unknown>) => Record<string, unknown>;
  /**
   * 있으면 실행 서비스가 흉내 값 대신 이것을 부른다(입력은 노드에 이은 변수의 값, 입력 이름이 열쇠). 실패는 「시스템 오류」.
   * http 는 실행 서비스의 안전한 가져오기 — 허용 호스트(TOOL_ALLOWED_HOSTS)만, 리다이렉트마다 다시 검사한다
   */
  call?: (inputs: Record<string, string>, http: ToolHttp) => Promise<PartCall>;
  /** 관리자가 등록한 도구인지 */
  custom?: boolean;
  /** 예시 API 도구(SAMPLE_TOOLS)인지 — 실행 서비스가 네트워크로 나가지 않고 흉내 응답으로 부른다 */
  sample?: boolean;
}

/**
 * 예시 API 도구 — 등록 도구와 같은 꼴의 예로, 어느 봇이든 쓸 수 있다(입력 폼의 제출 시 검증, 도구 노드).
 * 주소의 sample-api.invalid 는 실제로 있을 수 없는 이름이고, 실행 서비스가 흉내 응답(src/fetch/sample-api.ts)으로 답한다.
 * 흉내 응답은 이 목록의 도구만 탄다 — 관리자가 등록한 도구가 같은 주소를 적으면 평소처럼 허용 호스트 검사에서 막힌다
 */
export const SAMPLE_TOOLS: ApiTool[] = [
  {
    id: 'sample_coupon', name: '예시 · 쿠폰 확인', desc: '쿠폰 번호를 확인합니다 — result 가 OK 면 통과(제출 시 검증의 예). WELCOME20 · GANGNAM10(강남점만) · USED10(사용함) · ERROR · TIMEOUT', method: 'POST', url: 'https://sample-api.invalid/coupons/check',
    body: '{"code":"{쿠폰 번호}","branch":"{지점}"}', inputs: [{ label: '쿠폰 번호', req: true }, { label: '지점', req: false }],
    outputs: [{ key: 'coupon_name', label: '쿠폰 이름', type: 'text', path: 'coupon.name' }, { key: 'coupon_until', label: '쿠폰 기한', type: 'text', path: 'coupon.until' }],
  },
  {
    id: 'sample_company', name: '예시 · 회사명 확인', desc: '회사명을 확인해 바로잡은 이름을 돌려줍니다 — result 가 OK 면 통과, company.name 은 「(주)가람」 → 「주식회사 가람」(단계 검증 · 「확인 후 바뀌었어요」의 예). 비면 통과 · 「없는」이 들면 NG · ERROR · TIMEOUT', method: 'POST', url: 'https://sample-api.invalid/companies/check',
    body: '{"name":"{회사명}"}', inputs: [{ label: '회사명', req: false }],
    outputs: [{ key: 'company_official', label: '확인된 회사명', type: 'text', path: 'company.name' }],
  },
  {
    id: 'sample_regions', name: '예시 · 지역 목록', desc: '지역 목록을 돌려줍니다(입력 폼의 API 선택지 예) — regions[].code · regions[].name. 지점 없는 지역(JEJU) · 오류(ERROR) · 시간 초과(TIMEOUT) 예도 들어 있습니다', method: 'GET', url: 'https://sample-api.invalid/regions',
    inputs: [], outputs: [{ key: 'regions', label: '지역 목록', type: 'list', path: 'regions', idPath: 'code', columns: [{ key: 'name', label: '지역' }] }],
  },
  {
    id: 'sample_branches', name: '예시 · 지점 목록', desc: '지역의 지점 목록을 돌려줍니다(입력 폼의 API 선택지 · 상위값 연동 예) — branches[].code · branches[].name · branches[].tel(지점 전화). SEOUL · GYEONGGI · JEJU(0건) · ERROR(500) · TIMEOUT', method: 'GET', url: 'https://sample-api.invalid/branches?region={지역}',
    inputs: [{ label: '지역', req: true }], outputs: [{ key: 'branches', label: '지점 목록', type: 'list', path: 'branches', idPath: 'code', columns: [{ key: 'name', label: '지점' }] }],
  },
  {
    id: 'sample_dates', name: '예시 · 예약 가능 날짜', desc: '지점의 예약 가능 날짜를 돌려줍니다(입력 폼의 API 날짜 예) — dates[].date(YYYY.MM.DD) · dates[].left. 내일부터 6주, 일요일 · 지점 쉬는 날 뺌. GN · SS · PG · YD 또는 지점 이름(강남점 등) · NONE(0건) · ERROR(500) · TIMEOUT', method: 'GET', url: 'https://sample-api.invalid/dates?branch={지점}',
    inputs: [{ label: '지점', req: true }], outputs: [{ key: 'dates', label: '날짜 목록', type: 'list', path: 'dates', idPath: 'date', columns: [{ key: 'left', label: '남은 자리' }] }],
  },
  {
    id: 'sample_address', name: '예시 · 주소 찾기', desc: '가상 주소 30개에서 검색어가 든 주소를 돌려줍니다(입력 폼의 주소 찾기 예, 실제 주소 아님) — results[].road · results[].jibun · results[].zip. ERROR(500) · TIMEOUT', method: 'GET', url: 'https://sample-api.invalid/address?q={검색어}',
    inputs: [{ label: '검색어', req: true }], outputs: [{ key: 'results', label: '주소 목록', type: 'list', path: 'results', idPath: 'zip', columns: [{ key: 'road', label: '도로명' }] }],
  },
  {
    id: 'sample_daily_orders', name: '예시 · 일별 주문 수', desc: '어제까지 7일의 주문 · 취소 수를 돌려줍니다(차트 노드의 예, 지어낸 숫자) — days[].day(M/D) · days[].orders(「1,234」 꼴) · days[].cancels. 경우: BAD(한 줄이 숫자 아님) · TEXT(모두 숫자 아님) · NONE(0건) · ERROR(500)', method: 'GET', url: 'https://sample-api.invalid/orders/daily?case={경우}',
    inputs: [{ label: '경우', req: false }], outputs: [{ key: 'daily_orders', label: '일별 주문', type: 'list', path: 'days', idPath: 'day', columns: [{ key: 'day', label: '날짜' }, { key: 'orders', label: '주문 수' }, { key: 'cancels', label: '취소 수' }] }],
  },
];

/** 입력 폼의 바깥 호출이 쓸 API 도구 — 등록 도구가 먼저(같은 id 면 등록 도구), 그다음 예시 API 도구. sample 이면 흉내 응답으로 부른다 */
export function apiToolOf(id: string, tools: ApiTool[] = botTools()): { tool: ApiTool; sample: boolean } | undefined {
  const own = tools.find((t) => t.id === id);
  if (own) return { tool: own, sample: false };
  const sample = SAMPLE_TOOLS.find((t) => t.id === id);
  return sample ? { tool: sample, sample: true } : undefined;
}

export const PARTS: Part[] = [
  {
    id: 'member_find', name: '회원 찾기', desc: '회원 유형에 따라 이름·휴대폰 번호 또는 사업자등록번호로 회원을 찾습니다.',
    inputs: [{ label: '회원 유형', req: true }, { label: '이름' }, { label: '휴대폰 번호' }, { label: '사업자등록번호' }],
    outputs: [{ key: 'member_no', label: '회원번호', type: 'text' }, { key: 'member_name', label: '회원명', type: 'text' }],
    results: ['성공', '대상 없음', '시스템 오류'],
    dev: ['POST https://api.example.test/members/search', '입력 위치: body (memberType, name, phone, bizNo)', 'member_no ← $.data.memberNo · member_name ← $.data.name', '0000 성공 · 0404 대상 없음 · 그 밖·3초 초과 시스템 오류'],
    mock: (v) => ({ member_no: 'M-10023', member_name: (v.member_name_input as string) || '(주)한빛랩' }),
  },
  {
    id: 'reservation_list', name: '예약 내역 조회', desc: '회원의 회의실 예약 내역을 최근 순으로 가져옵니다.',
    inputs: [{ label: '회원번호', req: true }],
    outputs: [{ key: 'reservations', label: '예약 목록', type: 'list' }, { key: 'reservation_count', label: '예약 건수', type: 'number' }],
    results: ['성공', '대상 없음', '시스템 오류'],
    dev: ['GET https://api.example.test/members/{member_no}/reservations', '입력 위치: path (member_no)', 'reservations ← $.data[*] · reservation_count ← $.data.length', '200·1건 이상 성공 · 200·0건 대상 없음'],
    mock: () => { const reservations = mockReservations(); return { reservations, reservation_count: reservations.length }; },
  },
  {
    id: 'reservation_change', name: '예약 변경 등록', desc: '고른 예약의 이용일시를 바꿉니다.',
    inputs: [{ label: '예약번호', req: true }, { label: '바꿀 이용일시', req: true }],
    outputs: [{ key: 'changed_reservation_no', label: '변경 후 예약번호', type: 'text' }],
    results: ['성공', '변경 불가 시간', '시스템 오류'],
    dev: ['POST https://api.example.test/reservations/{no}/change', '입력 위치: path (no), body (startAt)', 'changed_reservation_no ← $.data.reservationNo', '0000 성공 · 0409 변경 불가 시간'],
    mock: () => ({ changed_reservation_no: 'R-2411-0099' }),
  },
  {
    id: 'reservation_create', name: '회의실 예약 등록', desc: '지점 · 회의실 종류 · 날짜 · 시간으로 새 예약을 넣습니다.',
    inputs: [{ label: '회원번호', req: true }, { label: '지점', req: true }, { label: '회의실 종류', req: true }, { label: '이용일', req: true }, { label: '시작 시간', req: true }],
    outputs: [{ key: 'new_reservation_no', label: '새 예약번호', type: 'text' }],
    results: ['성공', '예약 불가 시간', '시스템 오류'],
    dev: ['POST https://api.example.test/reservations', '입력 위치: body (memberNo, branch, roomType, date, startAt)', 'new_reservation_no ← $.data.reservationNo', '0000 성공 · 0409 예약 불가 시간'],
    mock: () => ({ new_reservation_no: 'R-2411-0112' }),
  },
];

export const BASIC_PARTS = [
  { kind: '입력 항목', name: '휴대폰 인증', desc: '6자리 번호를 보내고 맞는지 확인합니다. 3번 틀리면 「인증 3회 실패」 출구로 갑니다.', dev: ['문자 발송 모듈 · 번호당 하루 5회', '번호는 해시만 저장'] },
  { kind: '노드', name: '문서 검색', desc: '지식 화면에서 공개한 문서에서 근거를 찾아 답합니다. 근거가 기준보다 약하거나 답에 인용이 없으면 답하지 않습니다.', dev: ['낱말(BM25) · 뜻(임베딩) 하이브리드 검색 → 언어 모델이 근거 조각만으로 답하고 인용을 붙임', '기준(코사인 유사도)은 비워 두면 봇의 기본값, 노드마다 바꿀 수 있음'] },
  { kind: '노드', name: '상담사 연결', desc: '대화 요약과 고른 값을 상담사 화면에 넘깁니다.', dev: ['모의 연결기(mock)', '상담 시간: 평일 9~18시'] },
];

/** 이 봇이 쓸 수 있는 도구 전부 — 등록 도구가 먼저, 그다음 예시 API 도구(같은 id 의 등록 도구가 없을 때), 그다음 예시 도구.
 * tools 를 주면 그 봇의 등록 도구로 본다(지금 고른 봇이 아닌 봇을 검사할 때) */
export const allParts = (tools: ApiTool[] = botTools()): Part[] => {
  const own = tools;
  return [...own.map(toolPart), ...SAMPLE_TOOLS.filter((t) => !own.some((o) => o.id === t.id)).map((t): Part => ({ ...toolPart(t), custom: false, sample: true })), ...PARTS];
};
/** 지금 봇의 등록 도구 — 봇이 없을 때(편집기 바깥 · 시험)는 없음 */
function botTools(): ApiTool[] {
  try { return curBot()?.tools || []; } catch { return []; }
}
export const partById = (id: string | undefined, tools?: ApiTool[]) => allParts(tools).find((p) => p.id === id);
/** 목록 원본(변수 이름)의 칸 — 예시 목록이면 정해 둔 칸, 등록 도구의 목록 출력이면 그 정의의 칸.
 * tools 를 주면 그 봇의 등록 도구로 본다(partById 와 같이 — 지금 고른 봇이 아닌 봇을 검사할 때) */
export function listColumnsOf(source: string | undefined, tools: ApiTool[] = botTools()): [string, string][] {
  if (!source) return [];
  if (LIST_COLUMNS[source]) return LIST_COLUMNS[source];
  for (const t of [...tools, ...SAMPLE_TOOLS.filter((x) => !tools.some((o) => o.id === x.id))]) {
    const o = t.outputs.find((x) => x.key === source && x.type === 'list');
    if (o) return (o.columns || []).map((c) => [c.key, c.label]);
  }
  return [];
}

export const TYPES: Record<NodeType, { label: string; icon: string; cat: 'talk' | 'flow' | 'link' | 'ai'; desc: string }> = {
  start: { label: '시작', icon: '시', cat: 'flow', desc: '흐름이 시작되는 곳. 인텐트나 이벤트로 들어옵니다' },
  message: { label: '메시지', icon: '말', cat: 'talk', desc: '봇이 말합니다. {변수}를 넣을 수 있습니다' },
  choice: { label: '버튼 선택', icon: '버', cat: 'talk', desc: '보기를 보여 주고 고른 것에 따라 나뉩니다' },
  form: { label: '입력 폼', icon: '폼', cat: 'talk', desc: '여러 값을 한 번에 받습니다(휴대폰 인증 포함)' },
  list: { label: '목록', icon: '목', cat: 'talk', desc: '목록 변수나 직접 넣은 항목을 정한 모양(세로 · 가로 · 바둑판)으로 보여 주고, 고르거나 링크를 엽니다' },
  condition: { label: '조건 분기', icon: '분', cat: 'flow', desc: '변수 값에 따라 길을 나눕니다' },
  set: { label: '값 설정', icon: '값', cat: 'flow', desc: '변수에 값을 넣습니다' },
  jump: { label: '다른 흐름으로', icon: '이', cat: 'flow', desc: '다른 시나리오로 넘어갑니다' },
  module: { label: '모듈 호출', icon: '모', cat: 'flow', desc: '만들어 둔 모듈을 부르고, 모듈이 끝난 결과에 따라 나뉩니다' },
  end: { label: '종료', icon: '끝', cat: 'flow', desc: '마지막 말을 하고 대화를 끝냅니다' },
  tool: { label: '도구 호출', icon: '도', cat: 'link', desc: '등록된 API 도구를 부르고 결과에 따라 나뉩니다' },
  handoff: { label: '상담사 연결', icon: '상', cat: 'link', desc: '받은 값과 함께 상담사에게 넘깁니다' },
  doc: { label: '문서 검색', icon: '문', cat: 'ai', desc: '문서에서 근거를 찾아 답합니다. 근거가 없으면 답하지 않습니다' },
  web: { label: '웹 콘텐츠', icon: '웹', cat: 'talk', desc: '페이지 주소나 붙여 넣은 HTML 에서 정한 영역을 정리해 카드나 전체 화면 시트로 보여 줍니다' },
  chart: { label: '차트', icon: '차', cat: 'talk', desc: '도구가 받은 목록에서 가로축 · 숫자 칸을 골라 선 · 막대 차트와 같은 값의 표로 보여 줍니다' },
};

export const PALETTE: [string, NodeType[]][] = [
  ['대화', ['message', 'choice', 'form', 'list', 'web', 'chart']],
  ['흐름', ['condition', 'set', 'jump', 'module', 'end']],
  ['연동', ['tool', 'handoff', 'doc']],
];

export const FIELD_TYPES: Record<string, string> = { radio: '선택(버튼)', select: '선택(목록)', checkbox: '여러 개 고르기', text: '글자', number: '숫자', date: '날짜', time: '시간', phone_verify: '휴대폰 인증', bizno: '사업자등록번호', consent: '동의', address: '주소', list: '목록에서 고르기', idv: '휴대폰 본인인증(시험용)' };
/** 글자로 받는 항목의 입력칸에 흐리게 보여 줄 적는 법. 날짜 · 시간은 고객이 말로 적고(「내일」 · 「오후 2시」) 서버가 읽어서 「11/29(일)」 · 「14:00」으로 남긴다 */
export const FIELD_HINTS: Record<string, string> = { bizno: '숫자 10자리', date: '내일, 12월 3일', time: '오후 2시, 14:30' };

const OK_PORTS = ['다음', '완료', '성공', '고름', '답함', '연결됨'];
const WARN_PORTS = ['그 외', '그만둠', '대상 없음', '0건', '불러오지 못함', '가져오지 못함', '근거 없음', '상담 시간 아님', '인증 3회 실패', '검증 실패', '나가기', '변경 불가 시간', '예약 불가 시간'];
/** 비워 둬도 「확인」을 띄우지 않는 출구 — 여기서 대화가 끝나는 것이 정상이다. */
export const ENDABLE: Partial<Record<NodeType, string[]>> = { handoff: ['연결됨'], doc: ['답함'], web: ['성공'], chart: ['다음'] };

export type PortTone = 'ok' | 'warn' | 'err' | 'nt';
export function portTone(p: string): PortTone {
  if (OK_PORTS.includes(p)) return 'ok';
  if (p === '시스템 오류') return 'err';
  if (WARN_PORTS.includes(p)) return 'warn';
  return 'nt';
}

/** 모듈이 끝나는 결과 이름들 = 그 모듈 안 「종료」 노드의 결과 이름. 부르는 쪽 「모듈 호출」 노드의 출구가 된다. */
export function moduleExits(moduleId: string, flows: Flow[]): string[] {
  const f = flows.find((x) => x.id === moduleId && x.kind === '모듈');
  if (!f) return ['완료'];
  const names = [...new Set(f.graph.nodes.filter((n) => n.type === 'end').map((n) => String((n.cfg || {}).result || '완료')))];
  return names.length ? names : ['완료'];
}

const currentFlows = (): Flow[] => { try { return curBot()?.flows || []; } catch { return []; } };

/** 노드의 출구 이름들. 모듈 호출은 그 모듈의 흐름을 봐야 해서, 지금 봇이 아닌 봇을 볼 때는 flows 를 넘긴다. */
/** flows · tools 를 주면 그 봇의 흐름 · 등록 도구로 본다(없으면 지금 고른 봇) */
export function portsOf(n: GNode, flows?: Flow[], tools?: ApiTool[]): string[] {
  const c = n.cfg || {};
  switch (n.type) {
    case 'module': return moduleExits(c.module, flows || currentFlows());
    case 'start': case 'message': case 'set': return ['다음'];
    case 'choice': return (c.options || []).map((o: { label: string }) => o.label).concat(['그 외']);
    case 'form': return formPorts(c);
    case 'list': return listPorts(c);
    case 'condition': return (c.branches || []).map((b: { name: string }) => b.name).concat(['그 외']);
    case 'tool': { const p = partById(c.part, tools); return p ? p.results.slice() : ['성공', '시스템 오류']; }
    case 'doc': return ['답함', '근거 없음'];
    case 'web': return ['성공', '가져오지 못함'];
    case 'chart': return ['다음', '0건', '불러오지 못함'];
    case 'handoff': return ['연결됨', '상담 시간 아님'];
    default: return [];
  }
}

export function defaultCfg(type: NodeType): Cfg {
  switch (type) {
    case 'start': return { intent: '' };
    case 'message': return { text: '안내 문구를 적어 주세요.' };
    // 새 버튼은 「못 고른 말은 그 외로 먼저」를 켠 채 만든다(옛 노드는 설정이 없어 꺼진 채 — 지금 동작 그대로)
    case 'choice': return { text: '무엇을 도와드릴까요?', options: [{ label: '보기 1' }, { label: '보기 2' }], saveTo: newId('choice_'), elseFirst: true };
    case 'form': return { title: '정보 입력', desc: '', fields: [{ key: newId('field_'), label: '항목', type: 'text', required: true, visible: null }], sayToSubmit: false };
    // 새 목록은 틀(html)을 가진다 — 설정 창에서 원본을 고르면 기본 틀을 채운다. 누른 항목의 값은 picked_{칸} 으로 넘긴다
    case 'list': return { from: 'var', source: '', title: '골라 주세요', layout: 'vertical', cols: 2, max: 0, html: '', css: '', emptyText: '', failText: '', failExit: true, pick: 'next', saveTo: '', as: 'picked', map: [], echo: true };
    case 'condition': return { branches: [{ name: '조건 1', match: 'all', rows: [{ target: '', op: 'eq', value: '' }] }] };
    case 'set': return { key: '', value: '' };
    case 'jump': return { flow: '' };
    case 'module': return { module: '' };
    case 'end': return { text: '' };
    case 'tool': return { part: '', inputs: {} };
    case 'handoff': return { message: '상담사에게 연결할게요.', pass: [] };
    case 'doc': return { sources: [] };
    // 웹 콘텐츠 — 주소 · 영역은 설정 창에서 정한다. 원문 보기 · 긴 글 접기 · 이미지는 켜고, 대화창 카드로
    case 'web': return { from: 'url', url: '', html: '', selector: '', title: '', desc: '', showSource: true, fold: true, images: true, display: 'card', open: 'button', failText: '', css: '' };
    // 차트 — 원본 · 가로축 · 계열은 설정 창에서 고른다. 선 차트, 앞에서부터 31개
    case 'chart': return { source: '', kind: 'line', x: '', series: [], unit: '', title: '', desc: '', max: 31, emptyText: '', failText: '' };
    default: return {};
  }
}
