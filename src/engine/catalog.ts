// API 도구 계약 · 노드 종류 · 출구 규칙. 지식 문서는 봇마다 설계 서비스에 있다(지식 화면) — 여기에 두지 않는다.
import { curBot } from './context.ts';
import type { Cfg, Flow, GNode, NodeType } from './types.ts';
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

/** 목록 노드가 보여 줄 수 있는 칸 — 목록마다 첫 칸이 고른 뒤 「나」의 말풍선에 남는 이름이다 */
export const LIST_COLUMNS: Record<string, [string, string][]> = {
  reservations: [['when', '이용일시'], ['branch', '지점'], ['room', '회의실'], ['status', '상태'], ['no', '예약번호']],
  products: [['name', '상품명'], ['price', '가격'], ['stock', '재고'], ['category', '분류'], ['no', '상품번호']],
};

/** 목록 항목 — 고르면 no 가 saveTo 변수에 들어간다 */
export type ListItem = Record<string, string> & { no: string };

/** 상품 도구가 받아 오는 목록의 최대 개수와 값 하나의 최대 길이 — 바깥 API 가 많이 · 길게 돌려줘도 대화 상태를 키우지 않는다 */
const MAX_ITEMS = 5;
const MAX_VALUE = 300;
const clip = (v: unknown): string => String(v ?? '').slice(0, MAX_VALUE);

/** 실제로 부르는 도구의 결과 — result 는 도구의 출구 이름 */
export interface PartCall { result: string; vars: Record<string, unknown> }

async function getJson(url: string): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const res = await fetch(url, { signal: AbortSignal.timeout(3000), headers: { accept: 'application/json' } });
  return { status: res.status, body: res.status === 200 ? (await res.json()) as Record<string, unknown> : null };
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
   * baseUrl 은 실행 서비스가 설정(SHOP_API_URL)에서 넘긴다 — 비어 있으면 부르지 않고 「시스템 오류」
   */
  call?: (inputs: Record<string, string>, baseUrl: string) => Promise<PartCall>;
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
  {
    id: 'product_search', name: '상품 검색', desc: '검색어로 상품을 찾아 이름 · 가격 · 재고를 최대 5개 가져옵니다.',
    inputs: [{ label: '검색어', req: true }],
    outputs: [{ key: 'products', label: '상품 목록', type: 'list' }, { key: 'product_count', label: '찾은 상품 수', type: 'number' }],
    results: ['성공', '대상 없음', '시스템 오류'],
    dev: ['GET {SHOP_API_URL}/products?q={검색어}&limit=5', 'products ← $.items[*] (no · name · price · stock · category) · product_count ← $.total', '200·1건 이상 성공 · 200·0건 대상 없음 · 그 밖·3초 초과 시스템 오류'],
    mock: () => ({ products: [{ no: '1001', name: '예시 상품', price: 'KRW 10,000', stock: '구매 가능', category: '기타' }], product_count: 1 }),
    call: async (inputs, baseUrl) => {
      const { status, body } = await getJson(`${baseUrl}/products?q=${encodeURIComponent(inputs['검색어'] ?? '')}&limit=${MAX_ITEMS}`);
      if (status !== 200 || !Array.isArray(body?.items)) return { result: '시스템 오류', vars: {} };
      const products = (body!.items as Record<string, unknown>[]).slice(0, MAX_ITEMS)
        .map((it) => Object.fromEntries(['no', 'name', 'price', 'stock', 'category'].map((k) => [k, clip(it[k])])));
      return { result: products.length ? '성공' : '대상 없음', vars: { products, product_count: Number(body!.total ?? products.length) || products.length } };
    },
  },
  {
    id: 'product_detail', name: '상품 상세', desc: '상품번호로 상품의 소재 · 정보 · 취급 안내와 상품 페이지 주소를 가져옵니다.',
    inputs: [{ label: '상품번호', req: true }],
    outputs: [
      { key: 'product_name', label: '상품명', type: 'text' }, { key: 'product_price', label: '가격', type: 'text' }, { key: 'product_stock', label: '재고', type: 'text' },
      { key: 'product_material', label: '소재', type: 'text' }, { key: 'product_info', label: '제품 정보', type: 'text' }, { key: 'product_care', label: '취급 안내', type: 'text' },
      { key: 'product_url', label: '상품 페이지 주소', type: 'text' },
    ],
    results: ['성공', '대상 없음', '시스템 오류'],
    dev: ['GET {SHOP_API_URL}/products/{상품번호}', 'product_* ← $.name · $.price · $.stock · $.material · $.info · $.care · $.url', '200 성공 · 404 대상 없음 · 그 밖·3초 초과 시스템 오류'],
    mock: () => ({ product_name: '예시 상품', product_price: 'KRW 10,000', product_stock: '구매 가능', product_material: '면 100', product_info: '레귤러 핏', product_care: '단독 세탁', product_url: 'https://example.test/products/1001' }),
    call: async (inputs, baseUrl) => {
      const { status, body } = await getJson(`${baseUrl}/products/${encodeURIComponent(inputs['상품번호'] ?? '')}`);
      if (status === 404) return { result: '대상 없음', vars: {} };
      if (status !== 200 || !body) return { result: '시스템 오류', vars: {} };
      const pick = (k: string) => clip(body[k]);
      return { result: '성공', vars: { product_name: pick('name'), product_price: pick('price'), product_stock: pick('stock'), product_material: pick('material'), product_info: pick('info'), product_care: pick('care'), product_url: pick('url') } };
    },
  },
];

