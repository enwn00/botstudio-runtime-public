// 그래프 도우미 · 노드 크기 · 자동 정렬 · AI/템플릿용 그래프 만들기 · 버전 표시.
import { defaultCfg, portsOf } from './catalog.ts';
import type { Cfg, Flow, FlowKind, GEdge, GNode, Graph, NodeType } from './types.ts';
import { clone, newId } from './util.ts';
import { customerNameToSave } from './customerName.ts';

/* 노드 카드 크기 — globals.css 의 .gnode 칸 높이와 맞춘다(엣지 좌표를 DOM 대신 계산으로 구한다). */
export const NODE_W = 218;
const BASE_H = 78; // 테두리 2 + 머리 28 + 제목 22 + 요약 26
export const nodeHeight = (n: GNode) => { const p = portsOf(n).length; return BASE_H + (p ? 1 + 24 * p : 0); };
export const inPoint = (n: GNode) => ({ x: n.x, y: n.y + 23 });
export const outPoint = (n: GNode, index: number) => ({ x: n.x + NODE_W - 0.5, y: n.y + 90 + 24 * index });

export function GB() {
  const g: Graph = { nodes: [], edges: [] };
  return {
    g,
    n(type: NodeType, title: string, cfg: Cfg | null, x: number, y: number, extra?: Partial<GNode>) {
      const id = newId('n');
      g.nodes.push(Object.assign({ id, type, title, cfg: cfg || defaultCfg(type), x, y }, extra || {}));
      return id;
    },
    e(from: string, port: string, to: string) { g.edges.push({ id: newId('e'), from, port, to }); },
  };
}

export const edgeFrom = (g: Graph, from: string, port: string): GEdge | undefined => g.edges.find((e) => e.from === from && e.port === port);

export function setEdge(g: Graph, from: string, port: string, to: string | null) {
  g.edges = g.edges.filter((e) => !(e.from === from && e.port === port));
  if (to) g.edges.push({ id: newId('e'), from, port, to });
}

export function reachable(g: Graph): Set<string> {
  const s = g.nodes.find((n) => n.type === 'start');
  const seen = new Set<string>();
  if (!s) return seen;
  const q = [s.id];
  seen.add(s.id);
  while (q.length) {
    const id = q.shift()!;
    g.edges.filter((e) => e.from === id).forEach((e) => { if (!seen.has(e.to)) { seen.add(e.to); q.push(e.to); } });
  }
  return seen;
}

export function ancestors(g: Graph, id: string): Set<string> {
  const seen = new Set<string>();
  const q = [id];
  while (q.length) {
    const cur = q.shift()!;
    g.edges.filter((e) => e.to === cur).forEach((e) => { if (!seen.has(e.from)) { seen.add(e.from); q.push(e.from); } });
  }
  return seen;
}

/** 시작에서 너비 우선으로 단계를 매겨 270px 간격 열로 놓는다. */
export function autoLayout(g: Graph) {
  const start = g.nodes.find((n) => n.type === 'start');
  if (!start) return;
  const level: Record<string, number> = { [start.id]: 0 };
  const order = [start.id];
  const q = [start.id];
  while (q.length) {
    const id = q.shift()!;
    g.edges.filter((e) => e.from === id).forEach((e) => {
      if (level[e.to] === undefined) { level[e.to] = level[id] + 1; q.push(e.to); order.push(e.to); }
    });
  }
  let max = Math.max(...Object.values(level));
  g.nodes.forEach((n) => { if (level[n.id] === undefined) { level[n.id] = ++max; order.push(n.id); } });
  const colY: Record<number, number> = {};
  order.forEach((id) => {
    const n = g.nodes.find((x) => x.id === id)!;
    const l = level[id];
    colY[l] = colY[l] || 40;
    n.x = 40 + l * 270;
    n.y = colY[l];
    colY[l] += nodeHeight(n) + 40;
  });
}

