// 공개 스냅샷 — 설계 서비스(botstudio-api)가 넘기는 「지금 고객에게 나가야 하는 봇 한 벌」.
// 실행 서비스는 설계 서비스의 DB 를 읽지 않고 이 스냅샷만 본다. 모양은 botstudio-docker/docs/설계_MSA_전환.md 의 계약 1 과 같다.
import { normalizeGraph } from './engine/graph.ts';
import type { ApiTool, Bot, Entity, FlowKind, Graph, Slot } from './engine/types.ts';
import { logoErrors } from './logo.ts';

/** 지식 문서의 조각 하나 — 설계 서비스(KnowledgeChunker)가 제목 단위로 나눈 것. hash 가 같으면 내용이 같다 */
export interface KnowledgeChunk { id: string; doc: string; heading: string; text: string; hash: string }
/** 릴리스에 실린 지식 — 공개된 문서(미리보기는 초안)와 그 조각 */
export interface SnapshotKnowledge { docs: { id: string; title: string; ver: number }[]; chunks: KnowledgeChunk[] }

export interface IntroMenu { icon?: string; label: string; say: string }
/** 첫 화면 안내 카드 — 비운 줄은 화면이 숨긴다. 이 칸이 들어가기 전에 만든 릴리스에는 없다(화면은 기본 문구) */
export interface IntroGuide { use: boolean; title: string; flow: string; ask: string; resume: string }
export interface Intro { use: boolean; greeting: string; highlight: string; sub: string; menus: IntroMenu[]; guide?: IntroGuide }

export interface Snapshot {
  botId: string;
  /** 봇마다 1씩 오르는 번호. 공개 · 학습 · 스킨 저장이 모두 이 번호를 올린다 */
  release: number;
  createdAt: string;
  /** 봇을 만든 때 — 고객 목록을 관리자 목록과 같은 순서로 놓는 데 쓴다. 이 값을 넣기 전에 만든 릴리스에는 없다 */
  botCreatedAt?: string;
  reason: string;
  name: string;
  channels: string[];
  skin: Record<string, unknown>;
  intro: Intro;
  nlu: { ok: number; ask: number };
  /** 학습된 예시 문장만 들어 있다 */
  intents: { name: string; examples: string[]; slots: Slot[]; answer: string; /** 거절 · 범위 밖 인텐트 — 되묻지 않고 간편 답변(거절 답)을 바로 준다 */ refuse?: boolean }[];
  entities: Entity[];
  /** 켜져 있고 공개된 흐름(모듈 포함)의 운영 그래프. 미리보기 스냅샷에는 초안 그래프와 켜짐 여부(active)가 들어 있다 */
  flows: { id: string; name: string; /** 고객용 이름 — 흐름 전환 확인 질문에 보이는 이름(없거나 비면 name) */ customerName?: string | null; kind: FlowKind; ver: number; graph: Graph; active?: boolean }[];
  /** 지식 문서. 지식이 들어가기 전에 만든 릴리스에는 없다(그때는 문서가 없는 것으로 본다) */
  knowledge?: SnapshotKnowledge;
  /** 관리자가 등록한 API 도구. 도구가 들어가기 전에 만든 릴리스에는 없다 */
  tools?: ApiTool[];
  /** 상담사 연결 문구(고칠목록 E-7) — 상담사 연결 노드의 안내 문구가 비면 쓴다. 넣은 봇만 있다 */
  handoff?: { message: string };
}

/** 지식이 없는 릴리스(지식이 들어가기 전에 만든 것)도 같은 모양으로 읽는다 */
export const knowledgeOf = (s: Snapshot): SnapshotKnowledge => s.knowledge ?? { docs: [], chunks: [] };

export const FLOW_KINDS: FlowKind[] = ['일반', '모듈', '시작', '폴백', '상담사', '이벤트'];
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isGuide = (v: unknown): v is IntroGuide => isObject(v) && typeof v.use === 'boolean' && ['title', 'flow', 'ask', 'resume'].every((k) => isText(v[k]));

/**
 * 받은 것이 스냅샷 모양인지 본다. 문제가 있으면 사람이 읽을 문장을 돌려준다(비어 있으면 통과).
 * 미리보기(preview)는 관리자 테스트 탭이 보내는 초안이다 — 릴리스 번호가 없고, 시작 노드가 없는 흐름도 받는다(엔진이 「시작 노드가 없어요」라고 알린다).
 */