export const BASIC_PARTS = [
  { kind: '입력 항목', name: '휴대폰 인증', desc: '6자리 번호를 보내고 맞는지 확인합니다. 3번 틀리면 「인증 3회 실패」 출구로 갑니다.', dev: ['문자 발송 모듈 · 번호당 하루 5회', '번호는 해시만 저장'] },
  { kind: '노드', name: '문서 검색', desc: '지식 화면에서 공개한 문서에서 근거를 찾아 답합니다. 근거가 기준보다 약하거나 답에 인용이 없으면 답하지 않습니다.', dev: ['낱말(BM25) · 뜻(임베딩) 하이브리드 검색 → 언어 모델이 근거 조각만으로 답하고 인용을 붙임', '기준(코사인 유사도)은 비워 두면 봇의 기본값, 노드마다 바꿀 수 있음'] },
  { kind: '노드', name: '상담사 연결', desc: '대화 요약과 고른 값을 상담사 화면에 넘깁니다.', dev: ['모의 연결기(mock)', '상담 시간: 평일 9~18시'] },
];

export const partById = (id: string | undefined) => PARTS.find((p) => p.id === id);

export const TYPES: Record<NodeType, { label: string; icon: string; cat: 'talk' | 'flow' | 'link' | 'ai'; desc: string }> = {
  start: { label: '시작', icon: '시', cat: 'flow', desc: '흐름이 시작되는 곳. 인텐트나 이벤트로 들어옵니다' },
  message: { label: '메시지', icon: '말', cat: 'talk', desc: '봇이 말합니다. {변수}를 넣을 수 있습니다' },
  choice: { label: '버튼 선택', icon: '버', cat: 'talk', desc: '보기를 보여 주고 고른 것에 따라 나뉩니다' },
  form: { label: '입력 폼', icon: '폼', cat: 'talk', desc: '여러 값을 한 번에 받습니다(휴대폰 인증 포함)' },
  list: { label: '목록', icon: '목', cat: 'talk', desc: '조회한 목록을 보여 주고 하나를 고르게 합니다' },
  condition: { label: '조건 분기', icon: '분', cat: 'flow', desc: '변수 값에 따라 길을 나눕니다' },
  set: { label: '값 설정', icon: '값', cat: 'flow', desc: '변수에 값을 넣습니다' },
  jump: { label: '다른 흐름으로', icon: '이', cat: 'flow', desc: '다른 시나리오로 넘어갑니다' },
  module: { label: '모듈 호출', icon: '모', cat: 'flow', desc: '만들어 둔 모듈을 부르고, 모듈이 끝난 결과에 따라 나뉩니다' },
  end: { label: '종료', icon: '끝', cat: 'flow', desc: '마지막 말을 하고 대화를 끝냅니다' },
  tool: { label: '도구 호출', icon: '도', cat: 'link', desc: '등록된 API 도구를 부르고 결과에 따라 나뉩니다' },
  handoff: { label: '상담사 연결', icon: '상', cat: 'link', desc: '받은 값과 함께 상담사에게 넘깁니다' },
  doc: { label: '문서 검색', icon: '문', cat: 'ai', desc: '문서에서 근거를 찾아 답합니다. 근거가 없으면 답하지 않습니다' },
};

