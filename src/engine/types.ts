// 시나리오(그래프) 데이터 모양. botstudio-admin 과 botstudio-chat 에 같은 사본이 있다.

export type NodeType =
  | 'start' | 'message' | 'choice' | 'form' | 'list' | 'condition'
  | 'set' | 'jump' | 'module' | 'end' | 'tool' | 'handoff' | 'doc' | 'web' | 'chart';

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
  /** 들어갈 때 비우기(4-CTX) — 선이나 다른 흐름으로 이 노드에 들어올 때 실행 전에 비운다. 시작 노드에는 두지 않는다 */
  clear?: { keys: string[] } | { scope: 'flow' | 'all'; keep?: string[] };
}

export interface GEdge { id: string; from: string; port: string; to: string }
export interface Graph { nodes: GNode[]; edges: GEdge[] }

/** 일반 = 인텐트로 시작하는 시나리오, 모듈 = 다른 시나리오가 불러 쓰는 흐름, 나머지 = 봇이 정해진 때 부르는 기본 흐름 */
export type FlowKind = '일반' | '모듈' | '시작' | '폴백' | '상담사' | '이벤트';

/** customerName — 공개본의 고객용 이름. 서버가 줄 때만(undefined 면 모름) */
export interface LiveVersion { ver: number; graph: Graph; at: string; customerName?: string | null }

export interface Flow {
  id: string;
  name: string;
  /** 고객용 이름 — 흐름 전환 확인 질문에 고객에게 보이는 이름(없거나 비면 name) */
  customerName?: string | null;
  kind: FlowKind;
  active: boolean;
  /** 보관함 — 목록 · 손볼 곳에서 빼고 늘 꺼 둔다. 지우지 않으므로 [복원]으로 되돌린다(없으면 보관 안 함) */
  archived?: boolean;
  graph: Graph;
  /** 마지막으로 서버에 저장한 그래프 — 저장 안 됨 판정·버리고 나가기 기준 */
  saved: Graph;
  /** 마지막으로 저장한 이름 — 이름만 바꿔도 「저장 안 됨」으로 본다 */
  savedName: string;
  /** 마지막으로 저장한 고객용 이름(앞뒤 빈칸 지운 글, 없으면 '') — 이것만 바꿔도 「저장 안 됨」 */
  savedCustomerName?: string;
  live: LiveVersion | null;
  updated: string;
  /** 서버가 준 판 — 저장할 때 baseRev 로 돌려보낸다(다른 곳에서 먼저 저장했으면 409) */
  rev?: string;
  dirty: boolean;
}

/** 예시 문장 — 새로 넣으면 학습 전(trained: false)이고, [학습]을 거쳐야 추론에 쓰인다 */
export interface Example { text: string; trained: boolean }
/** 슬롯 — 발화에서 뽑은 엔터티 값을 이 이름의 변수에 넣는다 */
export interface Slot { name: string; entity: string }
/** answer 는 간편 답변: 연결된 시나리오가 없을 때 이 말로 바로 답한다 */
/** refuse — 거절 · 범위 밖 인텐트. 흐름 없이 간편 답변만 있으면 확신이 낮아도 되묻지 않고 그 답(거절 답)을 바로 준다 */
export interface Intent { name: string; desc: string; examples: Example[]; slots: Slot[]; answer: string; refuse?: boolean }
/** 엔터티 — 목록(대표값 + 동의어)이거나 정규식. echoHide 면 고객이 친 말풍선 · 대화 기록에서 이 엔터티 값을 가린다(값은 그대로 쓴다) */
export interface Entity { id: string; name: string; desc: string; type: 'list' | 'regex'; values: { value: string; synonyms: string[] }[]; pattern: string; echoHide?: boolean }
/** 확신 기준(ok) · 되묻기 기준(ask) · 마지막 학습 시각 */
export interface Nlu { ok: number; ask: number; trainedAt?: string }
export interface ContextDef { name: string; desc: string; group: string }
export interface PublishHistory { flow: string; ver: number; at: string; memo: string }
export interface EvalResult { q: string; expect: string; ok: boolean; got: string }

/**
 * 관리자가 봇마다 등록하는 API 도구. 실행 서비스가 이 정의대로 부르고, 응답에서 경로(점으로 잇기, 예: data.items)로 값을 꺼내 변수에 넣는다.
 * 결과: 2xx → 「성공」(첫 목록 출력이 비었으면 「대상 없음」) · 404 → 「대상 없음」 · 그 밖 · 시간 초과 · 허용 안 된 주소 → 「시스템 오류」
 */
export interface ApiTool {
  id: string;
  name: string;
  desc: string;
  method: 'GET' | 'POST';
  /** {입력 이름} 자리에 값이 들어간다(주소에 맞게 인코딩) */
  url: string;
  /** POST 본문(JSON). {입력 이름} 자리에 값이 들어간다(JSON 문자열 안에 맞게 이스케이프) */
  body?: string;
  inputs: { label: string; req: boolean }[];
  outputs: ApiToolOutput[];
  /**
   * 고객이 적은 값을 그대로 보낸다 — 끄면(기본) 입력 폼의 제출 시 검증 · API 선택지 · 주소 찾기가 개인정보를 가려 보낸다
   * (항목의 마스킹 · 휴대폰 번호 · 사업자등록번호 · 이메일). 본인 확인처럼 원본이 있어야 하는 API 만 켠다
   */
  raw?: boolean;
  /**
   * 요청 헤더(API 키 같은 비밀). 실행 서비스에는 설계 서비스가 잠근 값(secret)만 오고 부를 때만 푼다(runtime tool-secret.ts).
   * 관리자 화면에는 이름과 값이 있는지(set)만 온다. 새 값은 value 로 보내고, 비워 보내면 저장된 값을 이어 쓴다
   */
  headers?: { name: string; secret?: string; set?: boolean; value?: string }[];
}
export interface ApiToolOutput {
  /** 값을 넣을 변수 이름 */
  key: string;
  label: string;
  type: 'text' | 'number' | 'list';
  /** 응답에서 값을 꺼낼 경로(점으로 잇기). 비우면 응답 전체 */
  path: string;
  /** 목록일 때: 항목마다 고르면 저장할 값의 경로(기본 id) */
  idPath?: string;
  /** 목록일 때: 목록 노드가 보여 줄 칸(key 는 항목 안의 경로이자 칸 이름) */
  columns?: { key: string; label: string }[];
}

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
  /** 관리자가 등록한 API 도구(봇 설정). 정해 둔 예시 도구(PARTS)와 함께 쓴다 */
  tools?: ApiTool[];
  /** 상담사 연결 문구(봇 설정) — 상담사 연결 노드의 안내 문구가 비면 쓴다 */
  handoff?: { message: string };
}

export interface VarInfo {
  key: string;
  label: string;
  type: 'text' | 'number' | 'choice' | 'list' | 'multi';
  options?: string[];
  sys?: boolean;
  from: string[];
  /** 바깥 변수: 들어오는 흐름이 모듈 호출 · 「다른 흐름으로」 노드보다 앞에서 만든 변수(runtime 은 대화 하나에 변수 한 벌이라 그대로 읽는다). missing 은 이 변수를 만들지 않고 들어오는 흐름, jump 는 넘어오는 자리로 들어온 것 */
  outer?: { flows: string[]; missing: string[]; jump?: boolean };
}

export interface Problem { level: 'err' | 'warn' | 'info'; node?: string; port?: string; text: string; ctx?: string }

export interface Point { x: number; y: number }