export function snapshotErrors(input: unknown, { preview = false }: { preview?: boolean } = {}): string[] {
  if (!isObject(input)) return ['스냅샷은 JSON 객체여야 합니다.'];
  const errors: string[] = [];
  if (!isText(input.botId) || !/^[A-Za-z0-9_]{1,40}$/.test(input.botId)) errors.push('botId 는 영문 · 숫자 · 밑줄 1~40자여야 합니다.');
  if (!preview && (!Number.isInteger(input.release) || (input.release as number) < 1)) errors.push('release 는 1 이상의 정수여야 합니다.');
  if (!isText(input.name) || !input.name.trim()) errors.push('name(봇 이름)이 비어 있습니다.');
  if (!isObject(input.skin)) errors.push('skin 이 없습니다.');
  else errors.push(...logoErrors(input.skin));
  if (!isObject(input.intro) || typeof input.intro.use !== 'boolean' || !Array.isArray(input.intro.menus)) errors.push('intro 의 모양이 맞지 않습니다(use · menus).');
  else if (input.intro.guide !== undefined && !isGuide(input.intro.guide)) errors.push('intro.guide 의 모양이 맞지 않습니다(use · title · flow · ask · resume).');
  const nlu = input.nlu;
  if (!isObject(nlu) || typeof nlu.ok !== 'number' || typeof nlu.ask !== 'number' || !(nlu.ask > 0 && nlu.ask < nlu.ok && nlu.ok <= 1)) errors.push('nlu 는 0 < ask < ok ≤ 1 이어야 합니다.');
  if (!Array.isArray(input.entities)) errors.push('entities 는 배열이어야 합니다.');
  if (!Array.isArray(input.intents)) errors.push('intents 는 배열이어야 합니다.');
  else input.intents.forEach((it, i) => {
    if (!isObject(it) || !isText(it.name) || !Array.isArray(it.examples) || !it.examples.every(isText) || !Array.isArray(it.slots)) errors.push(`intents[${i}] 의 모양이 맞지 않습니다(name · examples · slots).`);
    else if (it.refuse !== undefined && typeof it.refuse !== 'boolean') errors.push(`intents[${i}].refuse 는 참 · 거짓이어야 합니다.`);
  });
  if (!Array.isArray(input.flows)) errors.push('flows 는 배열이어야 합니다.');
  else {
    const ids = new Set<string>();
    input.flows.forEach((f, i) => {
      if (!isObject(f) || !isText(f.id) || !isText(f.name) || !FLOW_KINDS.includes(f.kind as FlowKind) || !Number.isInteger(f.ver)) { errors.push(`flows[${i}] 의 모양이 맞지 않습니다(id · name · kind · ver).`); return; }
      if (f.customerName !== undefined && f.customerName !== null && !isText(f.customerName)) errors.push(`흐름 「${f.name}」의 customerName(고객용 이름)은 글자여야 합니다.`);
      if (ids.has(f.id)) errors.push(`흐름 id 가 겹칩니다: ${f.id}`);
      ids.add(f.id);
      const g = f.graph;
      if (!isObject(g) || !Array.isArray(g.nodes) || !Array.isArray(g.edges)) errors.push(`흐름 「${f.name}」에 그래프(nodes · edges)가 없습니다.`);
      else if (!preview && g.nodes.filter((n) => isObject(n) && n.type === 'start').length !== 1) errors.push(`흐름 「${f.name}」의 시작 노드가 하나가 아닙니다.`);
      else errors.push(...g.nodes.flatMap((n) => nodeCfgErrors(f.name as string, n)));
    });
  }
  if (input.knowledge !== undefined) errors.push(...knowledgeErrors(input.knowledge));
  if (input.tools !== undefined) errors.push(...toolErrors(input.tools));
  if (input.handoff !== undefined && (!isObject(input.handoff) || !isText(input.handoff.message))) errors.push('handoff 의 모양이 맞지 않습니다(message).');
  return errors;
}

const HASH = /^[0-9a-f]{64}$/;

/**
 * 목록 노드 설정의 모양과 크기 — 자세한 규칙(틀 · CSS 의 거부 규칙 등)은 설계 서비스가 저장할 때 보고, 엔진도 그릴 때 다시 거른다.
 * 여기서는 설계 서비스보다 엄하지 않게 크기와 모양만 본다(설계 서비스가 받은 릴리스를 여기서 영영 거절하는 일이 없게)
 */
function nodeCfgErrors(flow: string, n: unknown): string[] {
  // 값 설정 줄 · 들어갈 때 비우기(4-CTX) — 모양만. 줄 하나하나는 엔진이 읽으며 모르는 줄을 건너뛴다
  const shape: string[] = [];
  if (isObject(n) && n.type === 'set' && isObject(n.cfg) && n.cfg.lines !== undefined && !Array.isArray(n.cfg.lines)) shape.push(`흐름 「${flow}」의 값 설정 「${String(n.title ?? n.id)}」: lines 는 배열이어야 합니다.`);
  if (isObject(n) && n.clear !== undefined && !isObject(n.clear)) shape.push(`흐름 「${flow}」의 노드 「${String(n.title ?? n.id)}」: clear 는 객체여야 합니다.`);
  return [...shape, ...cfgShapeErrors(flow, n)];
}