export const PALETTE: [string, NodeType[]][] = [
  ['대화', ['message', 'choice', 'form', 'list']],
  ['흐름', ['condition', 'set', 'jump', 'module', 'end']],
  ['연동', ['tool', 'handoff', 'doc']],
];

export const FIELD_TYPES: Record<string, string> = { radio: '선택(버튼)', select: '선택(목록)', text: '글자', number: '숫자', date: '날짜(오늘부터)', time: '시간', phone_verify: '휴대폰 인증', bizno: '사업자등록번호' };
/** 글자로 받는 항목의 입력칸에 흐리게 보여 줄 적는 법. 날짜 · 시간은 고객이 말로 적고(「내일」 · 「오후 2시」) 서버가 읽어서 「11/29(일)」 · 「14:00」으로 남긴다 */
export const FIELD_HINTS: Record<string, string> = { bizno: '숫자 10자리', date: '내일, 12월 3일', time: '오후 2시, 14:30' };

const OK_PORTS = ['다음', '완료', '성공', '고름', '답함', '연결됨'];
const WARN_PORTS = ['그 외', '대상 없음', '0건', '근거 없음', '상담 시간 아님', '인증 3회 실패', '나가기', '변경 불가 시간', '예약 불가 시간'];
/** 비워 둬도 「확인」을 띄우지 않는 출구 — 여기서 대화가 끝나는 것이 정상이다. */
export const ENDABLE: Partial<Record<NodeType, string[]>> = { handoff: ['연결됨'], doc: ['답함'] };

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
export function portsOf(n: GNode, flows?: Flow[]): string[] {
  const c = n.cfg || {};
  switch (n.type) {
    case 'module': return moduleExits(c.module, flows || currentFlows());
    case 'start': case 'message': case 'set': return ['다음'];
    case 'choice': return (c.options || []).map((o: { label: string }) => o.label).concat(['그 외']);
    case 'form': return ['완료'].concat((c.fields || []).some((f: { type: string }) => f.type === 'phone_verify') ? ['인증 3회 실패'] : []).concat(['나가기']);
    case 'list': return ['고름', '0건'];
    case 'condition': return (c.branches || []).map((b: { name: string }) => b.name).concat(['그 외']);
    case 'tool': { const p = partById(c.part); return p ? p.results.slice() : ['성공', '시스템 오류']; }
    case 'doc': return ['답함', '근거 없음'];
    case 'handoff': return ['연결됨', '상담 시간 아님'];
    default: return [];
  }
}

export function defaultCfg(type: NodeType): Cfg {
  switch (type) {
    case 'start': return { intent: '' };
    case 'message': return { text: '안내 문구를 적어 주세요.' };
    case 'choice': return { text: '무엇을 도와드릴까요?', options: [{ label: '보기 1' }, { label: '보기 2' }], saveTo: newId('choice_') };
    case 'form': return { title: '정보 입력', desc: '', fields: [{ key: newId('field_'), label: '항목', type: 'text', required: true, visible: null }] };
    case 'list': return { source: 'reservations', title: '골라 주세요', columns: ['when', 'branch'], saveTo: 'selected_reservation_no' };
    case 'condition': return { branches: [{ name: '조건 1', match: 'all', rows: [{ target: '', op: 'eq', value: '' }] }] };
    case 'set': return { key: '', value: '' };
    case 'jump': return { flow: '' };
    case 'module': return { module: '' };
    case 'end': return { text: '' };
    case 'tool': return { part: '', inputs: {} };
    case 'handoff': return { message: '상담사에게 연결할게요.', pass: [] };
    case 'doc': return { sources: [] };
    default: return {};
  }
}