export const startOf = (g: Graph) => g.nodes.find((n) => n.type === 'start');
export const startIntent = (f: Flow): string => startOf(f.graph)?.cfg.intent || '';
/** 시작 코드 — 챗봇을 연 주소(?start=…)가 넘긴 코드가 이 값과 같으면 대화를 이 시나리오로 시작한다. 영문 · 숫자 · 밑줄 · 붙임표 40자까지 */
export const START_CODE_RE = /^[A-Za-z0-9_-]{1,40}$/;
export const startCodeOf = (g: Graph): string => String(startOf(g)?.cfg.startCode ?? '').trim();
/** 그래프 같음 비교용 글 — 객체 키를 가나다순으로 늘어놓는다. 서버(MySQL JSON 칸)는 키 순서를 바꿔 돌려주므로,
 * 공개 직후 화면이 가진 그래프와 서버가 돌려준 공개본을 그냥 JSON.stringify 로 견주면 같은 그래프도 다르게 나온다 */
const sortKeys = (_k: string, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v);
export const gkey = (g: Graph) => JSON.stringify(g, sortKeys);

/**
 * 초안이 운영 판과 같은가 — 그래프와 고객용 이름을 함께 본다. 서버가 운영 판의 고객용 이름을 주지 않은 옛 응답(undefined)은 그래프만 본다.
 * 고객용 이름만 바꾼 초안도 공개할 것이 있다(머리 「초안」 · [공개] · 공개 대기 수)
 */
export const sameAsLive = (f: Flow): boolean =>
  !!f.live && gkey(f.graph) === gkey(f.live.graph) && (f.live.customerName === undefined || customerNameToSave(f.customerName) === customerNameToSave(f.live.customerName));

export function versionLabel(f: Flow): { text: string; tone: 'ok' | 'warn' | 'brand' } {
  if (!f.live) return { text: '초안 v1 · 공개 전', tone: 'warn' };
  if (sameAsLive(f)) return { text: `운영 중 v${f.live.ver}`, tone: 'ok' };
  return { text: `운영 중 v${f.live.ver} · 초안 v${f.live.ver + 1}`, tone: 'brand' };
}

/** 서버(PHP)를 거친 그래프에서 빈 객체가 배열로 바뀌었을 때를 대비해 고친다. */
export function normalizeGraph(g: Graph): Graph {
  const out: Graph = { nodes: Array.isArray(g?.nodes) ? g.nodes : [], edges: Array.isArray(g?.edges) ? g.edges : [] };
  out.nodes.forEach((n) => {
    if (!n.cfg || Array.isArray(n.cfg)) n.cfg = {};
    if (n.type === 'tool' && (!n.cfg.inputs || Array.isArray(n.cfg.inputs))) n.cfg.inputs = {};
  });
  return out;
}

/* ── 그래프 만들기(AI 레시피 · 템플릿 · 새 봇) ── */
export const MEMBER_FORM = (): Cfg => ({
  title: '회원 확인', desc: '본인 확인을 위해 정보를 입력해 주세요.', fields: [
    { key: 'member_type', label: '회원 유형', type: 'radio', options: ['개인', '법인'], required: true, visible: null },
    { key: 'member_name_input', label: '이름', type: 'text', required: true, visible: { target: 'member_type', op: 'eq', value: '개인' } },
    { key: 'phone', label: '휴대폰 번호', type: 'phone_verify', required: true, visible: { target: 'member_type', op: 'eq', value: '개인' } },
    { key: 'biz_no', label: '사업자등록번호', type: 'bizno', required: true, visible: { target: 'member_type', op: 'eq', value: '법인' } },
  ],
});
export const MEMBER_INPUTS = (): Cfg => ({ '회원 유형': 'member_type', '이름': 'member_name_input', '휴대폰 번호': 'phone', '사업자등록번호': 'biz_no' });

