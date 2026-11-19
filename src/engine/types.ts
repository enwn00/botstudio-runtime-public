// 시나리오(그래프) 데이터 모양. botstudio-admin 과 botstudio-chat 에 같은 사본이 있다.

export type NodeType =
  | 'start' | 'message' | 'choice' | 'form' | 'list' | 'condition'
  | 'set' | 'jump' | 'module' | 'end' | 'tool' | 'handoff' | 'doc';

// 노드 설정은 종류마다 칸이 달라 느슨하게 둔다(rules.ts·Inspector.tsx 가 종류별로 읽는다).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Cfg = Record<string, any>;

export interface GNode {
  id: string;
  type: NodeType;
  title: string;
  cfg: Cfg;
  x: number;
  y: number;
  ai?: boolean;
  aiNote?: string;
  missing?: string;
}

export interface GEdge { id: string; from: string; port: string; to: string }
export interface Graph { nodes: GNode[]; edges: GEdge[] }

/** 일반 = 인텐트로 시작하는 시나리오, 모듈 = 다른 시나리오가 불러 쓰는 흐름, 나머지 = 봇이 정해진 때 부르는 기본 흐름 */
export type FlowKind = '일반' | '모듈' | '시작' | '폴백' | '상담사' | '이벤트';

export interface LiveVersion { ver: number; graph: Graph; at: string }

export interface Flow {
  id: string;
  name: string;
  kind: FlowKind;
  active: boolean;
  graph: Graph;
  /** 마지막으로 서버에 저장한 그래프 — 저장 안 됨 판정·버리고 나가기 기준 */
  saved: Graph;
  /** 마지막으로 저장한 이름 — 이름만 바꿔도 「저장 안 됨」으로 본다 */
  savedName: string;
  live: LiveVersion | null;
  updated: string;
  dirty: boolean;
}

/** 예시 문장 — 새로 넣으면 학습 전(trained: false)이고, [학습]을 거쳐야 추론에 쓰인다 */
export interface Example { text: string; trained: boolean }
/** 슬롯 — 발화에서 뽑은 엔터티 값을 이 이름의 변수에 넣는다 */
export interface Slot { name: string; entity: string }
/** answer 는 간편 답변: 연결된 시나리오가 없을 때 이 말로 바로 답한다 */
export interface Intent { name: string; desc: string; examples: Example[]; slots: Slot[]; answer: string }
/** 엔터티 — 목록(대표값 + 동의어)이거나 정규식 */
export interface Entity { id: string; name: string; desc: string; type: 'list' | 'regex'; values: { value: string; synonyms: string[] }[]; pattern: string }
/** 확신 기준(ok) · 되묻기 기준(ask) · 마지막 학습 시각 */
export interface Nlu { ok: number; ask: number; trainedAt?: string }
export interface ContextDef { name: string; desc: string; group: string }
export interface PublishHistory { flow: string; ver: number; at: string; memo: string }
export interface EvalResult { q: string; expect: string; ok: boolean; got: string }

export interface Bot {
  id: string;
  name: string;
  desc: string;
  channels: string[];
  created: string | null;
  intents: Intent[];
  entities: Entity[];
  nlu: Nlu;
  contexts: ContextDef[];
  flows: Flow[];
  history: PublishHistory[];
  evals: [string, string][];
  evalRun: EvalResult[] | null;
}

export interface VarInfo {
  key: string;
  label: string;
  type: 'text' | 'number' | 'choice' | 'list';
  options?: string[];
  sys?: boolean;
  from: string[];
}

export interface Problem { level: 'err' | 'warn' | 'info'; node?: string; port?: string; text: string; ctx?: string }

export interface Point { x: number; y: number }