function cfgShapeErrors(flow: string, n: unknown): string[] {
  if (!isObject(n) || (n.type !== 'list' && n.type !== 'web' && n.type !== 'chart') || !isObject(n.cfg)) return [];
  const c = n.cfg, name = `흐름 「${flow}」의 ${n.type === 'web' ? '웹 콘텐츠' : n.type === 'chart' ? '차트' : '목록'} 「${String(n.title ?? n.id)}」`;
  const errors: string[] = [];
  if (n.type === 'chart') {
    for (const key of ['source', 'x', 'unit', 'title', 'desc', 'emptyText', 'failText'] as const) if (c[key] !== undefined && !isText(c[key])) errors.push(`${name}: ${key} 는 글자여야 합니다.`);
    if (c.series !== undefined && !Array.isArray(c.series)) errors.push(`${name}: series 는 배열이어야 합니다.`);
    if (Buffer.byteLength(JSON.stringify(c)) > 64 * 1024) errors.push(`${name}: 설정이 64KB 를 넘습니다.`);
    return errors;
  }
  if (n.type === 'web') {
    for (const key of ['url', 'html', 'selector', 'title', 'desc', 'failText'] as const) if (c[key] !== undefined && !isText(c[key])) errors.push(`${name}: ${key} 는 글자여야 합니다.`);
    if (Buffer.byteLength(JSON.stringify(c)) > 64 * 1024) errors.push(`${name}: 설정이 64KB 를 넘습니다.`);
    return errors;
  }
  if (c.html !== undefined && !isText(c.html)) errors.push(`${name}: html 은 글자여야 합니다.`);
  if (c.css !== undefined && !isText(c.css)) errors.push(`${name}: css 는 글자여야 합니다.`);
  for (const key of ['fields', 'rows', 'maps', 'map'] as const) if (c[key] !== undefined && !Array.isArray(c[key])) errors.push(`${name}: ${key} 는 배열이어야 합니다.`);
  if (Buffer.byteLength(JSON.stringify(c)) > 64 * 1024) errors.push(`${name}: 설정이 64KB 를 넘습니다.`);
  return errors;
}

/** 등록 API 도구의 모양 — 설계 서비스가 저장할 때 자세히 검사하므로 여기서는 실행에 필요한 것만 본다 */
function toolErrors(t: unknown): string[] {
  if (!Array.isArray(t)) return ['tools 는 배열이어야 합니다.'];
  const errors: string[] = [];
  t.forEach((x, i) => {
    if (!isObject(x) || !isText(x.id) || !isText(x.name) || !isText(x.url) || !['GET', 'POST'].includes(String(x.method)) || !Array.isArray(x.inputs) || !Array.isArray(x.outputs)) {
      errors.push(`tools[${i}] 의 모양이 맞지 않습니다(id · name · method · url · inputs · outputs).`);
    } else if (x.headers !== undefined && (!Array.isArray(x.headers) || !x.headers.every((h) => isObject(h) && isText(h.name) && isText(h.secret)))) {
      errors.push(`tools[${i}].headers 의 모양이 맞지 않습니다(name · secret).`);
    }
  });
  return errors;
}

function knowledgeErrors(k: unknown): string[] {
  if (!isObject(k) || !Array.isArray(k.docs) || !Array.isArray(k.chunks)) return ['knowledge 에는 docs · chunks 배열이 있어야 합니다.'];
  const errors: string[] = [];
  const docIds = new Set<string>();
  k.docs.forEach((d, i) => {
    if (!isObject(d) || !isText(d.id) || !isText(d.title) || !Number.isInteger(d.ver)) { errors.push(`knowledge.docs[${i}] 의 모양이 맞지 않습니다(id · title · ver).`); return; }
    if (docIds.has(d.id)) errors.push(`지식 문서 id 가 겹칩니다: ${d.id}`);
    docIds.add(d.id);
  });
  const chunkIds = new Set<string>();
  k.chunks.forEach((c, i) => {
    if (!isObject(c) || !isText(c.id) || !isText(c.doc) || !isText(c.heading) || !isText(c.text) || !isText(c.hash) || !HASH.test(c.hash)) { errors.push(`knowledge.chunks[${i}] 의 모양이 맞지 않습니다(id · doc · heading · text · hash).`); return; }
    if (!docIds.has(c.doc)) errors.push(`조각 ${c.id} 의 문서 「${c.doc}」가 docs 에 없습니다.`);
    if (chunkIds.has(c.id)) errors.push(`조각 id 가 겹칩니다: ${c.id}`);
    chunkIds.add(c.id);
  });
  return errors;
}

/** 스냅샷을 엔진이 쓰는 봇 모양으로 바꾼다. 실행 서비스에서는 운영 그래프가 곧 그래프다. */
export function toBot(s: Snapshot): Bot {
  return {
    id: s.botId, name: s.name, desc: '', channels: s.channels, created: null,
    intents: s.intents.map((it) => ({ name: it.name, desc: '', examples: it.examples.map((text) => ({ text, trained: true })), slots: it.slots, answer: it.answer || '', ...(it.refuse ? { refuse: true } : {}) })),
    entities: s.entities, nlu: s.nlu, contexts: [], history: [], evals: [], evalRun: null, tools: s.tools ?? [], ...(s.handoff?.message.trim() ? { handoff: { message: s.handoff.message.trim() } } : {}),
    flows: s.flows.map((f) => {
      const graph = normalizeGraph(structuredClone(f.graph));
      return { id: f.id, name: f.name, ...(f.customerName ? { customerName: f.customerName } : {}), kind: f.kind, active: f.active ?? true, graph, saved: graph, savedName: f.name, live: { ver: f.ver, graph, at: '' }, updated: '', dirty: false };
    }),
  };
}