export function buildChangeAI(): Graph {
  const b = GB(); const A = { ai: true };
  const s = b.n('start', '예약 변경', { intent: '예약 변경' }, 0, 0, A);
  const form = b.n('form', '회원 확인', MEMBER_FORM(), 0, 0, A);
  const find = b.n('tool', '회원 찾기', { part: 'member_find', inputs: MEMBER_INPUTS() }, 0, 0, { ai: true, aiNote: '「예약 내역 조회」에 회원번호가 필요해서 앞에 넣었습니다(검증 1차 실패 뒤)' });
  const list = b.n('tool', '예약 내역 조회', { part: 'reservation_list', inputs: { '회원번호': 'member_no' } }, 0, 0, A);
  const pick = b.n('list', '예약 내역', { source: 'reservations', title: '바꿀 예약을 골라 주세요', columns: ['when', 'branch', 'room', 'status'], saveTo: 'selected_reservation_no' }, 0, 0, A);
  const end = b.n('end', '종료', { text: '고르신 예약을 확인했어요. 날짜·시간 바꾸기는 다음 단계에서 이어 만들 예정이에요.' }, 0, 0, A);
  b.e(s, '다음', form); b.e(form, '완료', find); b.e(find, '성공', list); b.e(list, '성공', pick); b.e(pick, '고름', end);
  autoLayout(b.g);
  return b.g;
}

export function buildRefund(ai: boolean): Graph {
  const b = GB(); const A = ai ? { ai: true } : {};
  const s = b.n('start', '환불 요청', { intent: '환불 요청' }, 40, 60, A);
  const form = b.n('form', '회원 확인', MEMBER_FORM(), 300, 40, A);
  const find = b.n('tool', '회원 찾기', { part: 'member_find', inputs: MEMBER_INPUTS() }, 580, 40, A);
  const list = b.n('tool', '이용 내역 조회', { part: 'reservation_list', inputs: ai ? { '회원번호': 'member_no' } : {} }, 860, 40, Object.assign({ aiNote: '「이용 내역」을 「예약 내역 조회」 도구로 읽었습니다. 맞는지 확인해 주세요.' }, A));
  const pick = b.n('list', '이용 내역', { source: 'reservations', title: '환불받을 이용 건을 골라 주세요', columns: ['when', 'branch', 'room'], saveTo: 'selected_reservation_no' }, 1140, 40, A);
  const cancel = b.n('tool', '결제 취소', { part: '', inputs: {} }, 1420, 40, Object.assign({ missing: '결제 취소' }, A));
  b.e(s, '다음', form); b.e(form, '완료', find); b.e(find, '성공', list); b.e(list, '성공', pick); b.e(pick, '고름', cancel);
  if (ai) autoLayout(b.g);
  return b.g;
}

export function buildRefundHandoff(): Graph {
  const g = buildRefund(true);
  const cancel = g.nodes.find((n) => n.missing)!;
  cancel.type = 'handoff';
  cancel.title = '상담사 연결';
  cancel.cfg = { message: '환불은 상담사가 확인해 드릴게요. 고르신 이용 건을 함께 넘겨 드려요.', pass: ['member_no', 'selected_reservation_no'] };
  delete cancel.missing;
  cancel.aiNote = '「결제 취소」 도구가 없어 상담사 연결로 바꿨습니다';
  return g;
}

export function buildFallback(): Graph {
  const b = GB();
  const s = b.n('start', '이해 못 한 발화', { event: '인텐트로 분류되지 않은 발화' }, 40, 60);
  const d = b.n('doc', '문서에서 찾기', { sources: [] }, 300, 40);
  const m = b.n('message', '모름 안내', { text: '죄송해요, 그 부분은 제가 정확히 안내해 드리기 어려워요. 다르게 물어봐 주시거나 「상담사」라고 하시면 연결해 드릴게요.' }, 580, 160);
  const e = b.n('end', '끝', { text: '' }, 860, 180);
  b.e(s, '다음', d); b.e(d, '근거 없음', m); b.e(m, '다음', e);
  return b.g;
}

export function buildHandoffFlow(): Graph {
  const b = GB();
  const s = b.n('start', '상담사 요청', { event: '「상담사」 요청이나 다른 흐름의 연결' }, 40, 60);
  const h = b.n('handoff', '상담사 연결', { message: '상담사에게 연결할게요.', pass: [] }, 300, 40);
  const e = b.n('end', '상담 시간 안내', { text: '지금은 상담 시간이 아니에요. 평일 9시부터 18시까지 연결해 드려요.' }, 580, 120);
  b.e(s, '다음', h); b.e(h, '상담 시간 아님', e);
  return b.g;
}

