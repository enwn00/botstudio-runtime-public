// API 도구 계약 · 문서 · 노드 종류 · 출구 규칙.
import { curBot } from './context.ts';
import type { Cfg, Flow, GNode, NodeType } from './types.ts';
import { clone, newId } from './util.ts';

export interface Reservation { no: string; when: string; branch: string; room: string; status: string }

export const RESERVATIONS: Reservation[] = [
  { no: 'R-2411-0031', when: '11/20(목) 14:00~16:00', branch: '강남점', room: '3번 회의실', status: '예약 확정' },
  { no: 'R-2411-0057', when: '11/27(목) 10:00~11:00', branch: '판교점', room: '라운지 B', status: '예약 확정' },
];

export const LIST_COLUMNS: Record<string, [keyof Reservation, string][]> = {
  reservations: [['when', '이용일시'], ['branch', '지점'], ['room', '회의실'], ['status', '상태'], ['no', '예약번호']],
};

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
    mock: () => ({ reservations: clone(RESERVATIONS), reservation_count: RESERVATIONS.length }),
  },
  {
    id: 'reservation_change', name: '예약 변경 등록', desc: '고른 예약의 이용일시를 바꿉니다.',
    inputs: [{ label: '예약번호', req: true }, { label: '바꿀 이용일시', req: true }],
    outputs: [{ key: 'changed_reservation_no', label: '변경 후 예약번호', type: 'text' }],
    results: ['성공', '변경 불가 시간', '시스템 오류'],
    dev: ['POST https://api.example.test/reservations/{no}/change', '입력 위치: path (no), body (startAt)', 'changed_reservation_no ← $.data.reservationNo', '0000 성공 · 0409 변경 불가 시간'],
    mock: () => ({ changed_reservation_no: 'R-2411-0099' }),
  },
];

export const BASIC_PARTS = [
  { kind: '입력 항목', name: '휴대폰 인증', desc: '6자리 번호를 보내고 맞는지 확인합니다. 3번 틀리면 「인증 3회 실패」 출구로 갑니다.', dev: ['문자 발송 모듈 · 번호당 하루 5회', '번호는 해시만 저장'] },
  { kind: '노드', name: '문서 검색', desc: '연결된 문서에서 근거를 찾아 답합니다. 기준보다 낮으면 답하지 않습니다.', dev: ['색인: 이용안내.pdf, 요금표.pdf, 환불규정.pdf', '유사도 기준 0.75 (노드마다 바꿀 수 있음)'] },
  { kind: '노드', name: '상담사 연결', desc: '대화 요약과 고른 값을 상담사 화면에 넘깁니다.', dev: ['모의 연결기(mock)', '상담 시간: 평일 9~18시'] },
];

export const partById = (id: string | undefined) => PARTS.find((p) => p.id === id);

export interface Doc { name: string; where: string; chunks: number; updated: string; keys: string[]; score: number; answer: string }

export const DOCS: Doc[] = [
  { name: '환불규정.pdf', where: '2조', chunks: 18, updated: '11/03', keys: ['수수료', '환불 규정', '위약', '취소 규정', '취소하면'], score: 0.82, answer: '예약 시작 24시간 전까지는 무료로 바꾸거나 취소할 수 있어요. 24시간이 안 남았으면 이용 요금의 50%가 부과돼요.' },
  { name: '이용안내.pdf', where: '1장', chunks: 24, updated: '10/28', keys: ['주차', '와이파이', 'wifi', '운영 시간', '몇 시', '출입'], score: 0.79, answer: '모든 지점은 평일 8시부터 22시까지 운영하고, 주차는 2시간까지 무료예요. 와이파이 비밀번호는 각 층 안내판에 있어요.' },
  { name: '요금표.pdf', where: '회의실 요금', chunks: 6, updated: '09/30', keys: ['요금', '가격', '얼마'], score: 0.77, answer: '회의실은 1시간에 2만 원부터예요. 정기 회원은 10% 할인돼요.' },
];

/** 시안 검색: 키워드가 들어 있고 유사도가 기준 이상인 첫 문서. 실제 서비스에서는 임베딩 검색으로 바꾼다. */
export function searchDocs(text: string, threshold = 0.75, sources: string[] | null = null): Doc | null {
  const t = String(text).toLowerCase();
  const doc = DOCS.find((d) => (!sources || sources.includes(d.name)) && d.keys.some((k) => t.includes(k)));
  if (!doc || doc.score < threshold) return null;
  return doc;
}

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

export const FIELD_TYPES: Record<string, string> = { radio: '선택(버튼)', select: '선택(목록)', text: '글자', number: '숫자', phone_verify: '휴대폰 인증', bizno: '사업자등록번호' };

const OK_PORTS = ['다음', '완료', '성공', '고름', '답함', '연결됨'];
const WARN_PORTS = ['그 외', '대상 없음', '0건', '근거 없음', '상담 시간 아님', '인증 3회 실패', '나가기', '변경 불가 시간'];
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
    case 'doc': return { sources: DOCS.map((d) => d.name), threshold: 0.75 };
    default: return {};
  }
}