export function simpleWelcome(text: string): Graph {
  const b = GB();
  const s = b.n('start', '대화 시작', { event: '대화방이 열릴 때' }, 40, 60);
  const m = b.n('message', '인사', { text }, 300, 40);
  const e = b.n('end', '끝', { text: '' }, 580, 60);
  b.e(s, '다음', m); b.e(m, '다음', e);
  return b.g;
}

export interface NewFlowPayload { id: string; name: string; kind: FlowKind; active: boolean; archived?: boolean; graph: Graph; live?: { ver: number; graph: Graph } }

/** 새 봇의 기본 흐름 3개(시작 인사 · 못 알아들었을 때 · 상담사 연결) — 처음부터 v1 로 공개된 상태. 종류 값(kind)은 '폴백' 그대로다. */
export function systemFlowPayloads(welcomeText: string): NewFlowPayload[] {
  return ([
    ['시작 인사', '시작', simpleWelcome(welcomeText)],
    ['못 알아들었을 때', '폴백', buildFallback()],
    ['상담사 연결', '상담사', buildHandoffFlow()],
  ] as [string, FlowKind, Graph][]).map(([name, kind, graph]) => ({ id: newId('f'), name, kind, active: true, graph, live: { ver: 1, graph: clone(graph) } }));
}

export const TEMPLATES: { name: string; desc: string; build: () => Graph }[] = [
  { name: '본인 확인 후 조회', desc: '입력 폼(휴대폰 인증) → 회원 찾기 → 안내', build: () => {
    const b = GB();
    const s = b.n('start', '시작', { intent: '' }, 40, 60); const f = b.n('form', '회원 확인', MEMBER_FORM(), 300, 40);
    const t = b.n('tool', '회원 찾기', { part: 'member_find', inputs: MEMBER_INPUTS() }, 580, 40);
    const m = b.n('message', '확인 완료', { text: '{member_name}님, 확인됐어요.' }, 860, 40); const e = b.n('end', '끝', { text: '' }, 1140, 60);
    b.e(s, '다음', f); b.e(f, '완료', t); b.e(t, '성공', m); b.e(m, '다음', e);
    return b.g;
  } },
  { name: '자주 묻는 질문', desc: '문서 검색 → 근거 없으면 상담사 연결 제안', build: () => {
    const b = GB();
    const s = b.n('start', '시작', { intent: '' }, 40, 60); const d = b.n('doc', '문서에서 찾기', defaultCfg('doc'), 300, 40);
    const c = b.n('choice', '상담사 제안', { text: '문서에서 찾지 못했어요. 상담사와 연결할까요?', options: [{ label: '연결해 주세요' }, { label: '괜찮아요' }], saveTo: 'want_agent' }, 580, 160);
    const h = b.n('handoff', '상담사 연결', defaultCfg('handoff'), 860, 120); const e = b.n('end', '끝', { text: '필요하시면 다시 불러 주세요.' }, 860, 300);
    b.e(s, '다음', d); b.e(d, '근거 없음', c); b.e(c, '연결해 주세요', h); b.e(c, '괜찮아요', e); b.e(c, '그 외', e);
    return b.g;
  } },
  { name: '버튼 메뉴', desc: '보기 3개로 길을 나눔', build: () => {
    const b = GB();
    const s = b.n('start', '시작', { intent: '' }, 40, 60);
    const c = b.n('choice', '메뉴', { text: '무엇을 도와드릴까요?', options: [{ label: '메뉴 1' }, { label: '메뉴 2' }, { label: '메뉴 3' }], saveTo: 'menu_pick' }, 300, 40);
    b.e(s, '다음', c);
    return b.g;
  } },
  { name: '상담사 바로 연결', desc: '안내 후 상담사 연결', build: () => {
    const b = GB();
    const s = b.n('start', '시작', { intent: '' }, 40, 60); const m = b.n('message', '안내', { text: '상담사가 도와드릴게요.' }, 300, 40);
    const h = b.n('handoff', '상담사 연결', defaultCfg('handoff'), 580, 40);
    b.e(s, '다음', m); b.e(m, '다음', h);
    return b.g;
  } },
];
