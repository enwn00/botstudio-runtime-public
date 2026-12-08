// 대화 실행 엔진. botstudio-runtime(대화 실행 서비스)과 botstudio-admin(테스트 탭)에 같은 사본이 있다 — 고칠 때는 두 곳을 같이 고친다.
// 시나리오 중간에 온 질문은 문서로 답하고 하던 단계로 돌아온다.
import { ENDABLE, apiToolOf, listColumnsOf, partById, pathGet, requestTool, type ListItem, type ToolHttp } from './catalog.ts';
import { foldOf, listRows, listSpec, pickValues, safeLink, type ListLayout, type ListPick, type ListSpec } from './list.ts';
import { renderList, scopeCss } from '../render/list.ts';
import { richBytes, type Rich } from '../render/rich.ts';
import { DEFAULT_FAIL_TEXT, webSpec, webUrlError } from './web.ts';
import { CHART_EMPTY_TEXT, CHART_FAIL_TEXT, chartSpec, drawChart, type ChartShown } from './chart.ts';
import { richTextOf, youtubeIdOf, type RenderedPage } from '../render/web.ts';
import { RenderError, runRenderPage } from '../render/web-run.ts';
import { fetchPage } from '../fetch/page.ts';
import { timed } from '../timing.ts';
import { FetchError } from '../fetch/safe-fetch.ts';
import { edgeFrom, startCodeOf, startIntent, startOf } from './graph.ts';
import { eulreul, eunneun, euro, iga, josaAfter, VAR_REF, wagwa } from './josa.ts';
import { SYSTEM_ENTITIES, entityName, extractEntities, isMasked, maskValue, tokens, type Found } from './nlu.ts';
import { fixTypos, typoNote } from './typo.ts';
import { branchTrue, classify, clearOf, CLEAR_SCOPE_NAMES, refuseOnlyWords, setLines, varsProduced, withDerived, type Branch, type ClearSpec, type Classified } from './rules.ts';
import { flat, isQuestion, matchOption, optionTexts, ordinal, ordinalIndex, exitAnswer, leaveAnswer, rowsByWords, saidWords, shortAnswer, submitAnswer, tidy, type ChoiceOption } from './pick.ts';
import { visibleOf, type Visible } from './cond.ts';
import { CHOICE_TYPES, DATE_EMPTY_TEXT, EMPTY_TEXT, FORM_LIMITS, MULTI_SEP, NO as FORM_NO, PICK_TYPES, SAY_FILL_TYPES, multiKeysOf, multiPicked, multiRange, STEP_ADJUST_TYPES, YES as FORM_YES, choicesFor, derivedKeys, formSpec, inputKeys, keepVars, remoteInputs, stepOfKeys, type AddressSearch, type ChoiceSource, type FormCheck, type FormField, type FormList, type FormSpec } from './form.ts';
import { digitsOf, maskAs, maskBiz, maskPhone } from './mask.ts';
import { CODE_DELIVERY, CODE_MAX_SENDS, IDV_TTL_MS, openPrivate, sealPrivate, codeKey, codeMatches, curBot, curKnowledge, flowById, idvKey, idvMatches, idvUrlToken, newCode, newIdvTx, optionsKey, phoneKey, sampleHttp, stepKey, toolHttp, type DocReply } from './context.ts';
import { INTL_PHONE, maskForModel } from '../knowledge/text.ts';
import { clockText, dayText, isoDay, kstDay, readDate, readPeriod, readTime } from './when.ts';
import type { Bot, Entity, Flow, GNode, Graph, Intent, NodeType } from './types.ts';

/** 검증 상태 — 업무 실패 횟수(tries) · 부른 횟수(calls) · 지금 보일 실패 문구(error: 업무 실패 check · 시스템 오류 system) */
export interface CheckState { tries: number; calls: number; error?: { kind: 'check' | 'system'; text: string } }
export interface Msg {
  who: 'me' | 'bot' | 'sys' | 'form' | 'list' | 'web' | 'chart';
  text?: string;
  via?: string;
  /** 대표 근거(관리자 화면에는 근거 점수까지 — 임베딩이 있으면 유사도, 낱말로만 찾았으면 낱말 겹침) */
  src?: string;
  /** 답이 인용한 근거 전부 */
  srcs?: string[];
  tone?: 'warn' | 'err';
  replies?: string[];
  /** 제안만(4-9) 버튼 노드의 말 — 새로 고친 화면이 지난 말을 그릴 때 알려 준다 */
  suggest?: true;
  /** 답하지 못한 말(근거 없음 · 폴백 시나리오 · 되묻기 실패) — 화면이 봇 얼굴을 「못 찾음」 표정으로 그린다 */
  miss?: true;
  /** 링크 버튼(메시지 노드의 cfg.links — 라벨과 주소에 {변수}를 넣을 수 있다) */
  links?: { label: string; url: string }[];
  flow?: string;
  node?: string;
  values?: Record<string, string>;
  /** 입력 폼 — 대화에서 받은 값으로 미리 채운 칸과 그 값. 고객이 바꾸지 않은 동안은 말로 다시 채울 수 있다(고객이 친 값은 덮어쓰지 않음) */
  pre?: Record<string, string>;
  errors?: Record<string, string>;
  /** 휴대폰 인증 상태. to 는 인증번호를 보낸 번호의 대조 값(phoneKey)이고, code 는 화면이 치는 중인 값을 잠깐 두는 자리다 — 엔진은 code 를 읽지 않고 확인할 때 지운다 */
  /**
   * 휴대폰 인증 상태(항목마다). to 는 인증번호를 보낸 번호의 대조 값, code 는 인증번호의 대조 값, until 은 만료 시각(ms), sends 는 받은 횟수.
   * shown 은 화면에 보여 줄 인증번호 원문 — 문자를 보내지 않는 시험 방식(CODE_DELIVERY 'screen')에서만, 인증을 마치기 전까지만 둔다.
   */
  verify?: Record<string, { sent?: boolean; ok?: boolean; tries?: number; code?: string; to?: string; until?: number; sends?: number; shown?: string; at?: number }>;
  /** 입력 폼의 제출 시 검증 — 업무 실패 횟수(tries) · 부른 횟수(calls) · 지금 보일 실패 문구(error: 업무 실패 check · 시스템 오류 system) */
  check?: CheckState;
  /** 단계형 시트: 서버가 아는 지금 단계(0부터) · 단계마다 통과한 지문(HMAC) · 단계 검증 상태 · 단계 검증이 받은 값(저장 때 변수로) · 단계 검증이 고쳐 넣은 항목 */
  step?: number;
  passed?: string[];
  stepCheck?: Record<number, CheckState>;
  stepVars?: Record<number, Record<string, unknown>>;
  adjusted?: string[];
  /** 입력 폼: API 로 불러온 선택지의 보관(항목마다)과 이 폼에서 부른 횟수(calls). 폼이 닫히면 지운다 */
  remote?: { calls: number; by: Record<string, RemoteEntry>; addr?: Record<string, AddressEntry> };
  /** 입력 폼: 닫힌 까닭 — 옛 대화에는 없다 */
  closed?: FormClosedBy;
  /** 입력 폼: 목록 항목마다 그린 줄과 고른 줄(4-6). 줄마다 저장값 · 표시값 · 함께 저장할 값만 둔다. 폼이 닫히면 지운다 */
  lists?: Record<string, FormListState>;
  /** 입력 폼: 흉내 본인인증 항목마다 거래 상태(4-6). 결과는 가린 값만. 폼이 닫히면 지운다 */
  idv?: Record<string, IdvState>;
  /** 목록: 누를 때 쓸 행(그린 항목만). 옛 대화에는 받은 항목 그대로만 있다(cards 없음 — 볼 때 옛 모양으로 그린다) */
  items?: ListItem[] | Record<string, string>[];
  chosen?: number | null;
  done?: boolean;
  abandoned?: boolean;
  /** 입력 폼: 닫힌 뒤 이 흐름이 처음부터 다시 돌았다 — 같은 폼을 새로 열 때 이 폼이 낸 값을 칸에 채우지 않는다(도구 오류 뒤 바로 돌아오는 것은 아님) */
  rerun?: boolean;
  /** 목록: 그린 결과 — 나중에 그래프를 고쳐도 대화 기록이 그때 모습 그대로 보이게 그린 것을 저장한다 */
  list?: { title: string; layout: ListLayout; cols: number; fold: number; pick: ListPick; css: string; scope: string; cards: Rich[][]; names: string[]; links: string[]; compacted?: boolean };
  /** 웹 콘텐츠: 노드가 실행될 때 한 번 가져와 정리한 결과(캐시 없음). 이미지 주소는 원래 주소 — 볼 때 서명한다 */
  web?: WebShown;
  /** 차트: 노드가 실행될 때 그린 데이터(가로축 이름 · 계열 값 · 요약) — 그래프를 고쳐도 대화 기록이 그때 모습 그대로 */
  chart?: ChartShown;
}

/**
 * 폼 안 목록 항목 하나 — 그린 카드(drawn)와 줄마다 저장값 · 표시값 · 함께 저장할 값(rows, 그린 줄만). 줄 원본은 두지 않는다.
 * api 는 for(이 결과를 만든 이 폼 항목 값) · sig(쓴 입력의 대조 값) · at(불러온 시각) · final(한도에 걸려 다시 시도할 수 없음)
 */
export interface FormListState {
  state: 'wait' | 'ok' | 'empty' | 'error';
  rows: RemoteRow[];
  chosen: number | null;
  drawn: { layout: ListLayout; cols: number; fold: number; scope: string; css: string; cards: Rich[][]; names: string[] };
  text?: string;
  for?: Record<string, string>;
  sig?: string;
  at?: number;
  final?: boolean;
}
/** 흉내 본인인증 한 항목 — tx 거래 id, token 창 주소 값의 대조 값, at 시작 시각, starts 이 폼에서 시작한 횟수. result 는 가린 값만 */
export interface IdvState {
  state: 'ready' | 'open' | 'cancel' | 'fail' | 'done' | 'expired';
  tx?: string; token?: string; at?: number;
  result?: { name: string; phone: string; birth: string };
  starts: number;
}

/** 입력 폼이 닫힌 까닭 — 완료 · 나가기 · 검증 실패 · 인증 실패 · 다른 문의로 넘어감 */
export type FormClosedBy = 'done' | 'exit' | 'check_fail' | 'verify_fail' | 'abandoned';
/** 불러온 보기 한 줄 — keep 은 「함께 저장할 값」(이름 → 값)만. 줄 전체는 두지 않는다(대화 상태 크기) */
export interface RemoteRow { value: string; label: string; keep?: Record<string, string> }
/** 불러온 목록 하나 — sig 는 쓴 입력값의 대조 값, at 은 불러온 시각 */
export interface RemoteCached { sig: string; at: number; rows: RemoteRow[] }
/**
 * API 선택지 한 항목의 보관. cache 는 최근 입력 5개까지의 불러온 목록(오래된 것부터 버림, 성공 결과만 — 오류 · 시간 초과는 넣지 않는다).
 * state · text · rows · for 는 화면에 보일 지금 상태 · 지금 입력의 목록과, 그 상태를 만든 이 폼 항목 값이다. final 은 한도에 걸려 다시 시도할 수 없는 오류
 */
export interface RemoteEntry { cache: RemoteCached[]; rows: RemoteRow[]; state: 'wait' | 'ok' | 'empty' | 'error'; text?: string; for: Record<string, string>; final?: boolean }
/** 주소 찾기 결과 한 줄 */
export interface AddressRow { road: string; zip: string; sub: string }
/** 주소 찾기 한 항목의 지금 상태 — 검색어는 두지 않는다(대화 상태 · 실행 기록에 남기지 않는다). final 은 한도에 걸려 다시 찾을 수 없는 오류 */
export interface AddressEntry { state: 'wait' | 'ok' | 'empty' | 'error'; rows: AddressRow[]; text?: string; final?: boolean }
/** 항목마다 보관하는 최근 입력 수 */
export const REMOTE_CACHE_SIZE = 5;

/** 웹 콘텐츠 메시지에 담는 것. ok 가 거짓이면 「불러오지 못했어요」 카드(failText · 원문 링크) */
export interface WebShown {
  ok: boolean; title: string; desc: string; site: string; url: string; body: Rich[]; truncated: boolean;
  fold: boolean; display: 'card' | 'sheet'; open: 'button' | 'auto'; cover: string; lead: string; failText: string; compacted?: boolean;
  /** 노드 CSS 를 범위로 묶은 것과 그 범위(카드 · 시트의 data-web 값). 노드에 CSS 가 없으면 둘 다 없다(옛 대화 기록도) */
  css?: string; scope?: string;
}

export interface Session {
  /** 이어 보기 토큰의 HMAC(새로 고쳐도 대화 이어짐) — 원문은 대화를 시작할 때 화면에만 준다 */
  resume?: string;
  /**
   * 고객이 말한 기본 가림 엔터티(휴대폰 · 사업자등록번호 · 메일)의 [가린 모양, 원문 암호문](F-4h, 암호문이 빈 값이면 같은 모양에 다른 원문이 겹쳐 풀지 않음) — 다음 턴에 「원본 보내기」를 켠
   * 도구 입력을 만들 때만 푼다. 대화당 VAULT_MAX 개, 오래된 것부터 버린다. 대화가 끝나면 지운다. 화면 · 실행 기록 · 로그에는 싣지 않는다
   */
  vault?: [string, string][];
  /** 브라우저 토큰으로 이어 받은 탭에 새로 준 탭 토큰의 HMAC(오래된 것부터 버림, CH-1) — 처음 탭의 resume 은 그대로 둔다 */
  resumeTabs?: string[];
  /** 브라우저 이어 보기 토큰의 HMAC(CH-1) — 봇이 「이 브라우저에서 이어 보기」일 때만. 지우면 그 브라우저 토큰은 못 쓴다 */
  resumeB?: string;
  /** 마지막 고객 입력 시각(ms) — 브라우저 이어 보기의 N시간을 이것으로 센다(이어 받기 · 다시 인증은 세지 않음). resumeB 가 있는 대화에만 */
  inputAt?: number;
  /** 인증한 대화(ENG-74) — 마지막 인증의 종류 · 항목 · 시각, 번호의 대조 값(to)과 가린 번호(hint)만. 브라우저 토큰으로 열면 다시 인증한다 */
  verified?: { at: number; kind: 'phone' | 'idv'; key: string; to?: string; hint?: string };
  /** 다시 인증 중(API-11) — 틀린 횟수 · 받은 횟수, 인증번호의 대조 값 · 만료 · 화면용 원문(시험 방식), 흉내 본인인증 거래 */
  reauth?: { tries: number; sends?: number; code?: string; until?: number; at?: number; shown?: string; idv?: IdvState };
  id: 'test' | 'phone';
  msgs: Msg[];
  vars: Record<string, unknown>;
  /** 문서 노드가 근거 없이 나갔다 — 다음 봇 말에 miss 를 붙인다(턴이 바뀌면 지운다) */
  missNext?: true;
  /**
   * 고객의 답을 기다리는 곳. confirm 은 「○○을 도와드릴까요?」 하고 되물은 상태다.
   * confirm 에 from 이 있으면 시나리오 도중 다른 시나리오의 말을 해서 「하던 것을 그만두고 넘어갈까요?」 하고 물은 것이고, from 은 그 하던 단계다.
   */
  /** confirm 의 pick 은 보기 되묻기(유사도 · 여러 보기)의 후보 보기 이름 — 그때 from 은 버튼 선택 대기, intent 는 비어 있다 */
  /** confirm 의 restart 는 같은 시나리오를 새 조건으로 처음부터 다시 볼지 물은 것 — 넘어가면 그 인텐트의 슬롯을 비우고 새 값으로 채운다 */
  wait: StepWait | { type: 'confirm'; intent: string; text: string; m: number; from?: StepWait; go?: string; pick?: string[]; restart?: boolean; held?: Found[] } | null;
  at: { flow: string; node: string } | null;
  /** 모듈을 부른 자리들 — 모듈이 끝나면 맨 위 자리로 돌아간다 */
  stack: { flow: string; node: string }[];
  trace: { kind: string; text: string }[];
  ended: boolean;
  /** 마지막으로 끝난 흐름의 종류. 「못 알아들었을 때」 흐름이 끝난 것은 한 번 답하고 만 것이라, 고객 화면은 「대화를 마쳤어요」를 띄우지 않는다 */
  endedIn?: string;
  /**
   * 이번에 달리는 동안 상담사에게 넘겼다(「상담사 연결」 노드가 「연결됨」으로 나감). 시나리오 안에서 넘긴 것도 넘긴 것으로 센다 —
   * 흐름의 종류(endedIn)만 보면 「환불 요청」 끝의 상담사 연결이 「시나리오 완료」가 된다. 이 값이 없는 것은 예전에 시작한 대화다.
   */
  handedOff?: boolean;
  version: 'draft' | 'live';
  toolResults: Record<string, string>;
  /** 이 대화에서 언어 모델을 부른 횟수 — 대화당 비용 상한(knowledge/budget.ts)에 쓴다. 예전에 시작한 대화에는 없다 */
  usage?: { llm: number };
  /**
   * 바깥 가져오기를 하지 않는 대화 — 읽기 전용 데모의 미리보기(로그인하지 않은 방문자가 저장하지 않은 설정을 보낸다).
   * 웹 콘텐츠 노드는 안내 카드만 내고, 이미지 주소는 서명하지 않는다(서버가 방문자가 고른 주소를 가져오지 않게)
   */
  offline?: boolean;
  /**
   * 「시작」 흐름(인사 메뉴)으로 넘어오기 전에 고객이 하던 시나리오. 다른 시나리오에서 「시나리오 이동」으로 인사 메뉴에 왔으면
   * 거기서 기다리는 것도 시나리오 중간으로 본다(4-8 y3 · y4 — 시작 흐름이라고 새 문의로 보면 같은 인텐트로 되묻는다)
   */
  from?: string;
  /**
   * 시나리오(또는 「못 알아들었을 때」 흐름)를 시작하게 한 고객의 말. 그 흐름의 첫 목록에서 말에 든 항목을 미리 고르고,
   * 「못 알아들었을 때」 흐름에서 시나리오로 넘어갈 때 슬롯을 채우는 데 쓴다
   */
  opener?: { text: string; flow: string; narrowed?: string[]; held?: Found[] };
  /** 통계용 흐름 사건(4-ST) — 흐름 · 노드 id 와 일의 종류만 담는다(고객 말 · 값은 없음). 대화당 MAX_FLOW_EVENTS 줄까지, 넘으면 버린다 */
  events?: FlowEvent[];
}

/**
 * 흐름 단위 일 — in: 시나리오 시작 · done: 끝남 · handoff: 상담사 연결 · stop: 기다리던 단계를 그만둠(leave: 그만두는 말 · [나가기], switch: 다른 흐름으로 바뀜).
 * flow 는 바깥 시나리오(모듈 안이면 부른 시나리오), module 은 그 노드가 든 모듈
 */
export type FlowEvent = { flow: string; kind: 'in' | 'done' | 'handoff' | 'stop'; node?: string; module?: string; why?: 'leave' | 'switch' };
export const MAX_FLOW_EVENTS = 50;
/** 통계의 시나리오별 표에서 빼는 흐름 — 모듈(부른 시나리오에 센다)과 「못 알아들었을 때」 흐름(갈 곳이 없어 들른 곳) */
const UNCOUNTED_FLOWS = new Set(['모듈', '폴백']);

/** 흐름 사건 하나를 남긴다. at.flow 는 지금 달리는 흐름(모듈일 수 있다) — 바깥 시나리오는 모듈을 처음 부른 자리다 */
function noteEvent(s: Session, kind: FlowEvent['kind'], at: { flow: string; node?: string }, why?: FlowEvent['why']) {
  const outer = s.stack[0]?.flow ?? at.flow;
  const f = flowById(outer);
  if (!f || UNCOUNTED_FLOWS.has(f.kind)) return;
  const events = (s.events ??= []);
  if (events.length >= MAX_FLOW_EVENTS) return;
  events.push({ flow: outer, kind, ...(at.node ? { node: at.node } : {}), ...(at.flow !== outer ? { module: at.flow } : {}), ...(why ? { why } : {}) });
}

export function newSession(id: Session['id'], version: Session['version'], toolResults: Record<string, string>): Session {
  return { id, msgs: [], vars: {}, wait: null, at: null, stack: [], trace: [], ended: false, version, toolResults };
}

const gOf = (s: Session, f: Flow): Graph => (s.version === 'live' && f.live ? f.live.graph : f.graph);
/** 이 대화가 쓰는 시나리오들의 여러 개 고르기 항목 저장 이름 — 조건 분기 · 보이는 조건의 「포함」을 값 단위로 본다 */
export const multiKeys = (s: Session): string[] => multiKeysOf(curBot().flows.flatMap((f) => gOf(s, f).nodes.filter((n) => n.type === 'form').map((n) => n.cfg)));
const say = (s: Session, who: Msg['who'], text: string, extra?: Partial<Msg>) => {
  // 문서 노드가 「근거 없음」으로 나간 뒤 처음 하는 봇 말은 답하지 못한 말이다
  const miss = who === 'bot' && s.missNext ? { miss: true as const } : {};
  if (who === 'bot') delete s.missNext;
  s.msgs.push({ who, text, ...extra, ...miss });
};
/** 실행 기록 한 줄 — 「말풍선에서 가림」 엔터티 값은 ●●●● 로(관리자 디버그 · 미리보기 응답 · 저장된 대화에 원문이 남지 않게). 슬롯 · 변수 값은 그대로다 */
const tr = (s: Session, kind: string, text: string) => { s.trace.push({ kind, text: echoMasked(text, botEntities()) }); };
/** 엔진 밖(봇 없이)에서 남기는 줄은 가릴 엔터티가 없다 */
const botEntities = (): Entity[] => { try { return curBot().entities; } catch { return []; } };

// 이번 턴에 돌린 노드 종류 — 턴 지표(turn-log.ts)가 「어느 노드에서 시간을 썼나」를 나누는 데 쓴다.
// 대화 상태(저장되는 JSON)에는 넣지 않으려고 세션 객체를 열쇠로 따로 든다. 턴이 끝나면 takeRanNodes 로 꺼내며 비운다
const ranNodes = new WeakMap<Session, Set<NodeType>>();
export function takeRanNodes(s: Session): NodeType[] {
  const got = ranNodes.get(s);
  ranNodes.delete(s);
  return got ? [...got] : [];
}

/**
 * 이번 턴에 지나간 노드와 나간 출구 — 봇 테스트의 분석 로그(지나간 노드 · 고른 분기)와 흐름 지도의 불 켜기에 쓴다.
 * port 는 나간 출구 이름이고, 흐름이 바뀐 곳은 「부름」 · 「넘어감」, 멈춘 곳은 「기다림」 · 「끝」이다. 모듈에서 돌아오면 부른 노드를 그 결과 출구로 한 번 더 적는다.
 * ranNodes 와 같이 대화 상태에는 넣지 않고 세션 객체를 열쇠로 따로 든다. takeWalked 로 꺼내며 비운다
 */
export interface Walk { flow: string; node: string; type: NodeType; title: string; port?: string }
const walked = new WeakMap<Session, Walk[]>();
const walk = (s: Session, flow: Flow, n: GNode, port?: string) => {
  (walked.get(s) ?? walked.set(s, []).get(s)!).push({ flow: flow.id, node: n.id, type: n.type, title: n.title, ...(port ? { port } : {}) });
};
/** 지금 노드(맨 끝에 적은 것)의 나간 출구를 적는다 — 이미 적었으면 두지 않는다 */
const walkedOut = (s: Session, port: string) => {
  const last = walked.get(s)?.at(-1);
  if (last && last.port === undefined) last.port = port;
};
export function takeWalked(s: Session): Walk[] {
  const got = walked.get(s);
  walked.delete(s);
  return got ?? [];
}
/** 글의 {변수}를 채운다. 빈 값은 화면에 「(값 없음)」으로 보이고, 변수에 넣을 때(값 넣기 노드)는 빈 글자로 둔다 — 도구 주소에 「(값 없음)」이 실려 가지 않게 */
const fill = (s: Session, t: unknown, empty = '(값 없음)') => String(t || '').replace(new RegExp(VAR_REF.source, 'g'), (_m, k: string, josa?: string) => {
  const v = s.vars[k];
  const text = v == null || v === '' ? empty : Array.isArray(v) ? v.length + '건' : String(v);
  return text + josaAfter(text, josa);
});

/** 대화를 비운다(변수 · 기다리던 것 · 모듈 자리까지). 인사 흐름 없이 빈 대화로 시작할 때도 쓴다. */
export function resetSession(s: Session) {
  delete s.from;
  Object.assign(s, { msgs: [], vars: { sys_channel: '웹 채팅', sys_today: isoDay(kstDay()) }, wait: null, at: null, stack: [], trace: [], ended: false });
  delete s.vault;
}

/** seed 는 처음 변수 — 봇 테스트의 시작 변수 · 테스트 입력값(sys_caller 등). 인사 흐름이 돌기 전에 넣는다 */
/** 시작 코드가 맞는 켜 둔 시나리오 — 없으면 undefined */
export const startCodeFlow = (s: Session, code: string): Flow | undefined => curBot().flows.find((x) => x.kind === '일반' && x.active && startCodeOf(gOf(s, x)) === code);

export async function sessStart(s: Session, flowId: string | null, seed: Record<string, string> = {}) {
  resetSession(s);
  Object.assign(s.vars, seed);
  const bot = curBot();
  // 시작 코드(챗봇을 연 주소 · 봇 테스트의 입력값)가 켜 둔 시나리오의 시작 코드와 맞으면 그 시나리오로, 없으면 기본 시작 인사로 시작한다
  const code = flowId ? '' : String(s.vars.sys_start_code ?? '').trim();
  const byCode = code ? startCodeFlow(s, code) : undefined;
  if (code) tr(s, '시작 코드', byCode ? `「${code}」 → 「${byCode.name}」` : `「${code}」${wagwa(code)} 맞는 시나리오가 없어 기본 시작 인사로 시작`);
  const f = flowId ? flowById(flowId) : byCode ?? bot.flows.find((x) => x.kind === '시작' && x.active);
  if (!f) { say(s, 'sys', '시작 인사 흐름이 없어요.', { tone: 'warn' }); return; }
  if (s.version === 'live' && !f.live) say(s, 'sys', `「${f.name}」${eunneun(f.name)} 아직 공개 전이라 초안으로 실행해요.`, { tone: 'warn' });
  tr(s, '시작', `「${f.name}」`);
  const st = startOf(gOf(s, f));
  if (!st) { say(s, 'sys', '시작 노드가 없어요.', { tone: 'err' }); return; }
  await run(s, f.id, st.id);
}

/** 시나리오의 한 단계에서 기다리는 것 — 보기 · 입력 폼 · 목록 */
export type StepWait = { type: 'choice' | 'form' | 'list'; flow: string; node: string; m: number };

/** 한 노드를 실행한 결과 — 출구로 나가거나, 기다리거나, 끝나거나, 다른 흐름으로 넘어가거나(jump), 모듈을 부르거나(call), 모듈에서 돌아간다(ret) */
/** quiet: 그 출구가 비어 있어도 「출구가 비어 있다」는 안내를 하지 않는다(그 노드가 이미 고객에게 안내 문구를 했다) */
type StepResult = { port?: string; wait?: boolean; end?: boolean; jump?: string; call?: string; ret?: string; quiet?: boolean };
const MAX_MODULE_DEPTH = 5;

/** 실행 기록에서 흐름이 바뀐 자리를 남기는 종류들 — 「시작」 · 「흐름」은 `「이름」`, 「이동」은 `… → 「이름」`, 「모듈」은 `「이름」 부름 …` */
const lastFlowNoted = (s: Session): string | undefined => {
  for (let i = s.trace.length - 1; i >= 0; i--) {
    const t = s.trace[i];
    if (t.kind === '시작' || t.kind === '흐름') return /^「(.+)」/.exec(t.text)?.[1];
    if (t.kind === '이동') return /→ 「(.+)」$/.exec(t.text)?.[1];
    if (t.kind === '모듈') return (t.text.includes('부름') ? /^「(.+?)」/ : /→ 「(.+?)」[으로]* 돌아감$/).exec(t.text)?.[1];
  }
  return undefined;
};

async function run(s: Session, flowId: string, nodeId: string) {
  s.ended = false; // 새로 달리기 시작하면 「끝남」 표시를 지운다
  delete s.endedIn;
  s.handedOff = false;
  let flow = flowById(flowId)!;
  // 흐름의 처음부터 달리면 새로 시작한 것이다 — 예전에 하던 시나리오는 잊는다
  if (startOf(gOf(s, flow))?.id === nodeId) delete s.from;
  // 어느 흐름을 지나갔는지 남긴다(대화 기록의 「지나간 길」). 같은 흐름을 이어 가는 것이면 다시 적지 않는다.
  // 「못 알아들었을 때」 흐름은 적지 않는다 — 고객이 가려던 길이 아니라 갈 곳이 없어 들른 곳이고, 문서로 답했는지는 「문서」 줄에 남는다
  if (flow.kind !== '폴백' && lastFlowNoted(s) !== flow.name) tr(s, '흐름', `「${flow.name}」`);
  if (!s.stack.length && startOf(gOf(s, flow))?.id === nodeId) noteEvent(s, 'in', { flow: flow.id });
  let g = gOf(s, flow);
  let node = g.nodes.find((n) => n.id === nodeId);
  let guard = 0;
  while (node) {
    if (++guard > 60) { say(s, 'sys', '60단계를 넘었어요. 같은 곳을 맴도는 연결이 없는지 확인해 주세요.', { tone: 'err' }); s.ended = true; return; }
    s.at = { flow: flow.id, node: node.id };
    // 들어갈 때 비우기 — run 이 노드를 실행하는 것은 선 · 다른 흐름으로 들어온 것뿐이다(하던 단계로 돌아오기 · 폼 단계 이동은 run 을 거치지 않는다). 시작 노드는 비우지 않는다
    const entry = node.type !== 'start' ? clearOf(node.clear) : null;
    if (entry) tr(s, '들어갈 때 비움', clearNote(entry, clearVars(s, flow, entry)));
    const r: StepResult = await step(s, flow, node);
    if (r.wait) { walkedOut(s, '기다림'); return; }
    if (r.end) { noteEvent(s, 'done', { flow: flow.id, node: node.id }); walkedOut(s, '끝'); delete s.from; s.wait = null; s.ended = true; s.endedIn = flow.kind; return; }
    if (r.call) {
      const mf = flowById(r.call);
      if (!mf || mf.kind !== '모듈') { say(s, 'sys', '부를 모듈이 없어요.', { tone: 'err' }); s.ended = true; return; }
      if (s.stack.length >= MAX_MODULE_DEPTH) { say(s, 'sys', `모듈을 ${MAX_MODULE_DEPTH}번 넘게 겹쳐 불렀어요. 서로 부르는 모듈이 없는지 확인해 주세요.`, { tone: 'err' }); s.ended = true; return; }
      s.stack.push({ flow: flow.id, node: node.id });
      walkedOut(s, '부름');
      tr(s, '모듈', `「${mf.name}」 부름 (${flow.name} › ${node.title})`);
      flow = mf; g = gOf(s, flow); node = startOf(g); continue;
    }
    if (r.ret) {
      walkedOut(s, `결과 ${r.ret}`);
      const from = s.stack.pop()!, back = flowById(from.flow);
      const caller = back && gOf(s, back).nodes.find((n) => n.id === from.node);
      if (!back || !caller) { say(s, 'sys', '모듈을 부른 자리를 찾지 못해 대화가 끝났어요.', { tone: 'err' }); s.wait = null; s.ended = true; return; }
      tr(s, '모듈', `「${flow.name}」 끝 · 결과 「${r.ret}」 → 「${back.name}」${euro(back.name)} 돌아감`);
      flow = back; g = gOf(s, flow);
      walk(s, flow, caller, r.ret);
      s.at = { flow: flow.id, node: caller.id };
      tr(s, '출구', `${caller.title} → ${r.ret}`);
      const e2 = edgeFrom(g, caller.id, r.ret);
      if (!e2) { say(s, 'sys', `「${caller.title}」의 「${r.ret}」 출구가 비어 있어 대화가 끝났어요.`, { tone: 'warn' }); s.wait = null; s.ended = true; return; }
      node = g.nodes.find((n) => n.id === e2.to); continue;
    }
    if (r.jump) {
      const outerId = s.stack[0]?.flow ?? flow.id;
      s.stack = []; // 다른 시나리오로 넘어가면 모듈로 돌아갈 자리는 버린다
      const f2 = flowById(r.jump);
      if (!f2) { say(s, 'sys', '넘어갈 시나리오가 없어요.', { tone: 'err' }); s.ended = true; return; }
      // 시나리오에서 인사 메뉴(시작 흐름)로 넘어가면 하던 시나리오를 기억한다. 다른 시나리오로 넘어가면 잊는다
      const outerFlow = flowById(outerId);
      if (f2.kind === '시작' && outerFlow && outerFlow.kind !== '시작') s.from = s.from ?? outerFlow.id;
      else if (f2.kind !== '시작') delete s.from;
      walkedOut(s, '넘어감');
      tr(s, '이동', `「${flow.name}」 → 「${f2.name}」`);
      // 「못 알아들었을 때」 흐름에서 시나리오로 넘어가면, 그 흐름을 시작한 말로 시나리오 시작 인텐트의 슬롯을 채운다(이미 값이 있는 변수는 그대로)
      if (flow.kind === '폴백' && f2.kind === '일반' && s.opener?.flow === flow.id) {
        const it = curBot().intents.find((i) => i.name === startIntent(f2));
        if (it) fillSlots(s, it, entsOf(s.opener.text, curBot(), s.opener.held), true);
        s.opener = { text: s.opener.text, flow: f2.id, ...(s.opener.held ? { held: s.opener.held } : {}) };
      }
      flow = f2; g = gOf(s, flow); node = startOf(g);
      noteEvent(s, 'in', { flow: flow.id });
      continue;
    }
    walkedOut(s, r.port!);
    tr(s, '출구', `${node.title} → ${r.port}`);
    const e = edgeFrom(g, node.id, r.port!);
    if (!e) {
      if (!r.quiet && !(ENDABLE[node.type] || []).includes(r.port!)) say(s, 'sys', `「${node.title}」의 「${r.port}」 출구가 비어 있어 대화가 끝났어요.`, { tone: 'warn' });
      noteEvent(s, 'done', { flow: flow.id, node: node.id });
      s.wait = null; s.ended = true; s.endedIn = flow.kind; return;
    }
    node = g.nodes.find((n) => n.id === e.to);
  }
}

/**
 * 노드 하나만 돌려 본다 — 관리자 설정 창의 미리보기(고객에게 보일 메시지). 출구는 따라가지 않고 나간 출구 이름만 돌려준다.
 * 기다리는 노드(목록 · 폼 …)는 기다리는 채로 둔다
 */
export async function runOneNode(s: Session, flow: Flow, node: GNode): Promise<string | null> {
  s.at = { flow: flow.id, node: node.id };
  const r = await step(s, flow, node);
  return r.port ?? null;
}

async function follow(s: Session, flowId: string, nodeId: string, port: string) {
  const flow = flowById(flowId)!, g = gOf(s, flow), node = g.nodes.find((n) => n.id === nodeId)!;
  walk(s, flow, node, port);
  tr(s, '출구', `${node.title} → ${port}`);
  const e = edgeFrom(g, nodeId, port);
  if (!e) { say(s, 'sys', `「${node.title}」의 「${port}」 출구가 비어 있어 대화가 끝났어요.`, { tone: 'warn' }); s.wait = null; s.ended = true; return; }
  await run(s, flowId, e.to);
}

async function step(s: Session, flow: Flow, n: GNode): Promise<StepResult> {
  (ranNodes.get(s) ?? ranNodes.set(s, new Set()).get(s)!).add(n.type);
  walk(s, flow, n);
  const c = n.cfg || {};
  const via = `${flow.name} › ${n.title}`;
  switch (n.type) {
    case 'start':
      // 흐름이 처음부터 다시 돈다 — 앞서 닫힌 이 흐름의 폼에 표시(같은 폼을 새로 열 때 낸 값을 비우는 기준)
      for (const x of s.msgs) if (x.who === 'form' && x.flow === flow.id && x.done) x.rerun = true;
      return { port: '다음' };
    case 'message': {
      // 링크 버튼: http(s) 주소만 남긴다(변수가 비어 주소가 깨지면 버튼을 빼고 말만 한다). 목록 항목 링크 · 웹 콘텐츠 원문 보기와 같은 검사(safeLink)
      const links = (Array.isArray(c.links) ? c.links : [])
        .map((l: { label?: unknown; url?: unknown }) => ({ label: fill(s, l.label).trim(), url: fill(s, l.url).trim() }))
        .filter((l: { label: string; url: string }) => l.label && safeLink(l.url));
      say(s, 'bot', fill(s, c.text), { via, ...(links.length ? { links } : {}), ...(flow.kind === '폴백' ? { miss: true as const } : {}) }); return { port: '다음' };
    }
    case 'choice': {
      const skip = skipBySet(s, n);
      if (skip) return { port: skip };
      say(s, 'bot', fill(s, c.text), { via, replies: (c.options || []).map((o: { label: string }) => o.label), ...(c.suggest === true ? { suggest: true as const } : {}), ...(flow.kind === '폴백' ? { miss: true as const } : {}) });
      s.wait = { type: 'choice', flow: flow.id, node: n.id, m: s.msgs.length - 1 }; return { wait: true };
    }
    case 'form': {
      // 흐름이 처음부터 다시 돌아 같은 폼을 새로 열면 앞에서 이 폼에 낸 값은 채우지 않는다(새로 받는다) — 그 뒤 대화에서 바뀐 값만 미리 채운다.
      // 도구 오류 뒤 같은 폼으로 바로 돌아오는 것은 지금처럼 낸 값을 채운다
      const own = typedBefore(s, flow.id, n.id);
      const { values, filled } = prefilled(formSpec(c).fields.filter((f) => !own.has(f.key)), s.vars);
      if (own.size) tr(s, '채움', `같은 폼을 다시 엶 — 앞에서 낸 값(${[...own].join(', ')})은 비워 둠`);
      if (filled.length) tr(s, '채움', `${filled.join(', ')} — 대화에서 이미 받은 값을 미리 채움`);
      s.msgs.push({ who: 'form', flow: flow.id, node: n.id, values, ...(filled.length ? { pre: { ...values } } : {}), errors: {}, verify: {}, done: false });
      openLists(s, s.msgs.length - 1, formSpec(c).fields);
      s.wait = { type: 'form', flow: flow.id, node: n.id, m: s.msgs.length - 1 }; return { wait: true };
    }
    case 'condition': {
      const b = (c.branches || []).find((x: Branch) => branchTrue(x, s.vars, multiKeys(s)));
      tr(s, '조건', b ? `「${b.name}」 맞음` : '맞는 분기 없음 → 그 외');
      return { port: b ? b.name : '그 외' };
    }
    case 'tool': {
      const part = partById(c.part);
      if (!part) { say(s, 'sys', `「${n.title}」에 도구가 없어 실행할 수 없어요.`, { tone: 'err' }); return { end: true }; }
      const miss = part.inputs.find((i) => i.req && !(c.inputs || {})[i.label]);
      if (miss) { say(s, 'sys', `「${n.title}」의 입력 「${miss.label}」${iga(miss.label)} 연결되지 않아 부를 수 없어요(검사 오류).`, { tone: 'err' }); return { end: true }; }
      const sent = part.inputs.filter((i) => (c.inputs || {})[i.label]).map((i) => `${i.label}=${s.vars[c.inputs[i.label]] ?? '(없음)'}`).join(', ');
      // 처음 말(또는 처음 말에서 채운 값)을 입력으로 보내는 조회 — 그 결과 목록은 이미 그 말로 좁힌 것이라 처음 말로 다시 미리 고르지 않는다
      const opener = s.opener?.flow === (s.stack[0]?.flow ?? flow.id) ? s.opener : undefined;
      const openerValues = opener ? extractEntities(opener.text, curBot().entities).map((g) => flat(g.value)) : [];
      const byOpener = !!opener && part.inputs.some((i) => {
        const v = String(s.vars[(c.inputs || {})[i.label]] ?? '');
        return !!(c.inputs || {})[i.label] && (fromOpener(v, opener.text) || (flat(v).length >= 2 && openerValues.includes(flat(v))));
      });
      const narrowed = (vars: Record<string, unknown>) => {
        if (!opener || !byOpener) return;
        opener.narrowed = [...new Set([...(opener.narrowed ?? []), ...Object.keys(vars)])];
        tr(s, '도구', `처음 말로 좁힌 조회 → ${Object.keys(vars).join(', ') || '(변수 없음)'} 목록은 미리 고르지 않음`);
      };
      // 실제로 부르는 도구(관리자가 등록한 API 도구)는 결과를 그대로 쓴다. 관리자 테스트에서 결과를 골라 두었으면(toolResults) 그것이 먼저다
      if (part.call && !s.toolResults[part.id]) {
        // 바깥 API 로 보내기 전에 개인정보(휴대폰 번호 · 사업자등록번호 · 이메일)를 이름표로 가린다 — 뒷자리도 보내지 않는다.
        // 「원본 보내기」를 켠 도구만 원문을 받는다(앞 턴에 가려 둔 값은 보관 표에서 풀어서) — 폼 선택지 · 제출 검증 · 목록 · 주소 찾기와 같은 규칙
        const given = Object.fromEntries(part.inputs.filter((i) => (c.inputs || {})[i.label]).map((i) => [i.label, String(s.vars[c.inputs[i.label]] ?? '')]));
        const inputs = part.raw ? revealAll(s, given) : labelInputs(s, part.name, given);
        // 실패한 까닭(허용 호스트 밖 · 시간 초과 · 크기 초과 …)은 실행 기록에만 남긴다 — 고객에게는 「시스템 오류」 출구의 안내가 나간다
        // 예시 API 도구는 흉내 응답으로(네트워크로 나가지 않는다)
        const out: { result: string; vars: Record<string, unknown>; why?: string } = await part.call(inputs, part.sample ? sampleHttp : toolHttp)
          .catch((error: unknown) => ({ result: '시스템 오류', vars: {}, why: error instanceof Error ? error.message : String(error) }));
        Object.assign(s.vars, part.raw ? hideEchoed(inputs, out.vars) : out.vars);
        tr(s, '도구', `${part.name}(${sent}) → ${out.result}${out.why ? ` · ${out.why}` : ''}`);
        narrowed(out.vars);
        return { port: out.result };
      }
      const res = s.toolResults[part.id] || '성공';
      tr(s, '도구', `${part.name}(${sent}) → ${res}`);
      if (res === '성공') { const vars = part.mock(s.vars); Object.assign(s.vars, vars); narrowed(vars); }
      else if (part.id === 'reservation_list' && res === '대상 없음') Object.assign(s.vars, { reservations: [], reservation_count: 0 });
      return { port: res };
    }
    case 'list': {
      const spec = listSpec(c, listColumnsOf);
      const data = spec.from === 'manual' ? spec.rows : s.vars[spec.source];
      // 원본이 배열이 아니면 「불러오지 못함」(옛 설정은 지금까지처럼 「0건」), 비었으면 「0건」. 정한 문구가 있으면 말하고 나간다
      const missing = !Array.isArray(data);
      if (missing || !data.length) {
        const text = missing ? spec.failText : spec.emptyText;
        if (text) say(s, 'bot', fill(s, text), { via });
        tr(s, '목록', missing ? `원본 「${spec.source}」이 목록이 아님` : '항목 0개');
        return { port: missing && spec.failExit ? '불러오지 못함' : '0건', quiet: !!text };
      }
      const scope = `l${s.msgs.length}`;
      const drawn = renderList(spec, listRows(spec, data), s.vars, scope);
      if (drawn.cssDropped) tr(s, '목록', 'CSS 가 검사에 걸려 기본 모양으로 그림');
      if (drawn.rows.length < Math.min(data.length, spec.max || data.length)) tr(s, '목록', `크기 상한으로 ${drawn.rows.length}개만 그림`);
      s.msgs.push({
        who: 'list', flow: flow.id, node: n.id, items: drawn.rows, chosen: null, done: false,
        list: { title: fill(s, spec.title).replace(/\(값 없음\)/g, ''), layout: spec.layout, cols: spec.cols, fold: foldOf(spec.layout, spec.cols), pick: spec.pick, css: drawn.css, scope, cards: drawn.cards, names: drawn.names, links: drawn.links },
      });
      compactRich(s);
      if (spec.pick !== 'next') return { port: '다음' };
      // 시작 말에 항목 이름이 들어 있으면(「유산균 200개 발주」) 그 항목을 고른 것으로 — 흐름의 첫 목록 한 번만
      const mine = s.opener?.flow === (s.stack[0]?.flow ?? flow.id) ? s.opener : undefined;
      delete s.opener;
      // 처음 말로 좁힌 조회의 결과면 다시 고르지 않는다(이중 적용) — 직접 입력 목록 · 처음 말을 쓰지 않은 조회는 그대로
      const already = !!mine && spec.from === 'var' && (mine.narrowed ?? []).includes(spec.source);
      if (already) tr(s, '목록', `원본 「${spec.source}」은 처음 말로 좁힌 조회 결과 → 미리 고르지 않음`);
      const opener = mine && !already ? mine.text : '';
      const found = opener ? openerRow(spec, drawn.rows as Record<string, unknown>[], opener, triggerWords(mine!.flow)) : null;
      const pre = found && 'index' in found ? found : null;
      if (found && 'many' in found) {
        // 시작 말이 여러 줄과 맞음 — 고르지 않고 목록을 기다리며, 맞는 줄이 몇 건인지 말한다(말로 고를 때의 안내와 같은 말)
        tr(s, '목록', `시작 말이 여러 줄과 맞음(${found.many.map((i) => i + 1).join(' · ')}번째) → 고르지 않음`);
        say(s, 'bot', found.name
          ? `「${found.name}」${iga(found.name)} 목록에 ${found.many.length}건 있어요. 위 목록에서 맞는 줄을 눌러 골라 주세요.`
          : found.words.length
            ? `말씀하신 ${found.words.map((x) => `「${x}」`).join(' · ')}${wagwa(found.words[found.words.length - 1])} 맞는 줄이 ${found.many.length}건이에요. 위 목록에서 맞는 줄을 눌러 골라 주세요.`
            : `말씀하신 것과 맞는 줄이 ${found.many.length}건이에요. 위 목록에서 맞는 줄을 눌러 골라 주세요.`, { via: '목록 · 시작 말이 여러 줄과 맞음' });
      }
      if (pre) {
        const m = s.msgs[s.msgs.length - 1], row = drawn.rows[pre.index] as Record<string, string>;
        m.chosen = pre.index; m.done = true;
        const picked = pickValues(spec, row);
        Object.assign(s.vars, picked);
        const name = String(row[spec.echoField] || pre.index + 1);
        tr(s, '목록', `시작 말 「${pre.by}」 → ${pre.index + 1}번째 미리 고름`);
        say(s, 'bot', `말씀하신 「${name}」${eulreul(name)} 골랐어요.`, { via: '목록 · 시작 말로 고름' });
        return { port: '고름' };
      }
      s.wait = { type: 'list', flow: flow.id, node: n.id, m: s.msgs.length - 1 }; return { wait: true };
    }
    case 'chart': {
      const spec = chartSpec(c);
      const plain = (t: string) => fill(s, t).replace(/\(값 없음\)/g, '').trim();
      const data = s.vars[spec.source];
      // 원본이 배열이 아니거나 모든 값을 못 읽으면 「불러오지 못함」, 비었으면 「0건」 — 문구를 비우면 기본 문구를 말한다
      const out = (port: '0건' | '불러오지 못함', why: string): StepResult => {
        say(s, 'bot', plain(port === '0건' ? spec.emptyText || CHART_EMPTY_TEXT : spec.failText || CHART_FAIL_TEXT), { via });
        tr(s, '차트', why);
        return { port, quiet: true };
      };
      if (!Array.isArray(data)) return out('불러오지 못함', `원본 「${spec.source}」이 목록이 아님`);
      if (!data.length) return out('0건', '항목 0개');
      const shown = drawChart(spec, data, plain(spec.title), plain(spec.desc));
      if (!shown) return out('불러오지 못함', '숫자로 읽을 수 있는 값이 없음');
      const blank = shown.series.reduce((n, x) => n + x.values.filter((v) => v === null).length, 0);
      tr(s, '차트', `점 ${shown.labels.length}개 · 계열 ${shown.series.length}개${blank ? ` · 못 읽은 값 ${blank}개는 비움` : ''}${data.length > shown.labels.length ? ` · 앞 ${shown.labels.length}개만` : ''}`);
      s.msgs.push({ who: 'chart', flow: flow.id, node: n.id, chart: shown });
      compactRich(s);
      return { port: '다음' };
    }
    case 'web': {
      const spec = webSpec(c);
      const plain = (t: string) => fill(s, t).replace(/\(값 없음\)/g, '').trim();
      const shown: WebShown = { ok: false, title: plain(spec.title), desc: plain(spec.desc), site: '', url: '', body: [], truncated: false, fold: spec.fold, display: spec.display, open: spec.open, cover: '', lead: '', failText: spec.failText || DEFAULT_FAIL_TEXT };
      // 노드 CSS — 검사를 통과한 것만 범위([data-web="w순번"])로 묶어 담는다. 걸리면 기본 모양으로(설정 검사가 공개를 막으므로 보통은 없다)
      const scoped = spec.css.trim() ? scopeCss(spec.css, `w${s.msgs.length}`, 'web') : '';
      if (scoped) Object.assign(shown, { css: scoped, scope: `w${s.msgs.length}` });
      else if (scoped === null) tr(s, '웹', 'CSS 가 검사에 걸려 기본 모양으로 그림');
      const failed = (why: string): StepResult => {
        tr(s, '웹', `가져오지 못함 — ${why}`);
        s.msgs.push({ who: 'web', flow: flow.id, node: n.id, web: { ...shown, display: 'card', title: shown.title || '웹 콘텐츠', ...(spec.showSource ? {} : { site: '', url: '' }) } });
        return { port: '가져오지 못함', quiet: true };
      };
      let html = spec.html, base: string | undefined;
      if (spec.from === 'url') {
        const bad = webUrlError(spec.url);
        if (bad) return failed(bad);
        // {변수}는 경로 · 질의에만 — 값은 주소에 맞게 인코딩하고, 가려 둔 개인정보 값은 주소에 넣지 않는다
        let masked = '';
        const url = spec.url.replace(/\{([a-z_][a-z0-9_]*)\}/g, (_m, k: string) => {
          const v = s.vars[k];
          const text = v === null || v === undefined || typeof v === 'object' ? '' : String(v);
          // 가려 둔 값(****)이거나 휴대폰 번호 · 사업자번호 · 이메일처럼 가려야 할 값이면 넣지 않는다
          if (text && (/\*{2,}/.test(text) || maskForModel(text) !== text)) masked = k;
          return encodeURIComponent(text);
        });
        if (masked) return failed(`주소에 넣을 변수 「${masked}」가 가려 둔 개인정보 값이라 넣지 않음`);
        if (!safeLink(url)) return failed('값을 넣은 주소가 http(s) 주소가 아님');
        if (s.offline) return failed('읽기 전용 데모의 미리보기에서는 바깥 페이지를 가져오지 않음');
        shown.url = spec.showSource ? url : '';
        try { shown.site = new URL(url).hostname; } catch { /* 위에서 걸렀다 */ }
        const yt = youtubeIdOf(url);
        if (yt) {
          Object.assign(shown, { ok: true, body: [{ t: 'yt', a: { id: yt, thumb: `https://i.ytimg.com/vi/${yt}/hqdefault.jpg` } }], cover: `https://i.ytimg.com/vi/${yt}/hqdefault.jpg`, title: shown.title || '동영상' });
        } else {
          try {
            const page = await timed('web', () => fetchPage(url));
            if (page.kind === 'image') Object.assign(shown, { ok: true, body: spec.images ? [{ t: 'img', a: { src: page.url, alt: shown.title } }] : [], cover: page.url, title: shown.title || shown.site });
            else { html = page.html; base = page.url; }
          } catch (error) {
            return failed(error instanceof FetchError ? error.message : '페이지를 가져오지 못함');
          }
        }
      }
      if (!shown.ok) {
        // 읽기 · 정리는 작업 스레드에서, 시간 제한과 겹침 깊이 상한 안에서(web-run.ts) — 어떤 문서가 와도 다른 대화가 멈추지 않는다
        let page: RenderedPage;
        try {
          page = await runRenderPage({ html, selector: spec.selector, base, images: spec.images, title: shown.title || '', classes: !!shown.css });
        } catch (error) {
          return failed(error instanceof RenderError ? error.message : '문서를 정리하지 못함');
        }
        if (!page.found) return failed('보여 줄 영역을 찾지 못함');
        const title = shown.title || page.title || shown.site || '웹 콘텐츠';
        if (!page.body.length) return failed(page.usedFallback ? `영역 「${spec.selector}」을 찾지 못했고, 본문에도 내용이 없음` : '정리하고 나니 보여 줄 내용이 없음');
        const firstImg = (function find(nodes: Rich[]): string { const stack = [...nodes]; while (stack.length) { const x = stack.shift()!; if (typeof x === 'string') continue; if (x.t === 'img' && x.a?.src) return x.a.src; stack.unshift(...(x.c ?? [])); } return ''; })(page.body);
        Object.assign(shown, { ok: true, title, body: page.body, truncated: page.truncated, cover: spec.images ? page.image || firstImg : '' });
        if (page.usedFallback) tr(s, '웹', `영역 「${spec.selector}」이 없어 본문(main · article · body)에서 가져옴`);
      }
      shown.lead = richTextOf(shown.body).slice(0, 160);
      if (!spec.showSource) shown.site = '';
      tr(s, '웹', `${spec.from === 'url' ? '가져옴' : '붙여 넣은 HTML'} · 글 ${richTextOf(shown.body).length}자${shown.truncated ? ' · 일부만' : ''}`);
      s.msgs.push({ who: 'web', flow: flow.id, node: n.id, web: shown });
      compactRich(s);
      return { port: '성공' };
    }
    case 'doc': {
      // 기준(minScore)을 비워 두면 봇의 기본 기준을 쓴다. 예전 그래프의 threshold 는 낱말 흉내 검색의 고정 점수 기준이라 쓰지 않는다
      const minScore = typeof c.minScore === 'number' && c.minScore > 0 ? c.minScore : undefined;
      const { reply: d, notes, limited } = await curKnowledge().find(String(s.vars.sys_doc_query || s.vars.sys_utterance || ''), { minScore, sources: c.sources });
      notes.forEach((note) => tr(s, '검색', note));
      if (limited) say(s, 'bot', LIMIT_NOTICE[limited], { via: `${via} · 언어 모델 상한` });
      if (d) { s.vars.rag_answer = d.answer; say(s, 'bot', d.answer, { src: `${d.source} · 근거 점수 ${d.score}`, srcs: d.sources, via }); tr(s, '문서', `${d.label} (${d.score})`); return { port: '답함' }; }
      tr(s, '문서', '근거 없음'); s.missNext = true; return { port: '근거 없음' };
    }
    case 'handoff': {
      const res = s.toolResults.handoff || '연결됨';
      if (res === '연결됨') {
        s.handedOff = true;
        noteEvent(s, 'handoff', { flow: flow.id, node: n.id });
        say(s, 'bot', fill(s, handoffText(c.message)), { via });
        say(s, 'sys', '상담사 연결 · 넘긴 값: ' + (((c.pass || []) as string[]).map((k) => `${k}=${s.vars[k] ?? '(없음)'}`).join(', ') || '없음'));
      }
      return { port: res };
    }
    case 'set':
      // 줄을 위에서 아래로 — 아래 줄의 {이름}은 위 줄에서 넣은 값을 읽는다. 옛 모양 { key, value } 는 값 넣기 한 줄이다
      for (const l of setLines(c)) {
        if (l.op === 'set') { s.vars[l.key] = fill(s, l.value, ''); setKeys(s).add(l.key); tr(s, '값', `${l.key} = ${s.vars[l.key]}`); }
        else tr(s, '비움', clearNote(l, clearVars(s, flow, l)));
      }
      return { port: '다음' };
    case 'jump': return { jump: c.flow };
    case 'module': return { call: c.module };
    case 'end':
      if (c.text) say(s, 'bot', fill(s, c.text), { via });
      if (s.stack.length) return { ret: c.result || '완료' };
      say(s, 'sys', flow.kind === '모듈' ? `모듈 끝 · 결과 「${c.result || '완료'}」 (부른 시나리오가 없어 여기서 끝)` : `대화 끝 · 「${flow.name}」`); return { end: true };
  }
  return { end: true };
}

/**
 * 비운다(4-CTX) — 이름을 대화 변수에서 없앤다(빈 글자가 아니라 없앤다: 「비어 있음」 조건은 참, 「값이 있으면 묻지 않기」는 다시 묻는다).
 * 고른 이름 · 이 흐름 값은 딸린 이름(_label · _count …)도 함께. sys_ 는 어느 범위에서도 남고, 남길 이름(과 그 딸린 이름)도 남는다.
 * 이 흐름 값은 지금 달리는 그래프(모듈 안이면 그 모듈)의 노드가 만드는 이름이다 — 모듈 호출 노드가 데려오는 모듈 값과 바깥에서 넘어온 값은 들지 않는다.
 * 돌려주는 것은 실제로 값이 있던 이름(실행 기록에 센다)
 */
function clearVars(s: Session, flow: Flow, spec: ClearSpec): string[] {
  const bot = curBot();
  const names = 'keys' in spec ? withDerived(spec.keys)
    : spec.scope === 'flow' ? withDerived(gOf(s, flow).nodes.filter((n) => n.type !== 'module').flatMap((n) => varsProduced(n, bot).map((v) => v.key)))
      : Object.keys(s.vars);
  const keep = new Set('keep' in spec ? withDerived(spec.keep) : []);
  const had: string[] = [];
  for (const k of names) {
    if (k.startsWith('sys_') || keep.has(k) || !(k in s.vars)) continue;
    const v = s.vars[k];
    if (v != null && v !== '' && !(Array.isArray(v) && !v.length)) had.push(k);
    delete s.vars[k];
  }
  return had;
}
/** 비우기 실행 기록 한 줄 — 「이 흐름 값 7개(role, goal, industry 외 4)」, 값이 있던 이름이 없으면 「비울 값 없음」 */
function clearNote(spec: ClearSpec, had: string[]): string {
  if (!had.length) return '비울 값 없음';
  const what = CLEAR_SCOPE_NAMES['keys' in spec ? 'keys' : spec.scope];
  return `${what} ${had.length}개(${had.slice(0, 3).join(', ')}${had.length > 3 ? ` 외 ${had.length - 3}` : ''})`;
}

/**
 * 하던 단계로 돌아온다 — 보기는 「이어서 골라 주세요」와 보기 단추를, 입력 폼은 폼을 맨 아래로 다시 붙인다.
 * 목록(상품 카드 등)은 옮기지 않고 「위 목록에서 이어서 골라 주세요」만 붙인다: 목록은 그 자리에서 계속 누를 수 있고(기다리는 자리 w.m 그대로),
 * 다른 질문에 답할 때마다 카드 묶음이 대화 맨 아래로 다시 따라오면 답보다 카드가 눈에 띈다.
 */
function resumePending(s: Session, quiet = false) {
  const w = s.wait; if (!w || w.type === 'confirm') return;
  if (quiet && w.type === 'form') {
    // 안내를 이미 했으면(약한 근거 안내) 「이어서 입력해 주세요」 없이 폼만 맨 아래로(G-4)
    const m = s.msgs[w.m];
    s.msgs.splice(w.m, 1); s.msgs.push(m); w.m = s.msgs.length - 1; return;
  }
  if (w.type === 'list') { say(s, 'bot', '위 목록에서 이어서 골라 주세요.', { via: '하던 단계로' }); return; }
  if (w.type === 'choice') { const m = s.msgs[w.m]; say(s, 'bot', '이어서 골라 주세요.', { via: '하던 단계로', replies: m.replies }); w.m = s.msgs.length - 1; return; }
  const m = s.msgs[w.m];
  s.msgs.splice(w.m, 1);
  say(s, 'bot', w.type === 'form' ? '이어서 입력해 주세요.' : '이어서 골라 주세요.', { via: '하던 단계로' });
  s.msgs.push(m);
  w.m = s.msgs.length - 1;
}

/** 하던 단계를 접는다 — why 는 실행 기록의 「중단」 줄에 남길 실제 까닭(H-a) */
function abandon(s: Session, why = '다른 흐름으로 바뀜') {
  // 그만둔 단계를 통계에 남긴다 — 자리(모듈 stack · 기다림)를 비우기 전에
  const at = s.wait?.type === 'confirm' ? s.wait.from : s.wait;
  if (at) noteEvent(s, 'stop', at, why === '그만두는 말로 멈춤' ? 'leave' : 'switch');
  s.stack = [];
  // 멈춘 단계를 지금 노드로 남기지 않는다(H-d) — 이어서 다른 흐름을 돌리면 그 흐름이 다시 적는다
  s.at = null;
  delete s.from;
  // 시나리오를 시작한 말 — 첫 목록 전에 멈추면 남아, 나중에 같은 흐름에 다시 들어올 때 옛 말로 도구 조건 · 목록 줄을 고르게 된다
  delete s.opener;
  const w = s.wait; if (!w) return;
  const m = s.msgs[w.m];
  if (m && (m.who === 'form' || m.who === 'list')) { m.done = true; m.abandoned = true; if (m.who === 'form') { m.closed = 'abandoned'; delete m.remote; delete m.lists; delete m.idv; } }
  s.wait = null;
  tr(s, '중단', why);
}

export async function choose(s: Session, label: string, typed = false) {
  const w = s.wait;
  if (w && w.type === 'confirm') { await userText(s, label); return; }
  if (!w || w.type !== 'choice') return;
  const n = gOf(s, flowById(w.flow)!).nodes.find((x) => x.id === w.node)!;
  if (!typed) say(s, 'me', label);
  if (n.cfg.saveTo) s.vars[n.cfg.saveTo] = label;
  s.wait = null;
  await follow(s, w.flow, w.node, label);
}

const startOfFlow = (s: Session, f: Flow) => startOf(gOf(s, f))!.id;
const flowOfKind = (bot: Bot, kind: Flow['kind']) => bot.flows.find((f) => f.kind === kind && f.active);
/** 되물을 때 보여 주는 보기 */
export const CONFIRM_REPLIES = ['네, 맞아요', '아니에요'];
/** 시나리오 도중 다른 시나리오로 넘어갈지 물을 때의 보기 — 앞이 넘어가기, 뒤가 하던 것 계속 */
export const SWITCH_REPLIES = ['네, 넘어갈게요', '아니요, 하던 것 할게요'];
/** 시나리오 도중 같은 시나리오를 새 조건으로 다시 말했을 때의 보기 — 앞이 처음부터 다시, 뒤가 하던 것 계속 */
export const RESTART_REPLIES = ['네, 다시 볼게요', '아니요, 하던 것 할게요'];

/** 인텐트의 슬롯을 발화에서 뽑은 엔터티 값으로 채운다. 개인정보는 가려서 넣는다. */
/** 이 봇의 폼 가운데 key 가 같은 가림 칸(원본 보관 꺼짐)의 가림 종류 — 없으면 빈 값 */
function maskedFieldOf(s: Session, key: string): string {
  for (const f of curBot().flows) for (const n of gOf(s, f).nodes) {
    if (n.type !== 'form') continue;
    const hit = formSpec(n.cfg).fields.find((x) => x.key === key && x.mask && !x.keepRaw);
    if (hit) return hit.mask;
  }
  return '';
}

function fillSlots(s: Session, it: Intent, ents: Found[], keep = false): number {
  const got: string[] = [];
  it.slots.forEach((slot) => {
    const g = ents.find((x) => x.entity === slot.entity); if (!g) return;
    if (keep && String(s.vars[slot.name] ?? '').trim()) return;
    // 폼의 가림 칸(원본 보관 꺼짐)과 같은 이름이면 폼을 낸 뒤와 같게 가려 넣는다 — 폼을 그만둬도 대화 상태에 원문이 남지 않게(F-4d)
    const masked = maskedFieldOf(s, slot.name);
    // held — 저장 전에 가려 둔 말에서 미리 꺼내 둔 값(이미 가린 모양, F-4e)
    s.vars[slot.name] = (g as HeldFound).held ? g.value : masked ? maskAs(masked, g.value) : hideEntity(g.entity, g.value);
    got.push(`${slot.name}=${s.vars[slot.name]}`);
    // 기간(4-10) — 표시 글과 함께 시작 · 끝 날짜(YYYY-MM-DD, 끝 포함)를 도구 입력에 쓸 수 있게 넣는다
    const p = g.entity === 'sys.period' ? readPeriod(g.text) : null;
    if (p) { s.vars[`${slot.name}_from_iso`] = isoDay(p.from); s.vars[`${slot.name}_to_iso`] = isoDay(p.to); got.push(`${slot.name}_from_iso=${isoDay(p.from)}`, `${slot.name}_to_iso=${isoDay(p.to)}`); }
  });
  if (got.length) tr(s, '슬롯', got.join(', '));
  return got.length;
}

const YES = /^((네|넵|넹|예|응)+(맞아요?|맞습니다|그래요?|좋아요|부탁해요|부탁드려요|부탁합니다|해주세요)?|맞아요?|맞습니다|그래요?|좋아요)$/;
const NO = /^(아니(요|에요|예요|야)?|아뇨|아닌데요?|아닙니다|틀렸어요?|틀려요)$/;
/**
 * 되물음에 한 말을 읽는다. 「네」 · 「아니요」로 볼 수 있는 짧은 답만 답으로 본다 —
 * 글머리만 보면 「예전에 결제한 거 …」 · 「응급 상황이라 …」도 「네」가 된다. 답이 아닌 말(null)은 새 문의로 처리한다.
 */
export function confirmAnswer(text: string): 'yes' | 'no' | null {
  const t = String(text).replace(/[\s.,!?~]/g, '');
  return YES.test(t) ? 'yes' : NO.test(t) ? 'no' : null;
}

/** 되물음에 답했을 때 — 맞다고 하면 처음 한 말로 그 인텐트를 시작하고, 아니라고 하면 처음 한 말을 못 알아들은 것으로 처리한다. */
async function answerConfirm(s: Session, bot: Bot, w: { intent: string; text: string; held?: Found[] }, yes: boolean) {
  s.wait = null;
  s.vars.sys_utterance = w.text;
  if (yes) {
    const it = bot.intents.find((i) => i.name === w.intent);
    const fl = it && bot.flows.find((f) => f.kind === '일반' && f.active && startIntent(f) === it.name);
    if (fl) s.opener = { text: w.text, flow: fl.id, ...(w.held ? { held: w.held } : {}) };
    tr(s, '되물음', `맞다고 답함 → #${w.intent}`);
    // 바로 시작했을 때와 같게, 처음 한 말에서 뽑은 값으로 슬롯을 채운다
    if (it) fillSlots(s, it, entsOf(w.text, bot, w.held));
    if (fl) { await run(s, fl.id, startOfFlow(s, fl)); return; }
    if (it && it.answer) { say(s, 'bot', it.answer, { via: `간편 답변 · #${it.name}` }); return; }
  } else tr(s, '되물음', '아니라고 답함');
  const fb = flowOfKind(bot, '폴백');
  if (fb) { s.opener = { text: w.text, flow: fb.id, ...(w.held ? { held: w.held } : {}) }; await run(s, fb.id, startOfFlow(s, fb)); return; }
  say(s, 'bot', '다시 한번 말씀해 주세요.', { miss: true });
}

/** 넘어가기로 답함 — 하던 단계(s.wait 에 되돌려 둔 것)를 접고, 물을 때 들었던 말로 새 시나리오를 시작한다 */
async function switchFlow(s: Session, bot: Bot, w: { intent: string; text: string; go?: string; restart?: boolean; held?: Found[] }) {
  const it = bot.intents.find((i) => i.name === w.intent);
  const fl = w.go ? flowById(w.go) : undefined;
  tr(s, '되물음', w.restart ? `새 조건으로 다시 보기로 답함 → #${w.intent}` : `넘어가기로 답함 → #${w.intent}`);
  abandon(s);
  s.vars.sys_utterance = w.text;
  if (!it || !fl) { say(s, 'bot', '다시 한번 말씀해 주세요.'); return; }
  // 새 조건 — 지난 조건(슬롯 값)을 비운 뒤 이번 말의 값만 채운다(말하지 않은 조건은 다시 묻는다)
  if (w.restart) it.slots.forEach((slot) => { delete s.vars[slot.name]; delete s.vars[`${slot.name}_from_iso`]; delete s.vars[`${slot.name}_to_iso`]; });
  fillSlots(s, it, entsOf(w.text, bot, w.held));
  s.opener = { text: w.text, flow: fl.id, ...(w.held ? { held: w.held } : {}) };
  await run(s, fl.id, startOfFlow(s, fl));
}

/**
 * 언어 모델 비용 상한에 닿았을 때 고객에게 하는 말. 시나리오 · 간편 답변 · 상담사 연결은 그대로 쓸 수 있다고 알린다.
 * (상한은 실행 서비스의 knowledge/budget.ts — 하루 총 · 대화당)
 */
/**
 * 근거가 없어 답하지 않을 때의 말 — 앞머리는 어디서나 같고(지식 질문 · 섞인 질문 · 엉뚱한 말 모두), 뒤에 그 자리에서 할 수 있는 것을 붙인다.
 * 「잘 이해하지 못했어요」는 쓰지 않는다 — 알아들었지만 문서에 없는 것까지 고객 탓처럼 들린다.
 */
export const NO_GROUND = '죄송해요, 그 부분은 제가 정확히 안내해 드리기 어려워요.';
export const NO_GROUND_REPLY = {
  /** 시나리오 밖(폴백 흐름이 없는 봇) */
  top: `${NO_GROUND} 다르게 물어봐 주시거나 「상담사」라고 하시면 연결해 드릴게요.`,
  /** 시나리오가 폼 · 목록 등을 기다리는 중 */
  mid: `${NO_GROUND} 하시던 것을 이어 가시거나 「상담사」라고 하시면 연결해 드릴게요.`,
  /** 버튼을 기다리는 중 */
  choice: `${NO_GROUND} 아래에서 골라 주시거나 「상담사」라고 하시면 연결해 드릴게요.`,
} as const;

export const LIMIT_NOTICE: Record<'daily' | 'session', string> = {
  daily: '죄송해요, 지금 문의가 많아서 바로 답변드리기 어려워요. 메뉴는 그대로 쓰실 수 있고, 「상담사」라고 하시면 연결해 드릴게요.',
  session: '죄송해요, 이 대화에서는 더 답변드리기 어려워요. [처음으로]를 눌러 새로 시작하시거나 「상담사」라고 해 주세요.',
};

/** 앞 말에 기대는 말 — 「그럼」 「그건」 「거기」로 시작하거나 「…은요?」 「…는요?」로 끝난다 */
const LEANS_ON_BEFORE = /^(그럼|그러면|그건|그거|그때|거기|그곳|그 |이건|저건|또|그리고)|[은는]요[?？]?$/;

/**
 * 이어지는 질문의 검색어. 바로 앞의 봇 말이 문서 답이었고, 이번 말이 짧거나 앞 말에 기댈 때만 언어 모델이 다시 쓴다.
 * 그 밖에는(또는 언어 모델이 없으면) 고객이 한 말 그대로다.
 */
async function followUpQuery(s: Session, text: string): Promise<string> {
  const k = curKnowledge();
  if (!k.rewrite) return text;
  const talk = s.msgs.filter((m) => (m.who === 'me' || m.who === 'bot') && m.text);
  const before = talk.slice(0, -1); // 맨 끝은 방금 한 말
  const lastBot = [...before].reverse().find((m) => m.who === 'bot');
  if (!lastBot?.srcs?.length) return text;
  if (text.length > 12 && !LEANS_ON_BEFORE.test(text)) return text;
  const { query, notes } = await k.rewrite(text, before.slice(-4).map((m) => ({ who: m.who as 'me' | 'bot', text: m.text! })));
  notes.forEach((note) => tr(s, '검색', note));
  return query || text;
}

/**
 * 고객이 글을 쳤을 때.
 * 보기 고르기 → 되물음에 답하기 → 상담사 → 인텐트(확신) → 문서 → 인텐트(되묻기 구간이면 되묻는다) → 「못 알아들었을 때」 흐름(kind '폴백').
 * 되물음에 「네」 · 「아니요」가 아닌 말을 하면 되물음을 접고 그 말을 새 문의로 처리한다(상담사를 찾거나 다른 것을 물은 경우).
 * 시나리오 중간(입력 폼 · 목록 · 보기에서 기다리는 중)에는 되묻지 않고, 문서로 답한 뒤 하던 단계로 돌아온다.
 * 갈 곳(시나리오 · 간편 답변)이 없는 인텐트는 알아들어도 도울 수 없으므로 되묻지 않고 문서 · 못 알아들음으로 넘긴다.
 */
/** 보기 되묻기 버튼 — 하나면 맞다 · 아니다, 둘 이상이면 그 보기들과 「둘 다 아니에요」 */
export const PICK_NONE = '둘 다 아니에요';
/** 보기 되묻기의 문구 — 「혹시 「A」 말씀이세요?」 · 「「A」와 「B」 중 어느 것을 말씀하신 걸까요?」 */
const whichOf = (labels: string[]) => {
  if (labels.length === 1) return `혹시 「${labels[0]}」 말씀이세요?`;
  const q = labels.map((l) => `「${l}」`);
  return `${q.slice(0, -1).join(', ')}${wagwa(labels[labels.length - 2])} ${q[q.length - 1]} 중 어느 것을 말씀하신 걸까요?`;
};

/** 보기를 되묻는다 — 버튼 선택 대기를 from 에 두고 되물음으로 기다린다. 답을 보면 그 대기로 돌아간다 */
function askPick(s: Session, w: StepWait, labels: string[], text: string) {
  say(s, 'bot', whichOf(labels), { via: '보기 되물음', replies: labels.length === 1 ? CONFIRM_REPLIES : [...labels, PICK_NONE] });
  s.wait = { type: 'confirm', intent: '', text, m: s.msgs.length - 1, from: w, pick: labels };
}
/** 제안만(4-9) 버튼에 짧은 대답만 했을 때의 끝맺음 */
export const SUGGEST_CLOSE = '더 궁금하신 점이 있으면 편하게 물어봐 주세요.';
/** 제안만 버튼의 기다림을 버린다 — 버튼 말풍선은 남고(기다리지 않으니 눌리지 않음), 이어서 한 말은 시나리오 밖의 새 문의 */
function dropSuggest(s: Session) {
  s.wait = null;
  s.stack = [];
  delete s.from;
}
const isSuggest = (s: Session, w: StepWait): boolean => gOf(s, flowById(w.flow)!).nodes.find((x) => x.id === w.node)?.cfg.suggest === true;
/** 순서 말이 보기 · 항목 수를 넘었을 때 */
const rangeText = (n: number) => `1번부터 ${n}번까지 있어요. 몇 번째를 고르실까요?`;

/**
 * 버튼 · 목록 · 폼을 기다리는 중의 말을 규칙으로 본다(4-8 명세 9-1의 0 · 1 · 2 · 2-ㄱ · 3과 짧은 대답).
 * 다 처리했으면 참 — 거짓이면 userText 가 지금처럼 새 문의로 나눈다(가로채기 · 그 외 먼저 · 문서)
 */
async function pickByRule(s: Session, bot: Bot, w: NonNullable<Session['wait']>, text: string): Promise<boolean> {
  if (w.type === 'confirm') return false;
  let said = tidy(text);
  const short = shortAnswer(text);
  // 버튼 · 목록 대기는 봇 낱말의 오타를 고쳐 견준다(보기 · 엔터티 · 목록 항목 이름) — 「킨치요」로 「치킨」 보기를 고른다.
  // 폼 칸 값(이름 · 주소 · 자유 글)은 고객이 쓴 그대로 둔다
  const fx = w.type === 'choice' || w.type === 'list' ? fixTypos(said.text, bot) : { text: said.text, fixes: [] };
  if (fx.fixes.length) { tr(s, w.type === 'list' ? '목록' : '보기', typoNote(fx.fixes)); said = { ...said, text: fx.text }; }
  if (w.type === 'choice') {
    const g = gOf(s, flowById(w.flow)!), n = g.nodes.find((x) => x.id === w.node);
    if (!n) return false;
    const options: ChoiceOption[] = (n.cfg.options || []).filter((o: ChoiceOption) => o && String(o.label ?? '').trim());
    if (!options.length) return false;
    const labels = options.map((o) => o.label);
    // 엔터티는 다듬은 말(부정으로 지운 쪽을 뺀 말)에서 뽑는다 — 「카드 말고 계좌이체」의 카드 값으로 고르지 않게
    const ents = extractEntities(said.text, bot.entities);
    const hit = matchOption(options, said.text, ents);
    if (hit && hit.how !== 'many') {
      const o = options[hit.index];
      tr(s, '보기', hit.how === 'exact' ? `정확 일치 → ${o.label}` : hit.how === 'syn' ? `동의어 「${hit.by}」 → ${o.label}` : `엔터티 ${hit.by} → ${o.label}`);
      if (hit.how !== 'exact') {
        const rest = without(said.text, hit.how === 'entity' ? ents.filter((g) => `@${g.entity}=${g.value}` === hit.by).map((g) => g.text) : [hit.by]);
        // 보기와 맞는 말에 하던 조건과 다른 값이 섞였으면(「지난달 배송 완료된 주문」) 그 값을 버리지 않고 처음부터 다시 볼지 묻는다
        const changed = slotConflict(s, bot, w.flow, extractEntities(rest, bot.entities));
        if (changed) { tr(s, '보기', `보기와 맞지만 다른 조건이 섞임(${changed.shown.join(' · ')}) → 처음부터 다시 볼지 물음`); askRestart(s, w, changed, text); return true; }
        coFill(s, bot, w.flow, n.id, rest);
      }
      await choose(s, o.label, true); return true;
    }
    if (hit) {
      const some = hit.indexes.map((i) => labels[i]);
      tr(s, '보기', `여러 보기와 맞음(${some.join(' · ')}) → 되물음`);
      askPick(s, w, some, text); return true;
    }
    // 보기에 이은 엔터티의 다른 값(담당 밖 브랜드) — 고를 보기가 없으니 「그 외」 출구가 있으면 그 값을 슬롯에 채워 그리로(물음꼴 제외)
    const linked = new Set(options.flatMap((o) => (o.entity ? [o.entity.id] : [])));
    const outside = ents.filter((x) => linked.has(x.entity));
    if (outside.length && !isQuestion(text) && edgeFrom(g, w.node, '그 외')) {
      const changed = slotConflict(s, bot, w.flow, ents);
      if (changed) { askRestart(s, w, changed, text); return true; }
      tr(s, '보기', `보기에 없는 값 ${outside.map((x) => `@${entityName(bot.entities, x.entity)}=${hideEntity(x.entity, x.value)}`).join(', ')} → 그 외`);
      coFill(s, bot, w.flow, n.id, said.text);
      s.wait = null; await follow(s, w.flow, w.node, '그 외'); return true;
    }
    if (short) {
      const o = options.find((x) => x.answer === short);
      if (o) { tr(s, '보기', `대답 말 「${text}」 → ${o.label}`); await choose(s, o.label, true); return true; }
    }
    // 그만두는 말(「아니요 · 그만할게요 · 처음으로」) — 폼의 [나가기]와 같은 규칙. 보기와 맞는 말 · 대답 표시가 먼저고(「처음으로」는 순서 말 「처음」보다 먼저), 제안 버튼은 아래 끝맺음 그대로
    if (n.cfg.suggest !== true && leaveAnswer(text)) {
      // 지금 보기와 맞는 말이 먼저 — 「주문 취소하기」 앞의 「취소할게요」는 그 보기를 고른 것(G-2, E-1 과 같은 원칙)
      const j = leaveWordOption(text, labels);
      if (j >= 0) { tr(s, '보기', `그만두는 말 「${text}」 · 보기와 같은 낱말 → ${labels[j]}`); await choose(s, labels[j], true); return true; }
      return leaveStep(s, w, text);
    }
    const k = ordinal(said.text, labels.some((l) => /^\d+$/.test(flat(l))));
    if (k != null) {
      const j = ordinalIndex(k, options.length);
      if (j >= 0) { tr(s, '보기', `순서 말 「${said.text}」 → ${options[j].label}`); await choose(s, options[j].label, true); return true; }
      tr(s, '보기', `순서 말 「${said.text}」 · 보기 ${options.length}개를 넘음`);
      say(s, 'bot', rangeText(options.length), { via: '순서 말 · 범위 밖', replies: labels });
      w.m = s.msgs.length - 1; return true;
    }
    if (short && n.cfg.suggest === true) {
      // 제안만(4-9) — 대답 표시가 없는 짧은 대답은 기다림을 버리고 끝맺는다(문서로 보내지 않음)
      tr(s, '보기', `제안 버튼 · 짧은 대답 「${text}」 → 끝맺음(기다림 버림)`);
      dropSuggest(s);
      say(s, 'bot', SUGGEST_CLOSE, { via: '제안 버튼 · 끝맺음' }); return true;
    }
    if (short) {
      // 짧은 대답은 문서 · 인텐트로 보내지 않는다 — 「그 외」가 있으면 그리로, 없으면 보기를 다시
      if (edgeFrom(g, w.node, '그 외')) { tr(s, '보기', `짧은 대답 「${text}」 → 그 외`); s.wait = null; await follow(s, w.flow, w.node, '그 외'); return true; }
      tr(s, '보기', `짧은 대답 「${text}」 → 보기 다시`);
      say(s, 'bot', '아래에서 골라 주세요.', { via: '짧은 대답 · 하던 단계로', replies: labels });
      w.m = s.msgs.length - 1; return true;
    }
    return false;
  }
  if (w.type === 'list') {
    const m = s.msgs[w.m];
    if (!m || m.done || !m.items?.length || (m.list && m.list.pick !== 'next')) return false;
    const n = gOf(s, flowById(w.flow)!).nodes.find((x) => x.id === w.node);
    if (!n) return false;
    const spec = listSpec(n.cfg, listColumnsOf);
    const rows = m.items as Record<string, unknown>[];
    // 항목 이름 — 말풍선에 쓸 칸(echoField) 값. 정확 일치 · 품기(맞는 항목이 하나일 때만)
    const names: ChoiceOption[] = rows.map((r) => ({ label: String(r?.[spec.echoField] ?? '') }));
    const texts = rows.map((r) => rowTexts(spec, r));
    // 목록 엔터티의 동의어는 대표값으로 바꿔 견준다(「테헤란로점」 → 「강남점」) — 대표값이 항목 값에 있을 때만
    const heard = bySynonyms(said.text, bot, texts);
    if (heard !== said.text) tr(s, '목록', `동의어를 대표값으로 → 「${heard}」`);
    const found = matchOption(names, heard);
    // 정확히 같은 이름이 여러 줄이면(「판교점」 둘) 첫 줄로 고르지 않고 여러 줄과 맞은 것으로 본다
    const twins = found && found.how !== 'many' ? names.flatMap((x, i) => (flat(x.label) === flat(names[found.index].label) ? [i] : [])) : [];
    const hit: typeof found = twins.length > 1 ? { how: 'many', indexes: twins } : found;
    if (hit && hit.how !== 'many') { tr(s, '목록', `항목 이름 「${names[hit.index].label}」 → ${hit.index + 1}번째`); await pickItem(s, w.m, hit.index, true); return true; }
    if (hit) {
      // 같은 이름이 여러 줄(「오순례」 둘) — 어느 줄인지 말로는 못 고르니 까닭을 말하고 눌러 고르게 한다
      const name = names[hit.indexes[0]].label, same = new Set(hit.indexes.map((i) => names[i].label)).size === 1;
      tr(s, '목록', `항목 이름이 여러 줄과 맞음(${hit.indexes.map((i) => i + 1).join(' · ')}번째)`);
      say(s, 'bot', same ? `「${name}」${iga(name)} 목록에 ${hit.indexes.length}건 있어요. 위 목록에서 맞는 줄을 눌러 골라 주세요.` : `말씀하신 것과 맞는 줄이 ${hit.indexes.length}건이에요. 위 목록에서 맞는 줄을 눌러 골라 주세요.`, { via: '목록 · 여러 줄과 맞음' });
      return true;
    }
    // 그만두는 말 — 목록에는 나가는 출구가 없으니 하던 단계를 멈추고 [처음으로] 안내(「처음으로」는 순서 말 「처음」보다 먼저)
    if (leaveAnswer(text)) {
      const j = leaveWordOption(text, names.map((x) => x.label));
      if (j >= 0) { tr(s, '목록', `그만두는 말 「${text}」 · 항목 이름과 같은 낱말 → ${j + 1}번째`); await pickItem(s, w.m, j, true); return true; }
      return leaveStep(s, w, text);
    }
    const k = hit ? null : ordinal(said.text, names.some((x) => /^\d+$/.test(flat(x.label))));
    if (k != null) {
      const j = ordinalIndex(k, rows.length);
      if (j >= 0) { tr(s, '목록', `순서 말 「${said.text}」 → ${j + 1}번째`); await pickItem(s, w.m, j, true); return true; }
      tr(s, '목록', `순서 말 「${said.text}」 · 항목 ${rows.length}개를 넘음`);
      say(s, 'bot', rangeText(rows.length), { via: '순서 말 · 범위 밖' });
      return true;
    }
    if (short) { tr(s, '목록', `짧은 대답 「${text}」 → 하던 단계로`); resumePending(s); return true; }
    // 목록 내용을 묻는 말(「내 주문에 떡볶이 있어요?」) — 언어 모델이 있으면 화면의 목록 줄만 근거로 답하고 같은 목록에서 이어 고르게 한다.
    // 목록 내용을 묻는 말이 아니면(모델이 빈 답) 지금처럼 새 문의(인텐트 · 문서)로 넘긴다
    const ask = curKnowledge().askList;
    if (ask && isQuestion(text)) {
      const { answer, notes } = await ask(said.text, texts.map((t) => t.filter(Boolean).join(' · ')), fill(s, String((n.cfg as { title?: unknown }).title ?? '목록')));
      notes.forEach((note) => tr(s, '목록', note));
      if (answer) { say(s, 'bot', answer, { via: '목록 질문' }); resumePending(s); return true; }
    }
    // 항목 값의 일부 — 글자 칸 여러 개의 낱말과 견줘 맞는 항목이 하나면 고른다(물음꼴은 새 문의로)
    const byWords = hit || isQuestion(text) ? null : rowsByWords(heard, texts);
    if (byWords?.indexes.length === 1) { const i = byWords.indexes[0]; tr(s, '목록', `항목 낱말 「${byWords.by.join(' · ')}」 → ${i + 1}번째`); await pickItem(s, w.m, i, true); return true; }
    if (byWords?.every) {
      // 같은 낱말이 여러 줄에 똑같이 맞음(같은 이름 두 줄) — 말로는 못 고르니 까닭을 말하고 눌러 고르게 한다
      tr(s, '목록', `항목 낱말 「${byWords.by.join(' · ')}」 · 여러 줄과 맞음(${byWords.indexes.map((i) => i + 1).join(' · ')}번째)`);
      say(s, 'bot', `말씀하신 ${byWords.by.map((x) => `「${x}」`).join(' · ')}${wagwa(byWords.by[byWords.by.length - 1])} 맞는 줄이 ${byWords.indexes.length}건이에요. 위 목록에서 맞는 줄을 눌러 골라 주세요.`, { via: '목록 · 여러 줄과 맞음' });
      return true;
    }
    // 목록에 이은 엔터티의 다른 값(담당 밖 브랜드) — 고를 줄이 없으니 「그 외」 출구가 있으면 그 값을 슬롯에 채워 그리로(물음꼴 제외).
    // 출구가 없으면 지금처럼(같은 시나리오 슬롯 채우기 · 하던 단계로)
    const g = gOf(s, flowById(w.flow)!);
    const outside = !isQuestion(text) && edgeFrom(g, w.node, '그 외') ? outsideList(said.text, bot, texts) : [];
    if (outside.length) {
      const changed = slotConflict(s, bot, w.flow, outside);
      if (changed) { askRestart(s, w, changed, text); return true; }
      tr(s, '목록', `목록에 없는 값 ${outside.map((x) => `@${entityName(bot.entities, x.entity)}=${hideEntity(x.entity, x.value)}`).join(', ')} → 그 외`);
      coFill(s, bot, w.flow, n.id, said.text);
      s.wait = null; await follow(s, w.flow, w.node, '그 외'); return true;
    }
    return false;
  }
  // 입력 폼 — 「그만할게요 · 안 할래요」는 [나가기]를 누른 것과 같다(말풍선은 고객이 한 말 그대로)
  if (w.type === 'form' && exitAnswer(text)) {
    const m = s.msgs[w.m];
    if (m && !m.done && formNodeOf(s, m)) {
      tr(s, '폼', `그만두는 말 「${text}」 → 나가기`);
      noteEvent(s, 'stop', { flow: m.flow!, node: m.node! }, 'leave');
      closeForm(m, 'exit'); s.wait = null; await follow(s, m.flow!, m.node!, '나가기');
      return true;
    }
  }
  // 입력 폼 — 「말로 보내기」가 켜져 있으면 「네 보내 주세요」로 낸다(검사는 [확인]을 누른 것과 같음 — 빈 칸 · 오류가 있으면 폼을 다시 붙인다)
  if (w.type === 'form' && submitAnswer(text)) {
    const m = s.msgs[w.m], n = m && !m.done ? formNodeOf(s, m) : undefined;
    if (n && formSpec(n.cfg).sayToSubmit) {
      const typed = typedForm.get(s);
      // 화면 칸의 지금 값 — [확인]을 누른 것과 같게 이 값으로 바꾼 뒤 검사한다. 없으면(옛 화면) 엔진이 아는 값 — 가림 칸은 가린 모양이라 다시 입력하게 된다
      takeFormInput(m, formSpec(n.cfg).fields, typed ?? { ...m.values });
      tr(s, '폼', `보내기 말 「${text}」 → 제출${typed ? ' · 화면 칸 값과 함께' : ''}`);
      await submitForm(s, w.m);
      if (s.wait?.type === 'form' && s.wait.m === w.m && !s.msgs[w.m].done) {
        say(s, 'bot', '아직 채우지 않았거나 확인이 필요한 칸이 있어요. 확인하고 보내 주세요.', { via: '말로 보내기 · 다시 확인' });
        resumePending(s);
      }
      return true;
    }
  }
  // 입력 폼 — 짧은 대답만 문서로 보내지 않고 하던 단계로(폼 칸 채우기는 4-8-b)
  if (short) { tr(s, '폼', `짧은 대답 「${text}」 → 하던 단계로`); resumePending(s); return true; }
  return false;
}

/** 끝맺는 보기 이름 — 「여기까지 · 끝내기 · 그만하기」 꼴(대답 표시가 없어도 나가는 보기, G-3) */
const closingLabel = (label: string): boolean =>
  /^(?:오늘은|이번엔|이제)?(?:여기까지(?:만)?(?:할게요|할래요|하기|요)?|끝내기|끝낼게요|끝낼래요|끝|마치기|마칠게요|종료(?:하기)?|그만하기|그만할게요)$/.test(flat(label.replace(/[.,!?~…]/g, '')));

/**
 * 그만두는 말의 알맹이 낱말(취소 · 그만 · 나가 · 처음)이 보기 이름에 든 보기 — 하나뿐일 때만 그 자리(G-2). 없거나 여럿이면 -1.
 * 「주문 취소하기 · 그대로 둘게요」 앞의 「취소할게요」 → 「주문 취소하기」
 */
function leaveWordOption(text: string, labels: string[]): number {
  const core = flat(text).match(/취소|그만|나가|나갈|처음/)?.[0];
  if (!core) return -1;
  const word = core === '나갈' ? '나가' : core;
  const hits = labels.flatMap((l, i) => (flat(l).includes(word) ? [i] : []));
  return hits.length === 1 ? hits[0] : -1;
}

/** 그만두는 말로 단계를 멈췄다는 안내의 표시(via) 앞머리 — 대화 결과 판정(conversation.ts outcomeOf)이 이것으로 「그만둠」을 가린다 */
export const LEAVE_VIA = '그만두는 말';
const LEAVE_REPLY = '진행하던 단계를 멈췄어요. 다른 문의를 말씀해 주시거나, 처음부터 하시려면 [처음으로]를 눌러 주세요.';

/** 버튼 · 목록 대기에서 그만두는 말 — 나가는 보기(「아니요 · 그만 · 처음으로」 꼴의 보기)가 있으면 그 보기, 없으면 기다림을 버리고 안내 */
async function leaveStep(s: Session, w: StepWait, text: string): Promise<boolean> {
  if (w.type === 'choice') {
    const n = gOf(s, flowById(w.flow)!).nodes.find((x) => x.id === w.node);
    const options: ChoiceOption[] = (n?.cfg.options || []).filter((o: ChoiceOption) => o && String(o.label ?? '').trim());
    // 「아니오」처럼 대답 표시 없이 거절을 뜻하는 보기 — 짧은 거절이면 그 보기를 고른다
    const out = options.find((o) => leaveAnswer(o.label) || closingLabel(o.label) || (shortAnswer(text) === 'no' && /^아니|^아뇨/.test(flat(o.label))));
    if (out) { tr(s, '보기', `그만두는 말 「${text}」 → 나가는 보기 ${out.label}`); await choose(s, out.label, true); return true; }
  }
  if (w.type === 'list' && edgeFrom(gOf(s, flowById(w.flow)!), w.node, '그만둠')) {
    // 봇이 둔 「그만둠」 출구 — 하던 흐름 안에서 이어 간다(봇이 그 출구에서 자기 변수를 비운다). 모듈 자리(stack)는 그대로 둔다
    tr(s, '목록', `그만두는 말 「${text}」 → 그만둠`);
    const m = s.msgs[w.m];
    if (m && m.who === 'list') { m.done = true; m.abandoned = true; }
    noteEvent(s, 'stop', w, 'leave');
    s.wait = null; await follow(s, w.flow, w.node, '그만둠'); return true;
  }
  tr(s, w.type === 'list' ? '목록' : '보기', `그만두는 말 「${text}」 → 나가는 길이 없어 하던 단계를 멈춤`);
  abandon(s, '그만두는 말로 멈춤');
  say(s, 'bot', LEAVE_REPLY, { via: `${LEAVE_VIA} · 하던 단계 멈춤` });
  return true;
}

/**
 * 같은 시나리오의 인텐트로 나뉜 말로 하던 질문에 답한다(명세 9-3). 기다리는 버튼의 저장 이름(saveTo)과 같은 이름의 슬롯이 있고,
 * 이번 말에서 그 슬롯의 엔터티 값을 뽑았고, 그 값이 보기 이름 · 보기에 이은 엔터티 값과 하나로 맞으면 그 보기를 고른다.
 * 같은 시나리오 = 기다리는 흐름 · 모듈을 부른 바깥 흐름 · 인사 메뉴로 넘어오기 전 시나리오(s.from) 중 하나. 답이 안 되면 거짓 — 지금처럼 처리한다
 */
async function answerBySlot(s: Session, w: NonNullable<Session['wait']>, c: Extract<Classified, { kind: 'intent' }>, text: string): Promise<boolean> {
  if ((w.type !== 'choice' && w.type !== 'form') || !c.flow) return false;
  const outer = flowById(s.stack[0]?.flow ?? w.flow);
  if (w.flow !== c.flow.id && outer?.id !== c.flow.id && s.from !== c.flow.id) return false;
  // 폼은 흐름 안(또는 모듈을 부른 바깥 흐름)의 것만 — 인사 메뉴로 넘어온 시나리오(s.from)는 지금처럼 다시 돌려 그 시나리오가 말을 읽게 둔다
  if (w.type === 'form') return s.from !== c.flow.id && fillFormBySlot(s, w, c, text);
  const n = gOf(s, flowById(w.flow)!).nodes.find((x) => x.id === w.node);
  const saveTo = String(n?.cfg.saveTo ?? '');
  const slot = saveTo ? c.it.slots.find((x) => x.name === saveTo) : undefined;
  if (!n || !slot) return false;
  const options: ChoiceOption[] = (n.cfg.options || []).filter((o: ChoiceOption) => o && String(o.label ?? '').trim());
  const hits = new Map<number, string>();
  for (const g of c.ents.filter((x) => x.entity === slot.entity)) {
    options.forEach((o, i) => { if (flat(o.label) === flat(g.value) || (o.entity?.id === g.entity && o.entity.value === g.value)) hits.set(i, g.value); });
  }
  if (hits.size !== 1) return false;
  const [[index, value]] = [...hits];
  tr(s, '나누기', `「${text}」 → 같은 시나리오 #${c.intent} → 슬롯 ${saveTo}=${value} → 보기 「${options[index].label}」`);
  fillSlots(s, c.it, c.ents, true);
  coFill(s, curBot(), w.flow, n.id, without(text, c.ents.filter((g) => g.entity === slot.entity && g.value === value).map((g) => g.text)));
  await choose(s, options[index].label, true);
  return true;
}

/**
 * 시작 말로 목록 항목 미리 고르기 — 말풍선 칸 값을 말이 통째로 품거나, 낱말이 맞는 항목이 하나일 때. 항목이 하나뿐인 목록은 고르지 않는다
 * (검색 결과가 하나일 때 그 목록을 보지도 못하고 지나가지 않게)
 */
function openerRow(spec: ListSpec, rows: Record<string, unknown>[], opener: string, trigger: Set<string>): { index: number; by: string } | { many: number[]; name: string; words: string[] } | null {
  if (rows.length < 2) return null;
  const said = tidy(opener).text;
  const names = rows.map((r) => ({ label: String(r?.[spec.echoField] ?? '') }));
  const hit = matchOption(names, said);
  if (hit && hit.how !== 'many') {
    // 정확히 같은 이름이 여러 줄이면(「판교점」 둘) 첫 줄로 고르지 않는다
    const twins = names.flatMap((x, i) => (flat(x.label) === flat(names[hit.index].label) ? [i] : []));
    return twins.length > 1 ? { many: twins, name: names[hit.index].label, words: [] } : { index: hit.index, by: hit.by };
  }
  if (hit) {
    const same = new Set(hit.indexes.map((i) => flat(names[i].label))).size === 1;
    return { many: hit.indexes, name: same ? names[hit.indexes[0]].label : '', words: [] };
  }
  // 낱말로 고를 때는 시나리오를 시작한 인텐트의 낱말(「실적 조회」의 「실적」)을 빼고 본다 — 그 낱말은 시나리오를 고르는 데 쓰였다
  const w = rowsByWords(said, rows.map((r) => rowTexts(spec, r)), trigger);
  if (!w) return null;
  // 맞는 낱말이 가장 많은 줄이 하나일 때만 고른다 — 여럿이면(「치킨」 주문 둘) 고르지 않고 후보로 묻는다
  return w.indexes.length === 1 ? { index: w.indexes[0], by: w.by.join(' · ') } : { many: w.indexes, name: '', words: w.by };
}

/**
 * 흐름을 시작한 인텐트의 흔한 낱말 — 시작 말로 목록을 미리 고를 때 이 낱말은 줄을 가르는 데 쓰지 않는다.
 * 인텐트 이름의 낱말과, 예문 절반 이상(두 개 이상)에 나오는 낱말만 뺀다. 한두 예문에만 든 낱말(「구글」 · 「앱」)은 줄을 가르는 말일 수 있어 남긴다.
 */
function triggerWords(flowId: string): Set<string> {
  const f = flowById(flowId), name = f ? startIntent(f) : '';
  const it = name ? curBot().intents.find((i) => i.name === name) : undefined;
  if (!it) return new Set();
  const examples = it.examples.map((e) => new Set(saidWords(typeof e === 'string' ? e : e.text)));
  const need = Math.max(2, Math.ceil(examples.length / 2));
  const count = new Map<string, number>();
  for (const ws of examples) for (const w of ws) count.set(w, (count.get(w) ?? 0) + 1);
  return new Set([...saidWords(it.name), ...[...count].filter(([, n]) => n >= need).map(([w]) => w)]);
}

/** 값이 처음 말에서 왔는가 — 처음 말 그대로(sys_utterance)이거나 처음 말 안의 낱말(슬롯 값 「치킨」). 두 글자 이상만 본다(동의어로 바뀐 슬롯 값은 부르는 쪽이 엔터티 대표값으로 본다) */
function fromOpener(value: string, opener: string): boolean {
  const v = flat(value), o = flat(opener);
  return v.length >= 2 && !!o && (o.includes(v) || v.includes(o));
}

/** 목록 항목을 말로 고를 때 견줄 값 — 이미지 · 링크를 뺀 칸과 코드 값을 바꾼 글자({칸}_label) */
function rowTexts(spec: ListSpec, row: Record<string, unknown>): string[] {
  const keys = spec.fields.filter((f) => f.type !== 'image' && f.type !== 'link').flatMap((f) => [f.key, `${f.key}_label`]);
  return [...new Set([spec.echoField, ...keys])].map((k) => row?.[k]).filter((v): v is string | number => typeof v === 'string' || typeof v === 'number').map(String);
}

/** 말 속 목록 엔터티 낱말(동의어)을 대표값으로 바꾼다 — 대표값이 어느 항목 값에든 들어 있을 때만, 아니면 말 그대로 */
function bySynonyms(said: string, bot: Bot, texts: string[][]): string {
  const all = texts.flat().map(flat);
  const ents = extractEntities(said, bot.entities).filter((g) => bot.entities.find((x) => x.id === g.entity)?.type === 'list' && flat(g.text) !== flat(g.value) && all.some((t) => t.includes(flat(g.value))));
  let out = said;
  for (const g of [...ents].sort((a, b) => b.s - a.s)) out = out.slice(0, g.s) + g.value + out.slice(g.e);
  return out;
}

/**
 * 말에서 뽑은 목록 엔터티 값 가운데 목록의 어느 줄에도 없는 것 — 그 엔터티가 목록과 이어진 때만(대표값 하나라도 어느 줄 값에 들어 있음).
 * 「클린하우스」(브랜드 엔터티의 값, 담당 브랜드 목록에 없음)
 */
function outsideList(said: string, bot: Bot, texts: string[][]): Found[] {
  const all = texts.flat().map(flat);
  const inList = (v: string) => all.some((t) => t.includes(flat(v)));
  return extractEntities(said, bot.entities).filter((g) => {
    const e = bot.entities.find((x) => x.id === g.entity);
    return e?.type === 'list' && !inList(g.value) && (e.values ?? []).some((v) => inList(v.value));
  });
}

/** 버튼 선택 노드의 보기(이름이 빈 것은 뺌) */
const optionsOf = (n: GNode): ChoiceOption[] => (Array.isArray(n.cfg.options) ? n.cfg.options : []).filter((o: ChoiceOption) => o && String(o.label ?? '').trim());

/**
 * 변수 값을 보기 하나로 바꾼다 — 정확 일치 · 동의어 · 엔터티 값만(순서 말 · 유사도는 쓰지 않음). 슬롯은 엔터티 대표값을 넣으므로
 * 엔터티를 이은 보기는 그 대표값과 같으면 맞다. 보기 하나로 안 바뀌면 null
 */
function optionOfValue(options: ChoiceOption[], value: string): number | null {
  const v = String(value).trim();
  if (!v) return null;
  const ents: Found[] = options.filter((o) => o.entity && flat(o.entity.value) === flat(v)).map((o) => ({ s: 0, e: v.length, entity: o.entity!.id, value: o.entity!.value, text: v }));
  const hit = matchOption(options, v, ents);
  return hit && hit.how !== 'many' ? hit.index : null;
}

/**
 * 값이 있으면 건너뛰기(skipIfSet) — 저장할 변수에 이미 값이 있고 그 값이 보기 하나로 바뀌면 묻지 않고 그 보기의 출구 이름을 돌려준다.
 * 변수는 보기 이름으로 맞추고 확인 문구(skipText, 비면 「「L」으로 진행할게요.」)를 말한다. sys_ 변수 · 가린 값은 대상이 아니다(가린 값은 보기와 맞을 일이 없다)
 */
function skipBySet(s: Session, n: GNode): string | null {
  const saveTo = String(n.cfg.saveTo ?? '');
  if (!n.cfg.skipIfSet || !saveTo || saveTo.startsWith('sys_')) return null;
  const held = s.vars[saveTo];
  const v = typeof held === 'string' || typeof held === 'number' ? String(held).trim() : '';
  if (!v) return null;
  const options = optionsOf(n), i = optionOfValue(options, v);
  if (i === null) { tr(s, '건너뛰기', `건너뛰지 않음 · 값 「${v}」${iga(v)} 보기에 없음`); return null; }
  const label = options[i].label;
  s.vars[saveTo] = label;
  const custom = String(n.cfg.skipText ?? '').trim();
  say(s, 'bot', custom ? fill(s, custom) : `「${label}」${euro(label)} 진행할게요.`, { via: `건너뛰기 · ${saveTo}=${label}` });
  tr(s, '건너뛰기', `${saveTo}=${label} → 묻지 않음`);
  return label;
}

/** 말에서 쓴 글자 자리를 지운 나머지 — 함께 채우기가 이미 쓴 말로 다른 노드를 채우지 않게 */
function without(text: string, used: string[]): string {
  let t = text;
  for (const u of used) { const k = String(u).trim(); if (k) { const at = t.toLowerCase().indexOf(k.toLowerCase()); if (at >= 0) t = t.slice(0, at) + ' ' + t.slice(at + k.length); } }
  return t.replace(/\s+/g, ' ').trim();
}

/**
 * 함께 채우기 — 한 노드에서 규칙으로 고른 뒤 남은 말로 같은 흐름의 다른 버튼 선택 노드(값이 있으면 건너뛰기가 켜져 있고 변수가 빈 것)를 채운다.
 * 동의어 · 엔터티로 보기 하나가 맞을 때만, 이미 값이 있는 변수는 덮어쓰지 않는다. 흐름이 그 노드에 닿으면 건너뛰기로 지나간다
 */
function coFill(s: Session, bot: Bot, flowId: string, from: string, rest: string) {
  if (!rest) return;
  const f = flowById(flowId); if (!f) return;
  const ents = extractEntities(rest, bot.entities);
  for (const n of gOf(s, f).nodes) {
    if (n.id === from || n.type !== 'choice' || !n.cfg.skipIfSet) continue;
    const saveTo = String(n.cfg.saveTo ?? '');
    if (!saveTo || saveTo.startsWith('sys_') || String(s.vars[saveTo] ?? '').trim()) continue;
    const options = optionsOf(n), hit = matchOption(options, rest, ents);
    if (!hit || hit.how === 'many') continue;
    s.vars[saveTo] = options[hit.index].label;
    tr(s, '함께 채움', `${saveTo}=${options[hit.index].label}(${n.title}) · 같은 말에서`);
  }
  // 하던 시나리오(모듈을 부른 바깥 흐름 · 인사 메뉴로 넘어오기 전 시나리오 · 지금 흐름)의 시작 인텐트 슬롯도 남은 말로 채운다(이미 값이 있는 변수는 그대로).
  // 「국내 매출 뷰티 월 2천만 원」에서 「국내」를 고른 뒤 목표 · 업종 · 예산을 버리지 않게
  const outer = flowById(s.stack[0]?.flow ?? s.from ?? flowId);
  const it = outer && bot.intents.find((i) => i.name === startIntent(outer));
  if (it?.slots.length) fillSlots(s, it, ents, true);
}

/**
 * 하던 시나리오(맨 바깥 · 인사 메뉴로 넘어오기 전 · 지금 흐름)의 시작 인텐트 슬롯 가운데 이미 값이 있는데 이번 말의 값과 다른 것.
 * 없으면 null — 빈 슬롯을 채우는 것은 충돌이 아니다
 */
function slotConflict(s: Session, bot: Bot, flowId: string, ents: Found[]): { flow: Flow; intent: string; shown: string[] } | null {
  const outer = flowById(s.stack[0]?.flow ?? s.from ?? flowId);
  const it = outer && bot.intents.find((i) => i.name === startIntent(outer));
  if (!outer || !it?.slots.length) return null;
  const shown = ents.filter((g) => {
    const slot = it.slots.find((sl) => sl.entity === g.entity);
    const cur = slot ? String(s.vars[slot.name] ?? '').trim() : '';
    return cur !== '' && cur !== hideEntity(g.entity, g.value);
  }).map((g) => hideEntity(g.entity, g.value));
  return shown.length ? { flow: outer, intent: it.name, shown } : null;
}

/** 하던 시나리오를 새 조건으로 처음부터 다시 볼지 묻는다 — 네면 그 인텐트 슬롯을 비우고 이번 말로 다시 시작한다 */
function askRestart(s: Session, w: StepWait, c: { flow: Flow; intent: string; shown: string[] }, text: string) {
  const last = c.shown[c.shown.length - 1];
  say(s, 'bot', `${c.shown.map((x) => `「${x}」`).join(' · ')}${euro(last)} 「${shownName(c.flow)}」${eulreul(shownName(c.flow))} 처음부터 다시 볼까요?`, { via: `되물음 · 같은 시나리오 새 조건 #${c.intent}`, replies: RESTART_REPLIES });
  s.wait = { type: 'confirm', intent: c.intent, text, m: s.msgs.length - 1, from: w, go: c.flow.id, restart: true };
}

/** 상담사 연결 안내 — 노드 문구 → 봇 설정의 상담사 연결 문구 → 일반 문구 차례(고칠목록 E-7) */
export const HANDOFF_DEFAULT = '상담사에게 연결할게요. 잠시만 기다려 주세요.';
const handoffText = (message: unknown): string => String(message ?? '').trim() || curBot().handoff?.message.trim() || HANDOFF_DEFAULT;

/** 고객에게 보이는 흐름 이름 — 고객용 이름이 있으면 그것, 없으면 시나리오 이름(옛 봇은 그대로) */
export const shownName = (f: Flow): string => f.customerName?.trim() || f.name;

/**
 * 기다리는 보기와 유사도로 맞는 짧은 대답(물음꼴 아님 · 다듬은 말 10자 이하) — 다른 시나리오의 확신보다 먼저 받아들인다(고칠목록 E-1).
 * 짧은 말은 인텐트 예시와 우연히 겹치기 쉬워, 버튼에 대한 답을 다른 시나리오의 시작으로 잘못 잡지 않게 한다. 상담사 요청은 그대로 가로챈다
 */
const shortReply = (text: string): boolean => { const f = flat(tidy(text).text); return f.length > 0 && f.length <= 10 && !isQuestion(text); };

/** 버튼 보기 유사도(4단계) — 바로 고를 보기 또는 되물을 보기. 없거나 꺼졌으면 null(실행 기록에 이유를 남긴다) */
async function bySimilarity(s: Session, w: StepWait, text: string): Promise<{ pick: string | null; ask: string[] } | null> {
  const n = gOf(s, flowById(w.flow)!).nodes.find((x) => x.id === w.node);
  if (!n) return null;
  const kn = curKnowledge();
  if (!kn.matchChoice) { tr(s, '보기', '유사도 꺼짐 · 임베딩이 Ollama 가 아님'); return null; }
  const options = optionsOf(n).map((o) => ({ label: o.label, texts: optionTexts(o) }));
  const said = tidy(text).text;
  if (!options.length || !said) return null;
  const r = await kn.matchChoice(said, options);
  r.notes.forEach((x) => tr(s, '보기', x));
  return r.pick || r.ask.length ? { pick: r.pick, ask: r.ask } : null;
}


/**
 * 입력 폼을 기다리는 중 같은 시나리오의 인텐트로 나뉜 말 — 슬롯 이름과 같은 키의 빈 항목을 채워 폼을 맨 아래로 다시 붙인다(명세 9-5).
 * 보이는 항목 · 지금 단계부터의 항목만, API 로 불러오는 항목은 빼고, 값 검사는 미리 채움(prefilled)과 같다. 제출은 고객이 한다.
 * 채운 칸이 없으면 거짓 — 지금처럼(문서 답 → 「이어서 입력해 주세요」) 처리한다
 */
function fillFormBySlot(s: Session, w: NonNullable<Session['wait']>, c: Extract<Classified, { kind: 'intent' }>, text: string, via = `같은 시나리오 #${c.intent}`): boolean {
  const m = s.msgs[w.m], n = m && formNodeOf(s, m);
  if (!m || m.who !== 'form' || m.done || !n) return false;
  const spec = formSpec(n.cfg), at = stepOfKeys(spec), step = m.step ?? 0;
  const said: Record<string, string> = {};
  for (const slot of c.it.slots) {
    const g = c.ents.find((x) => x.entity === slot.entity);
    if (g) said[slot.name] = hideEntity(g.entity, g.value);
  }
  const values = (m.values ??= {}) as Record<string, string>;
  const open = spec.fields.filter((f) => SAY_FILL_TYPES.includes(f.type) && !f.source && said[f.key] !== undefined
    && (!String(values[f.key] ?? '').trim() || (m.pre?.[f.key] !== undefined && values[f.key] === m.pre[f.key] && said[f.key] !== m.pre[f.key]))
    && (at.get(f.key) ?? 0) >= step && fieldVisible(f, values, s));
  const { values: got } = prefilled(open, said);
  const keys = Object.keys(got);
  // 가림 칸(원본 보관 꺼짐)은 말로 채우지 않는다(F-4c) — 대화 상태에 원문을 남기지 않아 채워도 가린 모양만 남고 제출 때 다시 입력하게 된다. 직접 넣으라고 알린다
  const direct = open.filter((f) => f.mask && !f.keepRaw);
  if (!keys.length && !direct.length) return false;
  keys.forEach((k) => { values[k] = got[k]; });
  const hid = (k: string) => { const f = open.find((x) => x.key === k); return !!(f?.echoHide || f?.mask); };
  tr(s, '나누기', `「${text}」 → ${via} → 폼 칸 ${[...keys.map((k) => `${k}=${hid(k) ? ECHO_HIDDEN : got[k]}`), ...direct.map((f) => `${f.key}(가림 칸 · 직접 입력)`)].join(', ')}`);
  fillSlots(s, c.it, c.ents, true);
  const names = direct.map((f) => f.label || f.key), lastName = names.at(-1) ?? '';
  const askDirect = names.length ? `${names.join(' · ')}${eunneun(lastName)} 가려서 다루는 칸이라 칸에 직접 넣어 주세요.` : '';
  if (!keys.length) {
    s.msgs.splice(w.m, 1);
    say(s, 'bot', `말씀하신 ${askDirect}`, { via: '폼 칸 · 가림 칸 직접 입력' });
    s.msgs.push(m);
    w.m = s.msgs.length - 1;
    return true;
  }
  // 고르는 항목은 저장값 대신 보기 표시명으로 말한다. 말풍선에서 가림 · 마스킹 칸은 값 대신 칸 이름만(「휴대폰 뒤 4자리」)
  const parts = keys.map((k) => {
    const f = open.find((x) => x.key === k)!;
    if (f.echoHide || f.mask) return { text: f.label || k, hidden: true };
    const v = PICK_TYPES.includes(f.type) ? choicesFor(f, values).find((x) => x.value === got[k])?.label ?? got[k] : got[k];
    return { text: `「${v}」`, hidden: false };
  });
  const last = parts[parts.length - 1].text.replace(/[「」]/g, '');
  const listed = `${parts.map((p) => p.text).join(' · ')}${eulreul(last)}`;
  s.msgs.splice(w.m, 1);
  say(s, 'bot', `${parts.every((p) => p.hidden) ? listed : `말씀하신 ${listed}`} 채웠어요. ${askDirect ? `${askDirect} ` : ''}확인하고 보내 주세요.`, { via: '폼 칸 채움' });
  s.msgs.push(m);
  w.m = s.msgs.length - 1;
  return true;
}

/**
 * 폼 대기 중 다른 흐름의 인텐트로 나뉜 말(E-1d) — 열린 폼이 있는 흐름(모듈이면 부른 바깥 흐름까지)의 시작 인텐트 슬롯으로 다시 읽어
 * 빈 칸을 채운다. 엔터티를 뺀 나머지 말에 다른 내용이 없고 물음꼴이 아닐 때만(「CC2041 1234」). 같은 시나리오 인텐트는 answerBySlot 이 맡는다
 */
function fillFormByOwnSlots(s: Session, bot: Bot, w: StepWait, c: Extract<Classified, { kind: 'intent' }>, text: string): boolean {
  if (!c.ents.length || isQuestion(text) || tokens(text, bot.entities).length) return false;
  const own = [...new Set([w.flow, s.stack[0]?.flow].filter((id): id is string => !!id))];
  if (own.includes(c.flow?.id ?? '')) return false;
  for (const id of own) {
    const f = flowById(id), it = f && bot.intents.find((x) => x.name === startIntent(f));
    if (it?.slots.length && fillFormBySlot(s, w, { ...c, intent: it.name, it }, text, `#${c.intent}(다른 흐름) · 칸 값만 → 하던 폼 「${f!.name}」`)) return true;
  }
  return false;
}

// 말과 함께 온 화면 폼 칸의 지금 값(E-4b) — 「말로 보내기」로 낼 때만 쓴다. 대화 상태에는 넣지 않고 이번 말 동안만 든다
const typedForm = new WeakMap<Session, Record<string, string>>();

/**
 * 고객의 말. formValues 는 열린 폼 칸에 친 지금 값(form 입력과 같은 모양)이다 — 말로 보내기가 켜진 폼을 「네 보내 주세요」로 낼 때
 * [확인]처럼 이 값으로 검사 · 제출한다. 그 밖에는 버린다. 없으면(옛 화면) 엔진이 아는 값으로 낸다
 */
export async function userText(s: Session, raw: string, formValues?: Record<string, string>) {
  delete s.missNext; // 지난 턴의 「근거 없음」 표시가 새 말에 붙지 않게
  if (!formValues) { await saidText(s, raw); return; }
  typedForm.set(s, formValues);
  try { await saidText(s, raw); } finally { typedForm.delete(s); }
}

async function saidText(s: Session, raw: string) {
  const text = String(raw).trim(); if (!text) return;
  say(s, 'me', echoMasked(text, curBot().entities));
  s.vars.sys_utterance = text;
  delete s.vars.sys_doc_query; // 지난 입력에서 다시 쓴 검색어는 버린다
  const bot = curBot();
  let w = s.wait;
  // 흐름 전환 확인에 답 대신 한 물음(「○○ 마진 얼마야?」) — 목록 항목 이름이 들어 있어도 고르지 않고 질문으로 본다(E-1c)
  let askedOverSwitch = false;
  if (w && w.type === 'confirm' && w.pick && w.from) {
    // 보기 되묻기에 대한 답 — 맞다 · 후보 보기 → 그 보기, 아니다 → 보기 전체 다시. 다른 말이면 버튼 대기로 돌아가 처음부터 다시 본다
    const from = w.from, pick = w.pick, first = w.text;
    const yes = pick.length === 1 && (text === CONFIRM_REPLIES[0] || confirmAnswer(text) === 'yes');
    const named = pick.find((l) => flat(l) === flat(tidy(text).text));
    const no = text === CONFIRM_REPLIES[1] || text === PICK_NONE || (!named && confirmAnswer(text) === 'no');
    s.wait = from;
    if (yes || named) {
      const label = named ?? pick[0];
      tr(s, '되물음', `보기 「${label}」${eulreul(label)} 고름`);
      coFill(s, bot, from.flow, from.node, first); // 되묻기를 거쳐도 처음 한 말로 함께 채운다
      await choose(s, label, true); return;
    }
    if (no) {
      tr(s, '되물음', '보기 되묻기에 아니라고 답함 → 보기 다시');
      const m = s.msgs[from.m];
      say(s, 'bot', '아래에서 골라 주세요.', { via: '하던 단계로', replies: m?.replies });
      from.m = s.msgs.length - 1; return;
    }
    tr(s, '되물음', '답 대신 다른 말을 함 → 버튼 대기에서 다시 봄');
    w = from;
  } else if (w && w.type === 'confirm' && w.from) {
    // 「하던 것을 그만두고 넘어갈까요?」에 대한 답 — 넘어가면 하던 단계를 접고, 아니면 하던 단계로 돌아온다
    const from = w.from, answer = text === SWITCH_REPLIES[0] || text === RESTART_REPLIES[0] ? 'yes' : text === SWITCH_REPLIES[1] ? 'no' : confirmAnswer(text);
    s.wait = from;
    if (answer === 'yes') { await switchFlow(s, bot, w); return; }
    if (answer === 'no') { tr(s, '되물음', '하던 것을 이어 감'); resumePending(s); return; }
    tr(s, '되물음', '답 대신 다른 말을 함 → 하던 단계에서 다시 봄');
    w = from;
    askedOverSwitch = from.type === 'list' && isQuestion(text);
  } else if (w && w.type === 'confirm') {
    const answer = confirmAnswer(text);
    if (answer) { await answerConfirm(s, bot, w, answer === 'yes'); return; }
    tr(s, '되물음', '답 대신 다른 말을 함 → 새 문의로 처리');
    s.wait = null; w = null;
  }
  // 버튼 · 목록을 기다리는 중이면 먼저 규칙으로 고른다(다듬기 · 정확 일치 · 동의어 · 엔터티 · 대답 말 · 순서 말). 짧은 대답은 문서로 보내지 않는다
  if (w && !askedOverSwitch && await pickByRule(s, bot, w, text)) return;
  if (askedOverSwitch) tr(s, '목록', '전환 확인 중 물음꼴 → 항목 고르기 대신 질문으로 봄');
  // 제안만(4-9) — 규칙으로 못 고르면 유사도 바로 고르기 구간만 보고(보기 되묻기 없음), 아니면 기다림을 버리고 새 문의로
  if (w && w.type === 'choice' && isSuggest(s, w)) {
    if (!isQuestion(text)) {
      const sim = await bySimilarity(s, w, text);
      if (sim?.pick) {
        const q = await classify(text, bot, { docs: false });
        if (!(q.kind === 'handoff' || (q.kind === 'intent' && q.band === 'ok' && q.flow && !shortReply(text)))) {
          tr(s, '보기', `유사도 → ${sim.pick}`);
          coFill(s, bot, w.flow, w.node, text);
          await choose(s, sim.pick, true); return;
        }
        tr(s, '보기', '유사도보다 가로채기가 먼저(상담사 · 시나리오 확신)');
      }
    }
    tr(s, '보기', '제안 버튼 · 못 고름 → 새 문의로(기다림 버림)');
    dropSuggest(s); w = null;
  }
  // 시작 인사의 메뉴에서 기다리는 것은 「시나리오 중간」으로 보지 않는다 — 거기서 한 말은 새 문의다.
  // 단 다른 시나리오에서 인사 메뉴로 넘어온 것이면(s.from) 하던 시나리오의 중간이다
  const midScenario = !!w && (flowById(w.flow)?.kind !== '시작' || !!s.from);
  // 4단계 유사도 — 규칙으로 못 고른 버튼 대기의 말(물음꼴 제외)을 보기 글과 견준다. 가로채기(상담사 · 시나리오 확신)는 문서를 찾지 않고 먼저 본다
  if (w && w.type === 'choice' && !isQuestion(text)) {
    const sim = await bySimilarity(s, w, text);
    if (sim) {
      const q = await classify(text, bot, { docs: false });
      // 고를 보기가 정해진 짧은 대답은 다른 시나리오의 확신보다 먼저(E-1)
      const shortPick = !!sim.pick && shortReply(text);
      if (!(q.kind === 'handoff' || (q.kind === 'intent' && q.band === 'ok' && q.flow && !shortPick))) {
        if (q.kind === 'intent' && q.flow && !shortPick && await answerBySlot(s, w, q, text)) return;
        if (sim.pick) {
          tr(s, '보기', `유사도 → ${sim.pick}`);
          coFill(s, bot, w.flow, w.node, text);
          await choose(s, sim.pick, true); return;
        }
        tr(s, '보기', `유사도 되묻기 구간 → ${sim.ask.join(' · ')}`);
        askPick(s, w, sim.ask, text); return;
      }
      tr(s, '보기', '유사도보다 가로채기가 먼저(상담사 · 시나리오 확신)');
    }
  }
  // 이어지는 질문이면 문서를 찾을 검색어를 다시 쓴다 — 이번 입력 동안 문서 검색 노드도 이 검색어를 쓴다
  // 개인 정보만 든 말(「제 번호는 010-… 이에요」) — 기다리는 단계가 없고 확신으로 시작할 시나리오도 없으면 문서로 답하지 않고 할 일을 묻는다(F-4f)
  if (!w && await privateOnly(s, bot, text)) return;
  const docQuery = await followUpQuery(s, text);
  if (docQuery !== text) s.vars.sys_doc_query = docQuery;
  // 시나리오 중간에는 언어 모델의 인텐트 보조를 쓰지 않는다(하던 일을 짐작으로 바꾸지 않는다)
  let c = await classify(text, bot, { assist: !midScenario, docQuery, lift: !midScenario });
  // 같은 시나리오의 인텐트로 나뉜 말이 기다리던 질문의 답(슬롯 값)을 담고 있으면 그 답으로 넘어간다(명세 9-3 · 확신 · 되묻기 구간 모두)
  if (w && c.kind === 'intent' && c.flow && !c.label.includes('언어 모델 보조') && await answerBySlot(s, w, c, text)) return;
  // 폼 대기 중 칸 값만 든 말이 같은 슬롯을 가진 다른 흐름 인텐트로 나뉨 — 흐름 전환을 묻지 않고 하던 폼 칸을 채운다(E-1d)
  if (w && w.type === 'form' && c.kind === 'intent' && c.flow && fillFormByOwnSlots(s, bot, w, c, text)) return;
  // 거절 · 범위 밖 인텐트(거절 표시 · 흐름 없이 답만 있음) — 「혹시 ○○을 도와드릴까요?」로 되묻지 않고 거절 답을 바로 준다(고칠목록 E-2)
  // 실행 기록은 나누기 줄(되묻기 구간) 다음에 남긴다(H-b)
  // 단, 그 거절 인텐트에만 있는 낱말(법률 · 세무 · 변호사 …)이 말에 있을 때만 — 다른 인텐트에도 있는 낱말(「상담」)만 겹친 말은
  // 그 거절 인텐트를 빼고 다시 나눈다(되묻기 후보로도 앞세우지 않는다)
  const refuseOnly = (it: Intent) => !!it.refuse && !!it.answer && !bot.flows.some((f) => f.kind === '일반' && f.active && startIntent(f) === it.name);
  // 낱말 견주기는 오타를 고친 말로 한다(typo.ts) — 「새무 문의요」의 「새무」도 거절 인텐트에만 있는 낱말로 본다
  const fixedText = fixTypos(text, bot).text;
  if (c.kind === 'intent' && c.band === 'ask' && refuseOnly(c.it) && !refuseOnlyWords(fixedText, bot, c.it).length) {
    const skipped = bot.intents.filter((it) => refuseOnly(it) && !refuseOnlyWords(fixedText, bot, it).length);
    const note = `거절 인텐트 ${skipped.map((it) => `#${it.name}`).join(' · ')} — 다른 인텐트에도 있는 낱말만 겹쳐 빼고 다시 나눔`;
    const again = await classify(text, { ...bot, intents: bot.intents.filter((it) => !skipped.includes(it)) }, { assist: !midScenario, docQuery, lift: !midScenario });
    c = { ...again, notes: [note, ...(again.notes ?? [])] };
  }
  const refused = c.kind === 'intent' && c.band === 'ask' && refuseOnly(c.it) && !c.flow ? c.intent : '';
  if (refused && c.kind === 'intent') c = { ...c, band: 'ok' };
  if (c.kind === 'intent') {
    const noWay = !c.flow && !c.it.answer;
    if (noWay || (c.band === 'ask' && midScenario)) {
      const { reply: d, notes, limited } = await curKnowledge().find(docQuery);
      notes.forEach((note) => tr(s, '검색', note));
      c = d ? { kind: 'doc', doc: d, conf: c.conf, ents: c.ents, label: '문서 · ' + d.label }
        : { kind: 'none', conf: c.conf, near: c.intent, ents: c.ents, limited, label: limited ? '근거 있음 · 언어 모델 상한' : noWay ? `근거 없음 · #${c.intent} 에 연결된 시나리오 · 간편 답변이 없음` : '근거 없음' };
    }
  }
  (c.notes || []).forEach((note) => tr(s, '검색', note));
  tr(s, '나누기', `「${text}」 → ${c.label}`);
  if (refused) tr(s, '나누기', `거절 인텐트 #${refused} · 되묻지 않고 바로 답함`);
  if (c.ents.length) tr(s, '엔터티', c.ents.map((g) => `@${entityName(bot.entities, g.entity)}=${hideEntity(g.entity, g.value)}`).join(', '));
  // 「그 외 먼저」 — 버튼에서 못 고른 말이 물음꼴이 아니면 문서 · 인텐트 되묻기 대신 「그 외」 출구로. 상담사 · 다른 시나리오 확신은 가로챈다
  if (w && w.type === 'choice' && c.kind !== 'handoff' && !(c.kind === 'intent' && c.band !== 'ask' && c.flow)) {
    const g = gOf(s, flowById(w.flow)!), n = g.nodes.find((x) => x.id === w.node);
    if (n?.cfg.elseFirst && !isQuestion(text) && edgeFrom(g, w.node, '그 외')) {
      tr(s, '보기', '못 고름 · 물음꼴 아님 → 그 외 먼저');
      s.wait = null; await follow(s, w.flow, w.node, '그 외'); return;
    }
  }
  if (c.kind === 'intent' && c.band === 'ask') {
    // 고객에게는 관리용 인텐트 이름 대신 시나리오의 고객용 이름을 보여 준다(「주문 문제 도움」을 도와드릴까요 → 「주문 확인」을 도와드릴까요)
    const asked = c.flow ? shownName(c.flow) : c.intent;
    say(s, 'bot', `혹시 「${asked}」${eulreul(asked)} 도와드릴까요?`, { via: `되물음 · 확신도 ${c.conf.toFixed(2)}`, replies: CONFIRM_REPLIES });
    s.wait = { type: 'confirm', intent: c.intent, text, m: s.msgs.length - 1 }; return;
  }
  // 하던 시나리오와 같은 시나리오의 말이면 슬롯은 아래(같은 시나리오 처리)에서 채운다 — 하던 조건을 말없이 덮어쓰지 않게
  const sameHere = !!w && c.kind === 'intent' && !!c.flow && !(s.from === c.flow.id && w.flow !== c.flow.id)
    && (w.flow === c.flow.id || flowById(s.stack[0]?.flow ?? s.from ?? w.flow)?.id === c.flow.id);
  if (c.kind === 'intent' && !sameHere) fillSlots(s, c.it, c.ents);
  if (c.kind === 'intent' && !c.flow && c.it.answer) {
    say(s, 'bot', c.it.answer, { via: `간편 답변 · #${c.intent}` });
    if (w) resumePending(s);
    return;
  }
  if (c.kind === 'handoff') {
    const hf = flowOfKind(bot, '상담사');
    if (w) abandon(s, '상담사 연결로 바뀜');
    if (hf) { await run(s, hf.id, startOfFlow(s, hf)); return; }
    say(s, 'sys', '상담사 연결 흐름이 없어요.', { tone: 'warn' }); return;
  }
  if (c.kind === 'intent' && c.flow) {
    // 모듈 안에서 기다리는 중이면 고객이 시작한 맨 바깥 시나리오를 「하던 것」으로 본다(모듈 이름은 고객이 모른다)
    // 인사 메뉴로 넘어오기 전의 시나리오를 다시 말한 것(확신) — 뽑은 값을 채운 채 그 시나리오를 처음부터 다시 돈다(채운 질문은 건너뜀).
    // 기다리던 보기 · 폼에 값을 바로 넣는 것은 4-8-b(같은 시나리오 슬롯)에서 바꾼다 — 그 전까지는 지금까지의 동작을 그대로 둔다
    if (w && s.from === c.flow.id && w.flow !== c.flow.id) {
      tr(s, '나누기', `하던 시나리오 「${c.flow.name}」 · 인사 메뉴에서 다시 말함 → 채운 값으로 다시 시작`);
      abandon(s);
      s.opener = { text, flow: c.flow.id };
      await run(s, c.flow.id, startOfFlow(s, c.flow)); return;
    }
    const outer = w ? flowById(s.stack[0]?.flow ?? s.from ?? w.flow) : undefined;
    if (w && (w.flow === c.flow.id || outer?.id === c.flow.id)) {
      const slotEnts = c.ents.filter((g) => c.it.slots.some((slot) => slot.entity === g.entity));
      if (slotEnts.length && !tokens(text, bot.entities).length) {
        // 슬롯 값만 말함(주문번호만 침) — 빈 슬롯을 채우고, 버튼 대기의 「그 외 먼저」가 켜져 있으면 그 외로(물음꼴 제외)
        const changed = w.type !== 'form' ? slotConflict(s, bot, w.flow, slotEnts) : null;
        if (changed) { askRestart(s, w, changed, text); return; }
        const filled = slotEnts.filter((x) => { const slot = c.it.slots.find((sl) => sl.entity === x.entity); return !!slot && !String(s.vars[slot.name] ?? '').trim(); }).map((x) => hideEntity(x.entity, x.value));
        const got = fillSlots(s, c.it, c.ents, true);
        const g = gOf(s, flowById(w.flow)!), n = w.type === 'choice' ? g.nodes.find((x) => x.id === w.node) : undefined;
        if (got && n?.cfg.elseFirst && !isQuestion(text) && edgeFrom(g, w.node, '그 외')) {
          tr(s, '보기', '같은 시나리오 · 슬롯만 채움 → 그 외 먼저');
          s.wait = null; await follow(s, w.flow, w.node, '그 외'); return;
        }
        if (got && filled.length) {
          // 채운 것을 말해 둔다 — 다음 목록이 그 조건으로 줄어드는 까닭을 고객이 알게
          const last = filled[filled.length - 1];
          say(s, 'bot', `말씀하신 ${filled.map((x) => `「${x}」`).join(' · ')}${eulreul(last)} 조건에 넣었어요.`, { via: '같은 시나리오 · 슬롯만 채움' });
          resumePending(s); return;
        }
      } else if (w.type !== 'form' && slotEnts.some((x) => { const slot = c.it.slots.find((sl) => sl.entity === x.entity)!; return String(s.vars[slot.name] ?? '') !== hideEntity(x.entity, x.value); })) {
        // 같은 시나리오를 지금과 다른 조건과 함께 다시 말함(버튼 · 목록 대기) — 새 조건으로 처음부터 다시 볼지 묻는다(하던 것을 말없이 버리지 않음).
        // 폼 대기는 명세 9-5 대로(채울 칸이 없으면 지금처럼) 둔다
        askRestart(s, w, { flow: c.flow, intent: c.intent, shown: slotEnts.map((x) => hideEntity(x.entity, x.value)) }, text);
        return;
      }
      say(s, 'bot', `지금 「${shownName(c.flow)}」${eulreul(shownName(c.flow))} 도와드리고 있어요.`, { via: '나누기' }); resumePending(s); return;
    }
    // 시나리오 도중 다른 시나리오의 말 — 하던 것(입력한 값 · 모듈 안의 자리)을 말없이 버리지 않고, 넘어갈지 먼저 묻는다
    if (w && midScenario) {
      const cur = outer ?? flowById(w.flow)!;
      say(s, 'bot', `하시던 「${shownName(cur)}」${eunneun(shownName(cur))} 그만두고 「${shownName(c.flow)}」${euro(shownName(c.flow))} 넘어갈까요?`, { via: `되물음 · 다른 시나리오 #${c.intent}`, replies: SWITCH_REPLIES });
      s.wait = { type: 'confirm', intent: c.intent, text, m: s.msgs.length - 1, from: w, go: c.flow.id };
      return;
    }
    if (w) abandon(s);
    s.stack = [];
    s.opener = { text, flow: c.flow.id };
    await run(s, c.flow.id, startOfFlow(s, c.flow)); return;
  }
  if (w) {
    // 폼을 채우는 중의 다른 질문은 문서 근거가 더 뚜렷할 때만 답한다 — 약한 근거의 엉뚱한 조각 대신 입력부터 마치라고 안내한다(고칠목록 E-3)
    if (c.kind === 'doc' && w.type === 'form' && belowFormFloor(c.doc)) {
      tr(s, '검색', `폼 대기 중 · 근거 점수 ${c.doc.score} < 하한 ${formFloor(c.doc.basis!)}${c.doc.basis!.by === 'vector' ? '(낱말 근거 없음)' : ''} → 답하지 않고 입력 먼저 안내`);
      say(s, 'bot', FORM_ASIDE_REPLY, { via: '폼 대기 · 근거 약함' });
      resumePending(s, true); return;
    }
    if (c.kind === 'doc') say(s, 'bot', c.doc.answer, { src: `${c.doc.source} · 근거 점수 ${c.doc.score}`, srcs: c.doc.sources, via: '문서 검색 · 하던 단계는 그대로' });
    else if (w.type === 'choice' && edgeFrom(gOf(s, flowById(w.flow)!), w.node, '그 외')) { s.wait = null; await follow(s, w.flow, w.node, '그 외'); return; }
    else if (c.limited) say(s, 'bot', LIMIT_NOTICE[c.limited], { via: '언어 모델 상한 · 하던 단계는 그대로' });
    else say(s, 'bot', w.type === 'choice' ? NO_GROUND_REPLY.choice : NO_GROUND_REPLY.mid, { via: '근거 없음 · 답하지 않음', miss: true });
    resumePending(s); return;
  }
  // 문서로 답할 수 있었는데 비용 상한에 닿았다 — 「못 알아들었어요」 대신 그 사정을 알린다
  if (c.kind === 'none' && c.limited) { say(s, 'bot', LIMIT_NOTICE[c.limited], { via: '언어 모델 상한' }); return; }
  const fb = flowOfKind(bot, '폴백');
  if (fb) { s.stack = []; s.opener = { text, flow: fb.id }; await run(s, fb.id, startOfFlow(s, fb)); return; }
  say(s, 'bot', NO_GROUND_REPLY.top, { via: '근거 없음 · 답하지 않음', miss: true });
}

/**
 * 폼 대기 중 문서 답의 하한(고칠목록 E-3).
 * 유사도로 찾았으면 — 앞 조각에 질문 낱말 근거가 있으면 평소대로, 낱말 근거 없이 뜻만 가까우면 평소 기준보다 0.1 높아야 답한다.
 * 낱말로만 찾았으면 — 질문 낱말이 절반 이상(0.5, 평소 0.3) 조각에 있어야 답한다. 근거 방식이 없는 답(목차 답)은 보지 않는다
 */
const FORM_DOC_MARGIN = 0.1, FORM_DOC_WORDS = 0.5;
const formFloor = (b: NonNullable<DocReply['basis']>): number => (b.by === 'words' ? FORM_DOC_WORDS : Math.round(Math.min(0.99, b.min + FORM_DOC_MARGIN) * 1000) / 1000);
const belowFormFloor = (d: DocReply): boolean => !!d.basis && (d.basis.by === 'words' || !d.basis.grounded) && d.score < formFloor(d.basis);
export const FORM_ASIDE_REPLY = '입력하던 내용을 먼저 마쳐 주세요. 다른 질문은 입력을 끝낸 뒤 물어봐 주시면 안내해 드릴게요. 그만두시려면 [나가기]를 누르거나 「그만할게요」라고 말씀해 주세요.';

/* ── 입력 폼 · 목록 ── */
// 가리기 규칙은 mask.ts 에 모았다(휴대폰 · 사업자등록번호 · 항목별 마스킹이 같은 규칙)
export { maskPhone, maskBiz };
/** 발화에서 뽑은 값 중 개인정보는 가린다 — 휴대폰 번호 · 사업자등록번호는 입력 폼과 같은 모양으로 */
const hideEntity = (entity: string, value: string) => {
  const out = entity === 'sys.phone' ? maskPhone(value) : entity === 'sys.bizno' ? maskBiz(value) : isMasked(entity) ? maskValue(value) : value;
  // 뒤 4글자를 남기는 가림은 짧은 값(「a@b.co」)을 하나도 못 가린다 — 그때는 글자를 모두 가린다
  return out === value && isMasked(entity) ? value.replace(/\w/g, '*') : out;
};

export function formNodeOf(s: Session, m: Msg): GNode | undefined {
  const f = flowById(m.flow!); return f ? gOf(s, f).nodes.find((x) => x.id === m.node) : undefined;
}

/** 항목이 보이는가 — 화면(채팅창 · 테스트 탭)과 같은 함수(cond.ts visibleOf)로, 서버는 대화 변수까지 넣어 다시 판정한다 */
export function fieldVisible(field: { visible?: Visible | null }, values: Record<string, string>, s: Session): boolean {
  return visibleOf(field, values, s.vars, {}, multiKeys(s));
}

/**
 * 낸 값 중 검사에 쓸 값만 남긴다. 고르는 항목(radio · select)은 보기 안의 값만(상위 항목이 있으면 고른 상위값의 보기만) 받고, 보기 밖 값은 고르지 않은 것으로 본다.
 * 「앞 항목이 ○○일 때만 보인다」도 이 값으로 판단한다 — 보기 밖 값을 내서 조건부 필수 항목을 건너뛸 수 없게 한다. 동의는 「예」만 받는다.
 */
function acceptedValues(fields: FormField[], given: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  fields.forEach((f) => {
    const v = String(given[f.key] ?? '').trim();
    // API 로 불러오는 항목은 그대로 두고 제출할 때 보관한 목록으로 다시 본다(remoteChecked)
    if (PICK_TYPES.includes(f.type)) out[f.key] = f.source || choicesFor(f, out).some((c) => c.value === v) ? v : '';
    // 여러 개 고르기 — 보기 밖 값은 버리고, 겹친 값은 하나로, 보기 순서대로(개수 검사는 버린 뒤의 값으로)
    else if (f.type === 'checkbox') out[f.key] = multiPicked(choicesFor(f, out), given[f.key]).map((c) => c.value).join(MULTI_SEP);
    // 목록 · 본인인증 값은 화면 값을 버린다 — 서버가 고른 줄 · 거래 상태로 채운다(serverValues)
    else if (f.type === 'list' || f.type === 'idv') out[f.key] = '';
    else if (f.type === 'consent') out[f.key] = v === FORM_YES ? FORM_YES : '';
    else out[f.key] = v;
    if (f.type === 'address') for (const k of [`${f.key}_detail`, `${f.key}_zip`]) out[k] = String(given[k] ?? '').trim();
  });
  return out;
}

/**
 * 폼을 띄울 때 미리 채울 값 — 항목의 변수에 대화에서 이미 받은 값(인텐트 슬롯 · 앞 단계에서 낸 값)이 있으면 그것으로 채운다.
 * 「판교점 대회의실 내일 예약할래요」라고 한 고객에게 지점과 회의실을 다시 묻지 않으려는 것이다. 고객은 채워진 값을 고칠 수 있다.
 * 고르는 항목은 보기 안의 값만, 숫자 항목은 숫자만 채운다. 휴대폰 인증 · 사업자등록번호 · 가린 항목 · 동의는 채우지 않는다 — 변수에는 가린 값이 들어 있고, 인증 · 동의는 다시 받아야 한다.
 */
function prefilled(fields: FormField[], vars: Record<string, unknown>): { values: Record<string, string>; filled: string[] } {
  const values: Record<string, string> = {}, filled: string[] = [];
  fields.forEach((f) => {
    if (f.type === 'phone_verify' || f.type === 'bizno' || f.type === 'consent' || f.type === 'list' || f.type === 'idv' || (f.mask && !f.keepRaw)) return;
    const held = vars[f.key];
    const v = typeof held === 'string' || typeof held === 'number' ? String(held).trim() : '';
    if (!v) return;
    // API 로 불러오는 항목은 목록을 아직 모른다 — 채워 두고, 첫 조회 뒤 목록에 없으면 화면이 지운다(제출 때 서버가 다시 본다)
    if (PICK_TYPES.includes(f.type) && !f.source && !choicesFor(f, values).some((c) => c.value === v)) return;
    if (f.type === 'checkbox') {
      const picked = multiPicked(choicesFor(f, values), v).map((c) => c.value);
      if (picked.length) { values[f.key] = picked.join(MULTI_SEP); filled.push(`${f.label}=${values[f.key]}`); }
      return;
    }
    if (f.type === 'number' && !/^\d+$/.test(v)) return;
    values[f.key] = v; filled.push(`${f.label}=${v}`);
  });
  return { values, filled };
}

/** 흐름이 다시 돌기 전에 같은 폼 노드가 받은 값 가운데 지금 변수에 그대로 남은 항목 키 — 새로 열 때 그 값을 칸에 채우지 않으려는 것 */
function typedBefore(s: Session, flowId: string, nodeId: string): Set<string> {
  const keys = new Set<string>();
  for (const x of s.msgs) {
    if (x.who !== 'form' || x.flow !== flowId || x.node !== nodeId || !x.done || !x.rerun || !x.values) continue;
    for (const [k, v] of Object.entries(x.values)) if (String(v ?? '').trim() && String(s.vars[k] ?? '').trim() === String(v).trim()) keys.add(k);
  }
  return keys;
}

/** 한 항목의 값 검사 — 오류 문장, 없으면 null */
function fieldError(f: FormField, values: Record<string, string>): string | null {
  const v = String(values[f.key] || '').trim();
  if (f.type === 'consent') return f.required && v !== FORM_YES ? '동의해 주세요.' : null;
  if (f.type === 'list') return f.required && !v ? `${f.label}${eulreul(f.label)} 골라 주세요.` : null;
  if (f.type === 'checkbox') {
    // 고르지 않았으면 필수일 때만 막는다 — 고르기 시작했으면 개수 범위를 본다
    const n = v ? v.split(MULTI_SEP).length : 0, { min, max } = multiRange(f);
    if (!n) return f.required ? (min > 1 ? `${min}개 이상 골라 주세요.` : '하나 이상 골라 주세요.') : null;
    if (n < min) return `${min}개 이상 골라 주세요.`;
    if (max && n > max) return `${max}개까지 고를 수 있어요.`;
    return null;
  }
  if (f.required && !v) return PICK_TYPES.includes(f.type) ? '하나를 골라 주세요.' : `${f.label}${eulreul(f.label)} 입력해 주세요.`;
  if (!v) return null;
  if (f.type === 'text' && [...v].length > f.maxLength) return `${f.maxLength}자까지 입력할 수 있어요.`;
  if (f.type === 'bizno' && !/^\d{10}$/.test(v.replace(/-/g, ''))) return '숫자 10자리로 입력해 주세요.';
  if (f.type === 'number') {
    if (!/^\d+$/.test(v)) return '숫자만 입력해 주세요.';
    if (f.digits && (v.length < f.digits.min || v.length > f.digits.max)) return f.digits.min === f.digits.max ? `${f.digits.min}자리 숫자로 입력해 주세요.` : `${f.digits.min}~${f.digits.max}자리 숫자로 입력해 주세요.`;
  }
  if (f.type === 'date') {
    const day = readDate(v);
    if (!day) return '날짜를 알아볼 수 없어요. 「내일」 · 「12월 3일」처럼 적거나 달력에서 골라 주세요.';
    if (f.range === 'future' && !f.source && day < kstDay()) return '지난 날짜예요. 오늘이나 그 뒤로 적어 주세요.';
  }
  if (f.type === 'time') {
    const read = readTime(v);
    if (read === null) return '시간을 알아볼 수 없어요. 「오후 2시」 · 「14:30」처럼 적어 주세요.';
    if (read === 'ampm') return '오전인지 오후인지 함께 적어 주세요. 예: 오후 2시';
  }
  if (f.type === 'address' && [v, values[`${f.key}_detail`] || '', values[`${f.key}_zip`] || ''].some((x) => [...x].length > FORM_LIMITS.address)) return `주소는 칸마다 ${FORM_LIMITS.address}자까지 입력할 수 있어요.`;
  return null;
}

/** 선택지 재검증에서 정한 표시명 · 함께 저장할 값 */
type Picked = { labels: Record<string, string>; keeps: Record<string, string> };

/** 보이는 항목의 값 검사 — 항목 규칙 · 휴대폰 인증 · API 선택지 재검증. 오류는 m.errors 에 넣고, 선택지 표시명을 돌려준다 */
async function fieldsChecked(s: Session, m: Msg, fields: FormField[], vis: FormField[]): Promise<Picked> {
  vis.forEach((f) => {
    const v = String(m.values![f.key] || '').trim();
    if (f.type === 'idv') {
      if (m.idv?.[f.key]?.state !== 'done') m.errors![f.key] = IDV_TEXT.need;
      return;
    }
    if (f.type === 'phone_verify') {
      const st = m.verify![f.key] || {};
      if (!st.ok) m.errors![f.key] = '휴대폰 인증을 마쳐 주세요.';
      // 인증번호를 받은 번호와 낸 번호가 다르면 인증을 무르고 다시 받게 한다
      else if (st.to !== phoneKey(digitsOf(v))) { m.verify![f.key] = { tries: st.tries || 0 }; m.errors![f.key] = '인증한 번호와 달라요. 번호를 확인하고 다시 인증해 주세요.'; }
      return;
    }
    const error = fieldError(f, m.values!);
    if (error) m.errors![f.key] = error;
  });
  // API 로 불러온 선택지 — 낸 값이 보관한 목록(없거나 낡았으면 다시 불러온 목록)에 있는지. 표시명은 그 목록에서 정한다
  const remote = await remoteChecked(s, m, fields, vis, m.values!);
  for (const [k, text] of Object.entries(remote.errors)) m.errors![k] ??= text;
  // API 목록 항목 — 고른 줄이 지금 입력의 목록에 있는지(낡았으면 다시 불러 본다)
  await listsChecked(s, m, fields, vis);
  return remote;
}

/** 말풍선에서 가린 값 자리 — 값 길이를 드러내지 않게 늘 같은 네 글자 */
export const ECHO_HIDDEN = '●●●●';

/** 고객 말풍선 — 「말풍선에서 가림」을 켠 엔터티 값(매체 코드 · 휴대폰 뒤 4자리)은 가림 표시로. 나누기 · 슬롯에는 원문을 쓴다 */
export function echoMasked(text: string, entities: Entity[]): string {
  const hidden = entities.filter((e) => e.echoHide);
  if (!hidden.length) return text;
  // 기본 엔터티(날짜 · 기간 · 전화 …)도 함께 잡히므로 가림을 켠 엔터티의 자리만 가린다(4-DD3).
  // 연도 · 날짜 자리는 extractEntities 가 숫자 정규식 엔터티로 잡지 않는다(고칠목록 E-6 · E-6b)
  const ids = new Set(hidden.map((e) => e.id));
  return extractEntities(text, hidden).filter((g) => ids.has(g.entity)).sort((a, b) => b.s - a.s).reduce((t, g) => t.slice(0, g.s) + ECHO_HIDDEN + t.slice(g.e), text);
}

/** 대화 상태에 가린 모양으로만 남기는 기본 엔터티 — 휴대폰 번호 · 사업자등록번호 · 이메일(F-4d ④) */
const PRIVATE_ENTITIES = new Set(['sys.phone', 'sys.bizno', 'sys.email']);

/** 글 안의 기본 가림 엔터티(휴대폰 · 사업자등록번호 · 이메일) 값을 슬롯과 같은 가린 모양으로 바꾼다. 봇 엔터티 · 말풍선 가림은 건드리지 않는다 */
export function maskPrivate(text: string): string {
  // 짧은 메일(「kim@x.co」 → 「**m@x.co」)은 가린 뒤에도 남은 꼬리가 다시 메일로 잡혀, 턴마다 모양이 달라졌다.
  // 더 바뀌지 않을 때까지 가려 한 번에 끝 모양을 만든다 — 변수 · 말풍선 · 원문 보관 표(F-4h)가 같은 모양을 쓴다
  let out = maskPrivateOnce(text);
  for (let i = 0; i < 5; i++) { const next = maskPrivateOnce(out); if (next === out) break; out = next; }
  return out;
}
function maskPrivateOnce(text: string): string {
  const once = extractEntities(text, []).filter((g) => PRIVATE_ENTITIES.has(g.entity)).sort((a, b) => b.s - a.s)
    .reduce((t, g) => t.slice(0, g.s) + hideEntity(g.entity, t.slice(g.s, g.e)) + t.slice(g.e), text);
  // 띄어쓰기를 뺀 글에서 뽑으면 앞 값과 붙어 놓치는 것(「010-1234-5678 a@b.co」의 메일)이 있다 — 언어 모델용 가림과 같은 정규식으로 한 번 더
  return PRIVATE_PATTERNS.reduce((t, [id, re]) => t.replace(re, (m) => hideEntity(id, m)), once);
}
// 나라 번호를 붙인 휴대폰 번호(+82 10-…)는 엔터티로 뽑지 않으므로 여기서만 잡는다 — 끝 네 자리만 남긴다(「*** **-****-5678」)
const PRIVATE_PATTERNS: [string, RegExp][] = [['sys.phone', INTL_PHONE], ...SYSTEM_ENTITIES.filter((e) => PRIVATE_ENTITIES.has(e.id)).map((e): [string, RegExp] => [e.id, new RegExp(e.re.source, 'g')])];

/** 글 안의 기본 가림 엔터티 값마다 [원문, 가린 모양] — 그 값을 옮겨 적은 다른 글(봇 말풍선)에서 찾아 가릴 때 쓴다(F-4g) */
export function privateValues(text: string): [string, string][] {
  // 가린 모양은 글을 가릴 때(maskPrivate)와 같은 끝 모양으로 — 달라지면 옮겨 적은 글 · 보관 표에서 그 값을 찾지 못한다
  const found: [string, string][] = extractEntities(text, []).filter((g) => PRIVATE_ENTITIES.has(g.entity)).map((g) => [text.slice(g.s, g.e), maskPrivate(text.slice(g.s, g.e))]);
  // maskPrivate 와 같이, 띄어 쓰지 않고 뽑아 놓친 값을 정규식으로 한 번 더
  for (const [, re] of PRIVATE_PATTERNS) for (const m of text.matchAll(re)) if (!found.some(([raw]) => raw.includes(m[0]))) found.push([m[0], maskPrivate(m[0])]);
  return found;
}

/**
 * 바깥으로 나가는 입력(「원본 보내기」가 꺼진 도구)의 가림 — 원문도, 이미 가린 모양(010-****-5678)도 이름표([휴대폰 번호])로.
 * 화면 · 저장은 가린 모양을 쓰지만, 바깥에는 뒷자리를 보내지 않는다(언어 모델 입력과 같은 규칙)
 */
export function labelPrivate(text: string): string {
  return MASKED_FORMS.reduce((t, [re, label]) => t.replace(re, label), maskForModel(maskPrivate(text)));
}
const MASKED_FORMS: [RegExp, string][] = [
  [/01[016789]-?\*{3,4}-?\d{4}/g, '[휴대폰 번호]'],
  // 나라 번호를 붙인 번호의 가린 모양(「*** **-****-5678」 · 「********5678」) — 더 긴 별 줄(카드 · 계좌)의 끝은 잡지 않는다
  [/(?<!\*)\*{3}[- ]?(?:\(\*\)|\*)?[- ]?\*{2}[- ]?\*{3,4}[- ]?\d{4}(?!\d)/g, '[휴대폰 번호]'],
  [/\d{3}-?\d{2}-?\*{5}/g, '[사업자등록번호]'],
  [/[\w.+*-]*\*[\w.+*-]*@[\w*-]+(?:\.[\w*-]+)+/g, '[이메일]'],
];

/** 원문 보관 표의 크기(F-4h) */
export const VAULT_MAX = 20;
/**
 * 이번 턴 원문을 보관 표에 넣는다 — 넘치면 오래된 것부터 버린다. 키가 없으면 넣지 않는다.
 * 같은 가린 모양에 다른 원문이 오면(뒤 4자리가 같은 번호 둘 등) 어느 쪽인지 알 수 없으므로 암호문을 빈 값으로 두어 그 모양은 풀지 않는다
 */
export function keepPrivate(s: Session, pairs: [string, string][]) {
  for (const [raw, masked] of pairs) {
    if (raw === masked) continue;
    const sealed = sealPrivate(raw, masked);
    if (!sealed) return;
    const before = (s.vault ?? []).find(([m]) => m === masked);
    const clash = !!before && (before[1] === '' || openPrivate(before[1], masked) !== raw);
    s.vault = [...(s.vault ?? []).filter(([m]) => m !== masked), [masked, clash ? '' : sealed]];
  }
  if (s.vault && s.vault.length > VAULT_MAX) s.vault = s.vault.slice(-VAULT_MAX);
}
/** 글 안의 가린 모양을 보관 표의 원문으로 되돌린다 — 「원본 보내기」를 켠 도구 입력에만 쓴다. 풀지 못한 것은 가린 그대로 */
export function revealPrivate(s: Session | undefined, text: string): string {
  if (!s?.vault?.length || !text.includes('*')) return text;
  let out = text;
  for (const [masked, sealed] of [...s.vault].reverse()) {
    if (!out.includes(masked) || !sealed) continue;
    const raw = openPrivate(sealed, masked);
    if (raw !== null) out = out.split(masked).join(raw);
  }
  return out;
}
/**
 * 「원본 보내기」 도구에 보낸 개인정보 원문이 응답에 되돌아오면(조회한 번호를 그대로 돌려주는 API) 그 값이 변수 · 문구에 원문으로 남는다.
 * 보낸 입력에 든 휴대폰 · 사업자등록번호 · 이메일만 찾아 가린 모양으로 바꾼다 — API 가 준 다른 번호 · 메일(매장 연락처 등)은 건드리지 않는다
 */
function hideEchoed<T>(sent: Record<string, string>, got: T): T {
  const pairs = Object.values(sent).flatMap((v) => privateValues(v)).sort((a, b) => b[0].length - a[0].length);
  if (!pairs.length) return got;
  const walk = (v: unknown): unknown => (typeof v === 'string' ? pairs.reduce((t, [raw, hidden]) => t.split(raw).join(hidden), v)
    : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v);
  return walk(got) as T;
}
/** 실행 기록의 이름표 경고 — 관리자가 「도구가 연락처 대신 [휴대폰 번호]를 받았다」의 까닭을 찾을 수 있게(값은 적지 않는다) */
export const LABEL_SENT_NOTE = '개인정보를 이름표로 보냄 — 원문이 필요하면 도구의 원본 보내기를 켜세요';
/**
 * 「원본 보내기」가 꺼진 도구에 보낼 입력 — 개인정보를 이름표로 바꾼다. 실제로 바뀐 입력이 있을 때만 실행 기록에 경고 한 줄을 남긴다
 * (같은 도구의 경고가 바로 앞 줄이면 다시 적지 않는다 — 선택지를 여러 번 불러올 때)
 */
function labelInputs(s: Session | undefined, name: string, inputs: Record<string, string>): Record<string, string> {
  const out = Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, labelPrivate(v)]));
  const note = `${name}: ${LABEL_SENT_NOTE}`;
  if (s && Object.keys(inputs).some((k) => out[k] !== inputs[k]) && s.trace.at(-1)?.text !== note) tr(s, '개인정보', note);
  return out;
}
const revealAll = (s: Session | undefined, inputs: Record<string, string>) => Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, revealPrivate(s, v)]));

type HeldFound = Found & { held?: true };
/** 말에서 뽑은 엔터티 + 저장 전에 가린 말에서 미리 꺼내 둔 기본 가림 엔터티(가린 값) — 다음 턴에 그 말로 슬롯을 채울 때 */
// 봇 낱말의 오타는 고친 말에서 뽑는다(글자 수가 같아 자리는 원문과 같다) — 되묻기 뒤 「네」로 시작한 시나리오도 처음 말의 「킨치」를 치킨으로 채운다
const entsOf = (text: string, bot: Bot, held?: Found[]): Found[] => [...extractEntities(fixTypos(text, bot).text, bot.entities).map((g) => ({ ...g, text: text.slice(g.s, g.e) })), ...(held ?? [])];

/**
 * 다음 턴에 다시 쓰는 말(되묻기 대기 · 시나리오를 시작한 말)을 가린다(F-4e). 그 말로 슬롯을 다시 채우므로, 기본 가림 엔터티는
 * 슬롯에 넣을 가린 값으로 미리 꺼내 held 로 둔다 — 원문 없이도 「네」 뒤 슬롯 값이 전과 같다
 */
export function holdPrivate(text: string, held: Found[] = []): { text: string; held?: Found[] } {
  const masked = maskPrivate(text);
  if (masked === text) return { text };
  const found = extractEntities(text, []).filter((g) => PRIVATE_ENTITIES.has(g.entity)).map((g): HeldFound => ({ ...g, value: hideEntity(g.entity, g.value), text: hideEntity(g.entity, g.text), held: true }));
  return { text: masked, held: [...held, ...found] };
}

// 이번 턴에 값 설정 노드가 넣은 변수 — 저장 전에 기본 가림 엔터티를 가린다(F-4e). 대화 상태에는 넣지 않는다
const setKeyMap = new WeakMap<Session, Set<string>>();
const setKeys = (s: Session) => { let k = setKeyMap.get(s); if (!k) setKeyMap.set(s, (k = new Set())); return k; };
/** 이번 턴에 값 설정 노드가 넣은 변수 이름을 꺼낸다(꺼내면 비운다) */
export function takeSetKeys(s: Session): string[] { const k = [...(setKeyMap.get(s) ?? [])]; setKeyMap.delete(s); return k; }

/** 개인 정보 엔터티를 빼면 남는 군말 — 이것만 남으면 「개인 정보만 든 말」로 본다(F-4f) */
const PRIVATE_FILLER = new Set(['번호', '전화', '전화번호', '휴대폰', '핸드폰', '휴대폰번호', '폰', '폰번호', '연락처', '이메일', '메일', '메일주소', '이메일주소', '주소', '사업자', '사업자번호', '사업자등록번호', '등록번호', '입니다', '이에요', '예요', '이요', '요', '여기', '내']);
const PRIVATE_KIND: Record<string, string> = { 'sys.phone': '번호', 'sys.bizno': '사업자등록번호', 'sys.email': '이메일' };

/**
 * 개인 정보(휴대폰 · 사업자등록번호 · 이메일)만 든 말인가 — 그 값을 빼면 다른 엔터티도 내용 낱말도 없다.
 * 맞으면 인텐트를 문서 없이 나눠 보고, 확신으로 시작할 시나리오가 있으면 지금처럼 둔다(거짓). 없으면 할 일을 묻고 참
 */
async function privateOnly(s: Session, bot: Bot, text: string): Promise<boolean> {
  const found = extractEntities(text, []).filter((g) => PRIVATE_ENTITIES.has(g.entity));
  if (!found.length) return false;
  const rest = found.sort((a, b) => b.s - a.s).reduce((t, g) => t.slice(0, g.s) + ' ' + t.slice(g.e), text);
  if (extractEntities(rest, bot.entities).length || tokens(rest, bot.entities).some((w) => !PRIVATE_FILLER.has(w))) return false;
  const c = await classify(text, bot, { docs: false });
  if (c.kind === 'handoff' || (c.kind === 'intent' && c.band === 'ok' && c.flow)) return false;
  const kinds = [...new Set(found.map((g) => PRIVATE_KIND[g.entity]))];
  const what = kinds.length === 1 ? kinds[0] : '정보';
  tr(s, '나누기', `「${maskPrivate(text)}」 → 개인 정보만 든 말 · 문서로 답하지 않고 할 일을 물음`);
  say(s, 'bot', `말씀하신 ${what}${euro(what)} 무엇을 도와드릴까요? 하실 일을 함께 말씀해 주세요.`, { via: '개인 정보만 든 말' });
  return true;
}

/** 화면(디버그 변수 표 · 실행 기록)에 보일 변수 사본 — 마지막 발화의 가림 엔터티 값만 ●●●● 로. 변수 자체와 도구에 넘기는 값은 그대로 */
export function shownVars(vars: Record<string, unknown>, entities: Entity[]): Record<string, unknown> {
  if (typeof vars.sys_utterance !== 'string') return vars;
  const masked = echoMasked(vars.sys_utterance, entities);
  return masked === vars.sys_utterance ? vars : { ...vars, sys_utterance: masked };
}

/**
 * 저장할 값을 만든다 — stored 는 변수에 들어갈 값(가린 값), raw 는 가리기 전 값(원본을 받는 도구에만 넘긴다), read 는 화면 값으로 바꿔 둘 읽은 값, shown 은 말풍선
 */
function storedValues(m: Msg, vis: FormField[], { labels, keeps }: Picked) {
  const stored: Record<string, unknown> = {}, raw: Record<string, string> = {}, read: Record<string, string> = {}, shown: string[] = [];
  vis.forEach((f) => {
    let v = String(m.values![f.key] || '').trim();
    let show = v;
    // 날짜 · 시간은 적은 말(「내일」 · 「오후 2시」)이 아니라 읽은 값(「11/29(일)」 · 「14:00」)으로 남긴다 — 뒤의 도구와 안내가 같은 값을 쓰고, 고객도 어떻게 읽혔는지 본다.
    // 날짜는 도구에 넘길 「YYYY-MM-DD」도 {key}_iso 로 함께 남긴다
    if (f.type === 'date') { const day = v ? readDate(v) : null; if (day) { v = show = read[f.key] = dayText(day); } stored[f.key + '_iso'] = raw[f.key + '_iso'] = day ? isoDay(day) : ''; }
    if (f.type === 'time' && v) v = show = read[f.key] = clockText(readTime(v) as number);
    raw[f.key] = v;
    if (f.type === 'phone_verify') { v = show = maskPhone(v); stored[f.key + '_verified'] = raw[f.key + '_verified'] = FORM_YES; }
    if (f.type === 'bizno') v = show = maskBiz(v);
    if (PICK_TYPES.includes(f.type)) {
      const choice = f.source ? (labels[f.key] !== undefined ? { label: labels[f.key] } : undefined) : choicesFor(f, m.values!).find((c) => c.value === v);
      show = choice?.label ?? v;
      // 표시명은 보기에 적힌 것으로 서버가 정한다(화면이 보낸 글을 쓰지 않는다)
      if (f.labeled) stored[f.key + '_label'] = raw[f.key + '_label'] = choice?.label ?? '';
    }
    // 목록 항목 — 고른 줄의 저장값 · 표시값 · 함께 저장할 값(서버가 보관한 줄에서만). 말풍선 · 대화 기록에는 표시값
    if (f.type === 'list') {
      const row = chosenRow(m, f.key);
      v = row?.value ?? ''; show = read[f.key] = row?.label ?? '';
      stored[f.key + '_label'] = raw[f.key + '_label'] = row?.label ?? '';
      for (const k of f.list?.keep ?? []) if (k.key) stored[k.key] = raw[k.key] = row?.keep?.[k.key] ?? '';
    }
    if (f.type === 'idv') { v = m.idv?.[f.key]?.state === 'done' ? FORM_YES : ''; show = v ? '본인인증 완료' : ''; }
    // 여러 개 고르기 — {key} 는 저장값들을 쉼표로, {key}_label 은 표시명들을 「, 」로, {key}_count 는 개수(모두 보기 순서대로). 말풍선은 「색상: 빨강, 파랑」
    if (f.type === 'checkbox') {
      const picked = multiPicked(choicesFor(f, m.values!), v), labels = picked.map((c) => c.label).join(', ');
      v = picked.map((c) => c.value).join(MULTI_SEP);
      stored[f.key + '_label'] = raw[f.key + '_label'] = labels;
      stored[f.key + '_count'] = raw[f.key + '_count'] = String(picked.length);
      show = picked.length ? `${f.label}: ${labels}` : '';
    }
    // 동의는 말풍선에 넣지 않는다(「예 · 아니오」만 늘어서 읽기 어렵다) — 변수에는 예 · 아니오
    if (f.type === 'consent') { v = raw[f.key] = v === FORM_YES ? FORM_YES : FORM_NO; show = ''; }
    if (f.type === 'address') {
      const detail = m.values![`${f.key}_detail`] || '', zip = m.values![`${f.key}_zip`] || '';
      stored[f.key + '_detail'] = f.mask && !f.keepRaw && detail ? '***' : detail;
      raw[f.key + '_detail'] = detail;
      stored[f.key + '_zip'] = raw[f.key + '_zip'] = zip;
    }
    // 마스킹 — 기본은 가린 값만 변수에. 「원본도 보관」이면 변수는 원본, {key}_masked 는 가린 값
    if (f.mask) {
      const masked = maskAs(f.mask, v);
      if (f.keepRaw) stored[f.key + '_masked'] = raw[f.key + '_masked'] = masked; else v = masked;
      show = masked;
    }
    // 말풍선에서 가림 — 값은 그대로 저장하고 말풍선에만 이름과 가림 표시
    if (f.echoHide && show) show = `${f.label} ${ECHO_HIDDEN}`;
    stored[f.key] = v;
    if (show) shown.push(show);
  });
  // 함께 저장할 값 — 서버가 재검증에서 찾은 줄에서 꺼낸 값만(화면은 이 이름으로 값을 낼 수 없다)
  for (const [k, v] of Object.entries(keeps)) stored[k] = raw[k] = v;
  // 본인인증 결과(가린 값) — 항목 값 뒤에 넣는다(검증이 받은 값이 이 뒤에 덮는다)
  vis.forEach((f) => {
    const got = f.type === 'idv' && f.idv ? m.idv?.[f.key]?.result : undefined;
    if (got) for (const k of ['name', 'phone', 'birth'] as const) if (f.idv!.save[k]) stored[f.idv!.save[k]] = raw[f.idv!.save[k]] = got[k];
  });
  return { stored, raw, read, shown };
}

/** 이 폼이 만드는 이름 — 숨겨져 값이 없으면 검증 도구에 빈 값으로 보낸다(같은 이름의 예전 대화 변수를 보내지 않게) */
const ownNames = (fields: FormField[]) => new Set(fields.flatMap((f) => [...inputKeys([f]), ...derivedKeys(f), ...keepVars({ fields: [f] }).map((k) => k.key)]));

/**
 * 검증 한 번(제출 시 검증 · 단계 검증 같은 길) — 실패면 횟수를 세고, 정한 횟수 · 부른 횟수 상한에 닿으면 「검증 실패」 출구로 폼을 닫는다.
 * 실패 문구는 정한 항목 아래(그 항목이 places 에 있을 때), 아니면 버튼 위(st.error). 'ok' 면 받은 값을 돌려준다
 */
async function checkOnce(s: Session, m: Msg, st: CheckState, k: FormCheck, places: FormField[], stored: Record<string, unknown>, raw: Record<string, string>, own: Set<string>, label: string, idvKeys: string[] = []): Promise<{ ok: true; vars: Record<string, unknown> } | { ok: false; closed: boolean }> {
  delete st.error;
  const out = await runCheck(s, st, k, own, stored, raw);
  if (out.ok) return out;
  if (out.kind === 'check') {
    st.tries += 1;
    // 업무 실패면 본인인증 결과도 되돌린다 — 다시 인증해야 한다(시작 횟수는 남긴다)
    for (const key of idvKeys) if (m.idv?.[key]) { m.idv[key] = { state: 'ready', starts: m.idv[key].starts }; tr(s, '본인인증', '검증 실패 · 결과 되돌림'); }
  }
  // 업무 실패가 정한 횟수에 닿거나, 부른 횟수 전체(업무 실패 + 시스템 오류)가 상한에 닿으면 「검증 실패」 — 바깥 API 가 죽어 있어도 끝없이 부르지 않는다
  const why = st.tries >= k.maxTries ? `업무 실패 ${st.tries}번` : st.calls >= FORM_LIMITS.checkCalls ? `부른 횟수 ${st.calls}번(상한)` : '';
  if (why) {
    closeForm(m, 'check_fail'); s.wait = null; delete st.error;
    tr(s, '검증', `${label} ${why} → 검증 실패`);
    await follow(s, m.flow!, m.node!, '검증 실패');
    return { ok: false, closed: true };
  }
  if (out.kind === 'system') { st.error = { kind: 'system', text: out.text }; return { ok: false, closed: false }; }
  const left = k.maxTries - st.tries;
  const text = out.text + (left <= 2 ? ` (${left}번 더 시도할 수 있어요)` : '');
  if (k.field && places.some((f) => f.key === k.field)) m.errors![k.field] = text;
  else st.error = { kind: 'check', text };
  return { ok: false, closed: false };
}

/** 단계 지문 — 그 단계까지(앞 단계 포함) 보이는 항목의 값. 값 원문을 상태에 한 벌 더 두지 않고, 열쇠 없이는 값을 되짚지 못한다 */
function stepMarkOf(s: Session, m: Msg, spec: FormSpec, at: Map<string, number>, vis: FormField[], i: number): string {
  const vals = vis.filter((f) => (at.get(f.key) ?? 0) <= i).flatMap((f) => inputKeys([f])).map((k) => [k, String(m.values![k] ?? '').trim()]);
  return stepKey(s.id, i, JSON.stringify(vals));
}

/** 단계 검증이 받은 값 — 이 폼의 글자 · 숫자 항목이면 화면 값을 고쳐 넣고(adjusted), 나머지는 저장 때 쓸 변수로 둔다 */
function takeStepVars(m: Msg, spec: FormSpec, i: number, vars: Record<string, unknown>) {
  const rest: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(vars)) {
    const f = spec.fields.find((x) => x.key === k);
    if (f && STEP_ADJUST_TYPES.includes(f.type)) {
      const text = String(v ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, f.maxLength || FORM_LIMITS.value);
      if (text !== String(m.values![k] ?? '').trim()) { m.values![k] = text; m.adjusted = [...new Set([...(m.adjusted ?? []), k])]; }
    } else rest[k] = v;
  }
  (m.stepVars ??= {})[i] = rest;
}

/**
 * 단계 검증 — 지문이 통과 기록과 같으면 부르지 않는다. 통과하면 기록하고, 지문이 바뀌었으면 뒤 단계의 통과 기록 · 받은 값을 지운다(앞 단계를 고치면 뒤 검증은 무효).
 * 'ok' · 'stop'(오류를 남기고 그 단계에 머묾) · 'closed'(검증 실패 출구)
 */
async function stepChecked(s: Session, m: Msg, spec: FormSpec, at: Map<string, number>, vis: FormField[], i: number, picked: Picked): Promise<'ok' | 'stop' | 'closed'> {
  const st = spec.steps[i];
  const passed = (m.passed ??= []);
  const forget = () => { passed.splice(i + 1); for (const j of Object.keys(m.stepVars ?? {})) if (Number(j) > i) delete m.stepVars![Number(j)]; };
  // 지문은 앞 단계 값까지 담아, 앞 단계를 고치면 뒤 단계 지문이 저절로 달라진다
  if (!st.check) return 'ok';
  const mark = stepMarkOf(s, m, spec, at, vis, i);
  if (passed[i] === mark) return 'ok';
  forget();
  const upTo = vis.filter((f) => (at.get(f.key) ?? 0) <= i);
  const { stored, raw } = storedValues(m, upTo, picked);
  const state = ((m.stepCheck ??= {})[i] ??= { tries: 0, calls: 0 });
  const out = await checkOnce(s, m, state, st.check, vis.filter((f) => at.get(f.key) === i), stored, raw, ownNames(spec.fields), `${i + 1}단계`, upTo.filter((f) => f.type === 'idv').map((f) => f.key));
  if (!out.ok) return out.closed ? 'closed' : 'stop';
  takeStepVars(m, spec, i, out.vars);
  // 고쳐 넣은 값까지 담아 지문을 다시 만든다(고친 항목이 앞 단계면 그 단계도) — 같은 값으로 다시 부르지 않게
  for (let j = 0; j < i; j++) if (passed[j]) passed[j] = stepMarkOf(s, m, spec, at, vis, j);
  passed[i] = stepMarkOf(s, m, spec, at, vis, i);
  return 'ok';
}

/** [다음] — 그 단계의 보이는 항목만 검사하고(+ 단계 검증), 통과하면 보이는 항목이 있는 다음 단계로 옮긴다. 변수는 저장하지 않는다 */
/** 가린 값이 그대로 돌아온 가림 칸(F-4b) — 이번 제출에서 그 칸에 「다시 입력해 주세요」를 단다 */
const maskEchoes = new WeakMap<Msg, Set<string>>();
export const MASK_AGAIN_TEXT = '가려진 값이 그대로 왔어요. 다시 입력해 주세요.';

/**
 * 화면이 낸 폼 값을 받는다(제출 · 단계 제출 · 말로 보내기). 가림 칸(원본 보관 꺼짐)은 대화 상태에 가린 모양만 남으므로,
 * 낸 값이 그 가린 모양과 같으면 고객이 친 값이 아니라 가린 값이 되돌아온 것이다 — 받지 않고 비운 뒤 그 칸을 다시 입력하게 한다
 */
export function takeFormInput(m: Msg, fields: FormField[], input: Record<string, unknown>) {
  const keys = new Set(inputKeys(fields)), before = m.values ?? {};
  const values: Record<string, string> = Object.fromEntries(Object.entries(input).filter(([k]) => keys.has(k)).map(([k, v]) => [k, String(v)]));
  const echoed = fields.filter((f) => f.mask && !f.keepRaw && String(before[f.key] ?? '') !== '' && values[f.key] === before[f.key]).map((f) => f.key);
  echoed.forEach((k) => { values[k] = ''; if (values[`${k}_detail`] !== undefined) values[`${k}_detail`] = ''; });
  m.values = values;
  if (echoed.length) maskEchoes.set(m, new Set(echoed)); else maskEchoes.delete(m);
}

/** 가린 값이 되돌아온 칸에 오류를 단다(빈 칸 오류보다 앞선다). among 은 이번에 검사하는 항목 */
function maskEchoErrors(s: Session, m: Msg, among: FormField[]) {
  const echoed = maskEchoes.get(m); if (!echoed) return;
  maskEchoes.delete(m);
  const hit = among.filter((f) => echoed.has(f.key));
  hit.forEach((f) => { m.errors![f.key] = MASK_AGAIN_TEXT; });
  if (hit.length) tr(s, '폼', `가린 값이 그대로 옴 → ${hit.map((f) => f.key).join(', ')} 다시 입력`);
}

export async function stepForm(s: Session, mi: number, step: number) {
  const m = s.msgs[mi], n = formNodeOf(s, m); if (!n) return;
  const spec = formSpec(n.cfg), fields = spec.fields, at = stepOfKeys(spec);
  m.errors = {}; delete m.adjusted;
  if (m.check) delete m.check.error;
  Object.values(m.stepCheck ?? {}).forEach((x) => delete x.error);
  m.values = serverValues(m, fields, acceptedValues(fields, m.values || {}));
  const vis = fields.filter((f) => fieldVisible(f, m.values!, s));
  dropHidden(s, m, fields, vis);
  m.step = step;
  const remote = await fieldsChecked(s, m, fields, vis.filter((f) => at.get(f.key) === step));
  maskEchoErrors(s, m, vis.filter((f) => at.get(f.key) === step));
  if (Object.keys(m.errors).length) return;
  const r = await stepChecked(s, m, spec, at, vis, step, remote);
  if (r !== 'ok') return;
  const next = spec.steps.findIndex((_st, j) => j > step && vis.some((f) => at.get(f.key) === j));
  if (next >= 0) m.step = next;
  tr(s, '단계', `${step + 1}단계 확인 → ${(m.step ?? step) + 1}단계`);
}

export async function submitForm(s: Session, mi: number) {
  const m = s.msgs[mi], n = formNodeOf(s, m); if (!n) return;
  m.errors = {};
  if (m.check) delete m.check.error;
  Object.values(m.stepCheck ?? {}).forEach((x) => delete x.error);
  const spec = formSpec(n.cfg);
  const fields = spec.fields, at = stepOfKeys(spec);
  m.values = serverValues(m, fields, acceptedValues(fields, m.values || {}));
  const vis = fields.filter((f) => fieldVisible(f, m.values!, s));
  // 숨겨진 항목의 값은 버린다 — 화면이 들고 있던 값이 저장되지 않게(서버가 보이는지 다시 판정한다)
  dropHidden(s, m, fields, vis);
  // 단계형이면 오류가 난 항목 가운데 가장 앞 단계로 화면을 돌린다
  const backTo = (keys: string[]) => { if (spec.steps.length && keys.length) m.step = Math.min(...keys.map((k) => at.get(k) ?? 0)); };
  const remote = await fieldsChecked(s, m, fields, vis);
  maskEchoErrors(s, m, vis);
  if (Object.keys(m.errors).length) { backTo(Object.keys(m.errors)); return; }
  // 단계 검증 — 통과 기록과 지문이 같은 단계는 다시 부르지 않는다
  for (let i = 0; i < spec.steps.length; i++) {
    if (!vis.some((f) => at.get(f.key) === i)) continue;
    const r = await stepChecked(s, m, spec, at, vis, i, remote);
    if (r === 'closed') return;
    if (r === 'stop') { m.step = i; return; }
  }
  // 저장할 값을 먼저 만든다 — 제출 시 검증이 있으면 통과한 뒤에만 변수 · 화면 값에 넣는다
  const { stored, raw, read, shown } = storedValues(m, vis, remote);
  // 단계 검증이 받은 값 — 단계 차례대로, 뒤가 앞을 덮는다
  spec.steps.forEach((_st, i) => Object.assign(stored, m.stepVars?.[i] ?? {}));
  if (spec.check) {
    const out = await checkOnce(s, m, (m.check ??= { tries: 0, calls: 0 }), spec.check, vis, stored, raw, ownNames(fields), '제출 시', vis.filter((f) => f.type === 'idv').map((f) => f.key));
    if (!out.ok) {
      if (!out.closed && spec.steps.length) m.step = spec.check.field && m.errors[spec.check.field] ? at.get(spec.check.field) ?? 0 : Math.max(...vis.map((f) => at.get(f.key) ?? 0));
      return;
    }
    Object.assign(stored, out.vars);
  }
  Object.assign(m.values, read);
  Object.assign(s.vars, stored);
  // 가려서 넣은 휴대폰 · 사업자등록번호 · 이메일은 원문을 암호문으로 보관한다(F-4h) — 「원본 보내기」 도구가 이 변수를 받을 때만 풀어 쓴다.
  // 이 턴에 바로 이어지는 도구 노드도 변수의 가린 값을 읽으므로, 턴 끝이 아니라 여기서 넣는다
  keepPrivate(s, vis.filter(keptPrivate).map((f): [string, string] => [raw[f.key] ?? '', String(s.vars[f.key] ?? '')]).filter(([r, hidden]) => r && hidden.includes('*')));
  tr(s, '저장', vis.map((f) => f.key).join(', ') + ' (개인정보는 가려서 저장)');
  closeForm(m, 'done');
  // 낸 값을 「나」의 말풍선으로 남긴다(가린 값 · 표시명) — 폼 설정에서 끄면 완료 카드만 남는다
  if (spec.echo) say(s, 'me', shown.join(' · '));
  s.wait = null;
  await follow(s, m.flow!, m.node!, '완료');
}

/** 원문을 보관하는 폼 항목 — 휴대폰 인증 · 사업자등록번호 칸과, 마스킹 유형이 전화번호 · 사업자등록번호 · 이메일인 칸(말로 받은 값과 같은 세 유형만) */
const KEPT_MASKS = new Set(['phone', 'bizno', 'email']);
const keptPrivate = (f: FormField): boolean => f.type === 'phone_verify' || f.type === 'bizno' || (KEPT_MASKS.has(f.mask) && !f.keepRaw);

/** 시스템 오류일 때 고객에게 보일 문구 — 까닭(시간 초과 · 허용 호스트 밖 …)은 실행 기록에만 남긴다 */
export const CHECK_SYSTEM_TEXT = '지금은 확인할 수 없어요. 잠시 뒤 다시 눌러 주세요.';
/** 실패 응답에서 꺼낸 문구 — 글자만(태그 · 줄바꿈 정리), 200자까지 */
const checkMessage = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, FORM_LIMITS.checkText);
/** 도구를 부를 길 — 예시 API 도구는 흉내 응답, 등록 도구는 안전한 가져오기. 바깥 가져오기를 하지 않는 대화(읽기 전용 데모의 미리보기)는 예시 API 도구만 */
const httpOf = (s: Pick<Session, 'offline'>, sample: boolean): ToolHttp => (sample ? sampleHttp : s.offline ? () => Promise.reject(new Error('미리보기에서는 바깥 API 를 부르지 않습니다')) : toolHttp);

/** 폼을 닫는다 — 닫힌 까닭을 남기고, API 선택지 보관은 지운다(대화 상태를 키우지 않는다) */
function closeForm(m: Msg, why: FormClosedBy) {
  m.done = true; m.closed = why;
  delete m.remote; delete m.lists; delete m.idv; delete m.passed; delete m.stepCheck; delete m.stepVars; delete m.adjusted; delete m.step;
}

/* ── API 선택지 ── */

/** API 선택지의 고객 문구 — 까닭(시간 초과 · 5xx …)은 실행 기록에만 남긴다 */
export const REMOTE_TEXT = {
  error: '목록을 불러오지 못했어요. 다시 시도해 주세요.',
  limit: '지금은 목록을 불러올 수 없어요. 잠시 뒤 처음부터 다시 해 주세요.',
  outside: '목록에서 다시 골라 주세요.',
  retry: '목록을 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요.',
} as const;
/** 보기 하나의 값 — 글자 · 숫자만, 태그를 빼고 100자까지 */
const optionText = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, FORM_LIMITS.remoteText);

/** 응답에서 보기를 꺼낸다 — 목록 위치가 배열이 아니면 null. 저장값이 빈 줄 · 겹친 줄은 버리고 100개까지(넘으면 cut) */
export function optionRows(src: ChoiceSource, data: unknown, date = false): { rows: RemoteRow[]; cut: boolean } | null {
  const list = pathGet(data, src.list);
  if (!Array.isArray(list)) return null;
  const rows: RemoteRow[] = [], seen = new Set<string>();
  const max = date ? FORM_LIMITS.remoteDates : FORM_LIMITS.remoteRows;
  let cut = false;
  for (const it of list) {
    // 날짜는 정한 형식으로 읽어 YYYY-MM-DD 로(못 읽는 줄은 버린다), 표시명도 같은 값
    const value = date ? dateAs(optionText(pathGet(it, src.value)), src.dateFormat) : optionText(pathGet(it, src.value));
    if (!value || seen.has(value)) continue;
    if (rows.length >= max) { cut = true; break; }
    seen.add(value);
    const keep = keepOf(src, it);
    rows.push({ value, label: date ? value : optionText(pathGet(it, src.label || src.value)) || value, ...(keep ? { keep } : {}) });
  }
  return { rows, cut };
}
/** 받은 날짜를 형식대로 읽어 YYYY-MM-DD 로 — 형식이 다르거나 없는 날(2월 30일)이면 빈 값 */
export function dateAs(text: string, format: string): string {
  const pattern: Record<string, RegExp> = { 'YYYY-MM-DD': /^(\d{4})-(\d{2})-(\d{2})$/, YYYYMMDD: /^(\d{4})(\d{2})(\d{2})$/, 'YYYY.MM.DD': /^(\d{4})\.(\d{2})\.(\d{2})$/, 'YYYY/MM/DD': /^(\d{4})\/(\d{2})\/(\d{2})$/ };
  const m = (pattern[format || 'YYYY-MM-DD'] ?? pattern['YYYY-MM-DD']).exec(text.trim());
  if (!m) return '';
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const day = new Date(Date.UTC(y, mo - 1, d));
  return day.getUTCFullYear() === y && day.getUTCMonth() === mo - 1 && day.getUTCDate() === d ? `${m[1]}-${m[2]}-${m[3]}` : '';
}
/** 줄에서 「함께 저장할 값」을 꺼낸다 — 글자 · 숫자만, 앞뒤 공백을 덜고 500자까지(넘거나 비거나 객체 · 배열이면 그 이름은 두지 않는다) */
function keepOf(src: ChoiceSource, it: unknown): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const k of src.keep) {
    const v = pathGet(it, k.path);
    const text = typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
    if (text && text.length <= FORM_LIMITS.keepValue) out[k.key] = text;
  }
  return Object.keys(out).length ? out : undefined;
}
/** 성공 조건 — 없으면(경로가 비면) 통과. 응답 경로의 값을 글자로 바꿔 견준다. 다르면 실행 기록에 남길 까닭 */
export function okMismatch(src: Pick<ChoiceSource, 'ok'>, data: unknown): string | null {
  if (!src.ok?.path) return null;
  const v = pathGet(data, src.ok.path);
  const got = v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return got === src.ok.value ? null : `성공 조건 불일치(${src.ok.path} = ${got.length > 40 ? got.slice(0, 40) + '…' : got || '없음'})`;
}

const varText = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
/** 도구에 보낼 입력 — 이 폼 항목이면 화면이 낸 값, 아니면 대화 변수. empty 는 값이 빈 이 폼 항목 */
function optionInputs(s: Session, src: ChoiceSource, keys: Set<string>, values: Record<string, string>): { inputs: Record<string, string>; empty: string[] } {
  const inputs: Record<string, string> = {}, empty: string[] = [];
  for (const [label, from] of Object.entries(src.inputs)) {
    const v = keys.has(from) ? String(values[from] ?? '').trim() : varText(s.vars[from]);
    if (keys.has(from) && !v) empty.push(from);
    inputs[label] = v;
  }
  return { inputs, empty };
}
/** 쓴 입력값의 대조 값 — 도구와 입력(이름 차례)을 묶는다 */
const optionsSig = (tool: string, inputs: Record<string, string>) => optionsKey(JSON.stringify([tool, Object.entries(inputs).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))]));
const shownOf = (src: ChoiceSource, rows: RemoteRow[], date = false): Pick<RemoteEntry, 'state' | 'text'> => (rows.length ? { state: 'ok' } : { state: 'empty', text: src.emptyText || (date ? DATE_EMPTY_TEXT : EMPTY_TEXT) });

/** 도구를 불러 보기를 꺼낸다. 원본 보내기가 꺼진 도구는 개인정보를 가려 보낸다(제출 시 검증과 같은 규칙) */
async function fetchOptions(offline: boolean, src: ChoiceSource, inputs: Record<string, string>, date = false, s?: Session): Promise<{ name: string; res?: { status: number; data: unknown } } & ({ ok: true; rows: RemoteRow[]; cut: boolean } | { ok: false; why: string })> {
  const found = apiToolOf(src.tool), tool = found?.tool;
  if (!found || !tool) return { ok: false, name: src.tool, why: `도구 「${src.tool}」가 없음` };
  const sent = tool.raw ? revealAll(s, inputs) : labelInputs(s, tool.name, inputs);
  let res: { status: number; data: unknown };
  try { res = await requestTool(tool, sent, httpOf({ offline }, found.sample)); } catch (error) { return { ok: false, name: tool.name, why: error instanceof Error ? error.message : String(error) }; }
  if (res.status < 200 || res.status >= 300) return { ok: false, name: tool.name, res, why: String(res.status) };
  const mismatch = okMismatch(src, res.data);
  if (mismatch) return { ok: false, name: tool.name, res, why: `${res.status} · ${mismatch}` };
  const got = optionRows(src, res.data, date);
  if (!got) return { ok: false, name: tool.name, res, why: `${res.status} · 「${src.list || '(응답 전체)'}」가 목록이 아님` };
  return { ok: true, name: tool.name, res, ...got };
}
const countText = (rows: RemoteRow[], cut: boolean, date = false) => (rows.length ? `${rows.length}개` : '0건') + (cut ? ` · ${date ? FORM_LIMITS.remoteDates : FORM_LIMITS.remoteRows}개로 자름` : '');

/**
 * API 선택지 조회(form_options) — 화면이 보낸 이 폼 항목 값으로 도구를 불러 보기를 폼 메시지에 보관한다. 대화 변수 · 폼 값(m.values)은 바꾸지 않는다.
 * 이 폼 입력이 비었거나 상위값이 상위 보기 밖이면 부르지 않고 wait, 최근 입력 5개 안에 같은 입력으로 10분 안에 불러 둔 것이 있으면 그것을, 폼 하나에서 30번을 넘으면 부르지 않고 error
 */
export async function loadOptions(s: Session, mi: number, key: string, given: Record<string, string>) {
  const m = s.msgs[mi], n = m && formNodeOf(s, m);
  if (!n) return;
  const fields = formSpec(n.cfg).fields, f = fields.find((x) => x.key === key), src = f?.source;
  if (!f || !src) return;
  if (f.type === 'list') return loadList(s, mi, f, fields, given);
  const date = f.type === 'date';
  const remote = m.remote ??= { calls: 0, by: {} };
  const own = Object.fromEntries(remoteInputs(f, fields).map((k) => [k, String(given[k] ?? '').trim()]));
  const cache = cacheOf(remote.by[key]);
  const put = (e: Partial<RemoteEntry>) => { remote.by[key] = { cache, rows: [], state: 'wait', for: own, ...e }; };
  const keys = new Set(fields.map((x) => x.key));
  const { inputs, empty } = optionInputs(s, src, keys, own);
  // 상위값이 상위의 지금 보기 안에 있어야 한다(상위가 API 면 보관한 목록)
  const p = f.parent ? fields.find((x) => x.key === f.parent) : undefined;
  if (p) {
    const pv = own[p.key] ?? '';
    const known = p.source ? (remote.by[p.key]?.rows ?? []) : p.choices;
    if (!pv || !known.some((c) => c.value === pv)) return put({ state: 'wait', text: `먼저 「${p.label}」${eulreul(p.label)} 골라 주세요.` });
  }
  if (empty.length) {
    const e = fields.find((x) => x.key === empty[0])!;
    return put({ state: 'wait', text: `먼저 「${e.label}」${eulreul(e.label)} ${CHOICE_TYPES.includes(e.type) ? '골라' : '입력해'} 주세요.` });
  }
  const sig = optionsSig(src.tool, inputs);
  // 최근 입력 5개 안에 같은 입력으로 10분 안에 불러 둔 것이 있으면 부르지 않고(한도에 세지 않음, 한도 뒤에도) 그것을 쓴다
  const hit = cachedRows(cache, sig);
  if (hit) return put({ rows: hit, ...shownOf(src, hit, date) });
  if (remote.calls >= FORM_LIMITS.remoteCalls) {
    tr(s, '선택지', `${apiToolOf(src.tool)?.tool.name ?? src.tool} → 오류 · 조회 ${FORM_LIMITS.remoteCalls}번 넘음`);
    return put({ state: 'error', text: REMOTE_TEXT.limit, final: true });
  }
  remote.calls += 1;
  const got = await fetchOptions(!!s.offline, src, inputs, date, s);
  if (!got.ok) { tr(s, '선택지', `${got.name} → 오류 · ${got.why}`); return put({ state: 'error', text: REMOTE_TEXT.error }); }
  tr(s, '선택지', `${got.name} → ${countText(got.rows, got.cut, date)}`);
  remember(cache, sig, got.rows);
  put({ rows: got.rows, ...shownOf(src, got.rows, date) });
}

/** 보관(예전 모양 { sig, at, rows } 는 하나짜리 보관으로 읽는다) */
function cacheOf(e: RemoteEntry | undefined): RemoteCached[] {
  if (!e) return [];
  if (Array.isArray(e.cache)) return e.cache;
  const old = e as unknown as Partial<RemoteCached>;
  return old.sig && old.at ? [{ sig: old.sig, at: old.at, rows: old.rows ?? [] }] : [];
}
/** 같은 입력으로 10분 안에 불러 둔 목록 — 찾으면 가장 최근으로 옮긴다 */
function cachedRows(cache: RemoteCached[], sig: string): RemoteRow[] | undefined {
  const i = cache.findIndex((c) => c.sig === sig && Date.now() - c.at < FORM_LIMITS.remoteTtlMs);
  if (i < 0) return undefined;
  const [c] = cache.splice(i, 1);
  cache.push(c);
  return c.rows;
}
/** 성공한 목록을 보관한다 — 같은 입력은 바꾸고, 5개를 넘으면 오래된 것부터 버린다 */
function remember(cache: RemoteCached[], sig: string, rows: RemoteRow[]) {
  const i = cache.findIndex((c) => c.sig === sig);
  if (i >= 0) cache.splice(i, 1);
  cache.push({ sig, at: Date.now(), rows });
  while (cache.length > REMOTE_CACHE_SIZE) cache.shift();
}

/**
 * 제출할 때 API 선택지 값을 다시 본다 — 낸 값으로 만든 대조 값이 최근 보관 5개 중 하나와 같고 10분 안이면 그 목록을, 아니면 서버가 다시 부른다(30번 한도에 셈).
 * 목록에 없으면 「목록에서 다시 골라 주세요.」, 다시 부르지 못하면 「잠시 뒤 다시 눌러 주세요.」. 상위가 API 인 하위는 상위가 통과한 뒤에 본다. labels 는 목록의 표시명
 */
async function remoteChecked(s: Session, m: Msg, fields: FormField[], vis: FormField[], values: Record<string, string>): Promise<{ errors: Record<string, string>; labels: Record<string, string>; keeps: Record<string, string> }> {
  const errors: Record<string, string> = {}, labels: Record<string, string> = {}, keeps: Record<string, string> = {};
  const keys = new Set(fields.map((x) => x.key));
  for (const f of vis) {
    const src = f.source, date = f.type === 'date';
    // 날짜는 읽은 날(YYYY-MM-DD)로 견준다 — 화면이 어떤 꼴로 보내도 같은 날이면 같다
    const typed = String(values[f.key] ?? '').trim(), read = date && typed ? readDate(typed) : null, v = date ? (read ? isoDay(read) : '') : typed;
    // 폼 안 목록(API)은 목록 쪽(listsChecked)이 그린 줄로 따로 본다 — 여기서 선택지로 다시 대조하면 저장값 경로가 비어 늘 목록 밖이 된다
    if (f.type === 'list' || !src || !v || (f.parent && errors[f.parent])) continue;
    const { inputs, empty } = optionInputs(s, src, keys, values);
    let rows: RemoteRow[] | null = [];
    if (!empty.length) {
      const remote = m.remote ??= { calls: 0, by: {} };
      const sig = optionsSig(src.tool, inputs), cache = cacheOf(remote.by[f.key]), hit = cachedRows(cache, sig);
      if (hit) rows = hit;
      else if (remote.calls >= FORM_LIMITS.remoteCalls) rows = null;
      else {
        remote.calls += 1;
        const got = await fetchOptions(!!s.offline, src, inputs, date, s);
        tr(s, '선택지', `${got.name} → ${got.ok ? countText(got.rows, got.cut, date) : `오류 · ${got.why}`} (제출 때 다시 불러옴)`);
        rows = got.ok ? got.rows : null;
        if (got.ok) {
          remember(cache, sig, got.rows);
          remote.by[f.key] = { cache, rows: got.rows, ...shownOf(src, got.rows, date), for: Object.fromEntries(remoteInputs(f, fields).map((k) => [k, String(values[k] ?? '').trim()])) };
        }
      }
    }
    const row = v ? rows?.find((r) => r.value === v) : undefined;
    // 함께 저장할 값은 지금 설정의 이름만(설정을 바꾸기 전에 보관한 줄의 옛 이름은 쓰지 않는다)
    if (row) { labels[f.key] = row.label; for (const k of src.keep) if (row.keep?.[k.key]) keeps[k.key] = row.keep[k.key]; continue; }
    errors[f.key] = rows ? REMOTE_TEXT.outside : REMOTE_TEXT.retry;
    tr(s, '선택지', `재검증 「${f.label}」 → ${rows ? '목록 밖' : '오류'}`);
  }
  return { errors, labels, keeps };
}

/**
 * 관리자 설정 창의 [시험 호출] — 항목 설정과 도구 입력마다 넣은 시험 값으로 도구를 불러 꺼낸 보기(앞 10개) · 개수 · 상태를 돌려준다. 저장 · 횟수 셈 없음.
 * 지금 봇(withBot) 안에서 부른다 — 도구는 봇의 등록 도구 · 예시 API 도구
 */
export async function probeOptions(src: ChoiceSource, given: Record<string, string>, offline = false, date = false): Promise<{ state: 'ok' | 'empty' | 'error'; count: number; choices: RemoteRow[]; text?: string; why?: string; cut?: boolean } & BodyShown> {
  const inputs = Object.fromEntries(Object.keys(src.inputs).map((label) => [label, String(given[label] ?? '').trim()]));
  const got = await fetchOptions(offline, src, inputs, date);
  const seen = got.res ? bodyShown(got.res) : {};
  if (!got.ok) return { state: 'error', count: 0, choices: [], text: REMOTE_TEXT.error, why: got.why, ...seen };
  const shown = shownOf(src, got.rows, date);
  return { state: shown.state as 'ok' | 'empty', count: got.rows.length, choices: got.rows.slice(0, 10), ...(shown.text ? { text: shown.text } : {}), ...(got.cut ? { cut: true } : {}), ...seen };
}

/* ── 주소 찾기 ── */

export const ADDRESS_TEXT = {
  short: '두 글자 이상 적어 주세요.',
  empty: '찾은 주소가 없어요. 도로명이나 건물 이름으로 다시 찾아 주세요.',
  error: '주소를 찾지 못했어요. 다시 찾아 주세요.',
} as const;

/** 도구를 불러 주소 줄을 꺼낸다 — 원본 보내기가 꺼진 도구는 검색어를 가려 보낸다. road 가 빈 줄 · road · zip 이 겹친 줄은 버리고 20개까지 */
async function fetchAddress(offline: boolean, k: AddressSearch, query: string, s?: Session): Promise<{ name: string; res?: { status: number; data: unknown } } & ({ ok: true; rows: AddressRow[] } | { ok: false; why: string })> {
  const found = apiToolOf(k.tool), tool = found?.tool;
  if (!found || !tool) return { ok: false, name: k.tool, why: `도구 「${k.tool}」가 없음` };
  let res: { status: number; data: unknown };
  try { res = await requestTool(tool, tool.raw ? revealAll(s, { [k.input]: query }) : labelInputs(s, tool.name, { [k.input]: query }), httpOf({ offline }, found.sample)); } catch (error) { return { ok: false, name: tool.name, why: error instanceof Error ? error.message : String(error) }; }
  if (res.status < 200 || res.status >= 300) return { ok: false, name: tool.name, res, why: String(res.status) };
  const mismatch = okMismatch(k, res.data);
  if (mismatch) return { ok: false, name: tool.name, res, why: `${res.status} · ${mismatch}` };
  const list = pathGet(res.data, k.list);
  if (!Array.isArray(list)) return { ok: false, name: tool.name, res, why: `${res.status} · 「${k.list || '(응답 전체)'}」가 목록이 아님` };
  const rows: AddressRow[] = [], seen = new Set<string>();
  for (const it of list) {
    if (rows.length >= FORM_LIMITS.addressRows) break;
    const row = { road: optionText(pathGet(it, k.road)), zip: k.zip ? optionText(pathGet(it, k.zip)) : '', sub: k.sub ? optionText(pathGet(it, k.sub)) : '' };
    const sig = `${row.road}|${row.zip}`;
    if (!row.road || seen.has(sig)) continue;
    seen.add(sig);
    rows.push(row);
  }
  return { ok: true, name: tool.name, res, rows };
}

/**
 * 주소 찾기(form_address) — 검색어로 도구를 불러 결과를 폼 메시지에 둔다. 폼 값 · 변수는 바꾸지 않고, 검색어는 어디에도 남기지 않는다.
 * 2자 미만이면 부르지 않고 wait, 선택지 조회와 같은 30번 한도를 함께 센다. 보관하지 않는다(같은 검색어도 다시 부른다)
 */
export async function searchAddress(s: Session, mi: number, key: string, query: string) {
  const m = s.msgs[mi], n = m && formNodeOf(s, m);
  if (!n) return;
  const f = formSpec(n.cfg).fields.find((x) => x.key === key), k = f?.search;
  if (!f || !k) return;
  const remote = m.remote ??= { calls: 0, by: {} };
  const addr = remote.addr ??= {};
  const q = query.trim();
  if ([...q].length < 2) { addr[key] = { state: 'wait', rows: [], text: ADDRESS_TEXT.short }; return; }
  if (remote.calls >= FORM_LIMITS.remoteCalls) {
    tr(s, '주소 찾기', `${apiToolOf(k.tool)?.tool.name ?? k.tool} → 오류 · 조회 ${FORM_LIMITS.remoteCalls}번 넘음`);
    addr[key] = { state: 'error', rows: [], text: REMOTE_TEXT.limit, final: true };
    return;
  }
  remote.calls += 1;
  const got = await fetchAddress(!!s.offline, k, q, s);
  if (!got.ok) { tr(s, '주소 찾기', `${got.name} → 오류 · ${got.why}`); addr[key] = { state: 'error', rows: [], text: ADDRESS_TEXT.error }; return; }
  tr(s, '주소 찾기', `${got.name} → ${got.rows.length}건`);
  addr[key] = got.rows.length ? { state: 'ok', rows: got.rows } : { state: 'empty', rows: [], text: ADDRESS_TEXT.empty };
}

/** 관리자 설정 창의 주소 찾기 [시험 호출] — 저장 · 횟수 셈 없음. 응답 보기를 함께 */
export async function probeAddress(k: AddressSearch, query: string, offline = false): Promise<{ state: 'ok' | 'empty' | 'error'; count: number; rows: AddressRow[]; text?: string; why?: string } & BodyShown> {
  const got = await fetchAddress(offline, k, query.trim());
  const seen = got.res ? bodyShown(got.res) : {};
  if (!got.ok) return { state: 'error', count: 0, rows: [], text: ADDRESS_TEXT.error, why: got.why, ...seen };
  return got.rows.length ? { state: 'ok', count: got.rows.length, rows: got.rows, ...seen } : { state: 'empty', count: 0, rows: [], text: ADDRESS_TEXT.empty, ...seen };
}

/** 시험 호출이 함께 돌려주는 응답 보기 — 관리자가 경로를 눌러 넣는 데 쓴다. 저장 · 실행 기록에 남기지 않는다 */
export interface BodyShown { status?: number; body?: unknown; bodyCut?: true }
/** 응답 보기의 크기 상한(JSON 바이트) */
export const BODY_SHOWN_BYTES = 8 * 1024;
/** 받은 응답을 보기로 — 글자 값은 개인정보를 가리고(키 이름은 그대로), JSON 으로 8KB 에 맞춰 뒤를 덜어 낸다(늘 올바른 JSON 값) */
export function bodyShown(res: { status: number; data: unknown }): BodyShown {
  if (res.data === undefined) return { status: res.status };
  const room = { left: BODY_SHOWN_BYTES, cut: false };
  const body = fitJson(res.data, room);
  return { status: res.status, body: body === undefined ? null : body, ...(room.cut ? { bodyCut: true as const } : {}) };
}
const bytesOf = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
/** 앞에서부터 남은 바이트 안에 담는다 — 넘는 원소 · 키는 빼고, 긴 글자는 자른다. 못 담으면 undefined */
function fitJson(v: unknown, room: { left: number; cut: boolean }, depth = 0): unknown {
  if (v === null || typeof v === 'boolean' || typeof v === 'number') {
    const n = bytesOf(v);
    if (n > room.left) { room.cut = true; return undefined; }
    room.left -= n;
    return v;
  }
  if (typeof v === 'string') {
    let text = maskForModel(v);
    if (bytesOf(text) > room.left) {
      room.cut = true;
      // 따옴표 · 말줄임표 자리를 남기고 글자 단위로 자른다
      const chars = [...text];
      let lo = 0, hi = chars.length;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (bytesOf(chars.slice(0, mid).join('') + '…') <= room.left) lo = mid; else hi = mid - 1; }
      if (!lo) return undefined;
      text = chars.slice(0, lo).join('') + '…';
    }
    room.left -= bytesOf(text);
    return text;
  }
  if (typeof v !== 'object' || depth >= 32) { room.cut = true; return undefined; }
  if (room.left < 2) { room.cut = true; return undefined; }
  room.left -= 2; // [] 또는 {}
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    for (const x of v) {
      if (out.length && room.left < 1) { room.cut = true; break; }
      if (out.length) room.left -= 1; // 쉼표
      const y = fitJson(x, room, depth + 1);
      if (y === undefined) { if (out.length) room.left += 1; room.cut = true; break; }
      out.push(y);
    }
    return out;
  }
  const out: Record<string, unknown> = {};
  let first = true;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    const head = bytesOf(k) + 1 + (first ? 0 : 1); // "키": 와 쉼표
    if (head >= room.left) { room.cut = true; break; }
    room.left -= head;
    const y = fitJson(x, room, depth + 1);
    if (y === undefined) { room.left += head; room.cut = true; break; }
    out[k] = y;
    first = false;
  }
  return out;
}

/**
 * 제출 시 검증 — 등록 도구를 불러 판정한다. 입력은 이 폼의 항목(저장할 값)이나 앞에서 만든 대화 변수다.
 * 원본을 받는 도구(raw)가 아니면 가린 값을 보낸다(항목의 마스킹 · 휴대폰 · 사업자등록번호, 그리고 언어 모델에 보낼 때와 같은 가리기).
 * 판정: 2xx + 통과 값 → 통과, 2xx 인데 다름 · 4xx → 업무 실패(응답의 문구), 시간 초과 · 5xx · 그 밖 → 시스템 오류
 */
async function runCheck(s: Session, st: CheckState, k: FormCheck, own: Set<string>, stored: Record<string, unknown>, raw: Record<string, string>): Promise<{ ok: true; vars: Record<string, unknown> } | { ok: false; kind: 'check' | 'system'; text: string }> {
  const found = apiToolOf(k.tool), tool = found?.tool;
  // 실패 문구 · 까닭에 보낸 원문이 되돌아와도(「010-1234-5678 은 없는 번호」) 폼 상태 · 실행 기록에는 가린 모양으로 남긴다
  let sentRaw: Record<string, string> = {};
  const fail = (kind: 'check' | 'system', said: string, why: string) => { const text = hideEchoed(sentRaw, said); tr(s, '검증', `${tool?.name ?? k.tool} → ${kind === 'check' ? '실패' : '시스템 오류'} · ${why}`); return { ok: false as const, kind, text }; };
  if (!found || !tool) return fail('system', CHECK_SYSTEM_TEXT, `도구 「${k.tool}」가 없음`);
  if (st.calls >= FORM_LIMITS.checkCalls) return fail('system', CHECK_SYSTEM_TEXT, `부른 횟수 상한(${FORM_LIMITS.checkCalls}번)`);
  st.calls += 1;
  const given = Object.fromEntries(Object.entries(k.inputs).map(([label, src]) => [label, own.has(src) ? String((tool.raw ? raw[src] : stored[src]) ?? '') : String(s.vars[src] ?? '')]));
  const inputs = tool.raw ? revealAll(s, given) : labelInputs(s, tool.name, given);
  if (tool.raw) sentRaw = inputs;
  let res: { status: number; data: unknown };
  try { res = await requestTool(tool, inputs, httpOf(s, found.sample)); } catch (error) { return fail('system', CHECK_SYSTEM_TEXT, error instanceof Error ? error.message : String(error)); }
  if (res.status >= 200 && res.status < 300) {
    if (!k.pass.path || String(pathGet(res.data, k.pass.path) ?? '') === k.pass.value) {
      const vars = Object.fromEntries(k.map.filter((x) => x.key && x.path).map((x) => { const v = pathGet(res.data, x.path); return [x.key, v === null || v === undefined || typeof v === 'object' ? '' : String(v).slice(0, FORM_LIMITS.value)]; }));
      tr(s, '검증', `${tool.name} → 통과(${res.status})`);
      return { ok: true, vars: tool.raw ? hideEchoed(inputs, vars) : vars };
    }
    return fail('check', (k.messagePath && checkMessage(pathGet(res.data, k.messagePath))) || k.failText, `${res.status} · ${k.pass.path}=${String(pathGet(res.data, k.pass.path) ?? '(없음)').slice(0, 40)}`);
  }
  if (res.status >= 400 && res.status < 500) return fail('check', (k.messagePath && checkMessage(pathGet(res.data, k.messagePath))) || k.failText, `${res.status}`);
  return fail('system', CHECK_SYSTEM_TEXT, `${res.status}`);
}

export async function exitForm(s: Session, mi: number) {
  const m = s.msgs[mi]; noteEvent(s, 'stop', { flow: m.flow!, node: m.node! }, 'leave');
  closeForm(m, 'exit'); say(s, 'me', '나가기'); s.wait = null; await follow(s, m.flow!, m.node!, '나가기');
}

/**
 * 폼에 넣은 번호로 새 인증번호를 만든다. 번호 원문은 인증 상태에 남기지 않고 대조 값(phoneKey)만 남긴다.
 * 인증번호도 대조 값과 만료 시각만 남긴다. 다만 문자를 보내지 않는 시험 방식에서는 화면에 보여 줘야 하므로, 인증을 마칠 때까지 원문(shown)을 함께 둔다.
 * 다시 받으면 앞의 인증번호는 못 쓴다.
 */
export function sendCode(s: Session, mi: number, key: string) {
  const m = s.msgs[mi], v = digitsOf(m.values![key]), before = m.verify![key] || {};
  const f = verifyFieldOf(s, m, key);
  if (!/^010\d{8}$/.test(v)) { m.errors![key] = '010으로 시작하는 11자리 번호를 넣어 주세요.'; return; }
  if ((before.sends || 0) >= CODE_MAX_SENDS) { m.errors![key] = `인증번호는 ${CODE_MAX_SENDS}번까지 받을 수 있어요. 「나가기」 후 처음부터 다시 해 주세요.`; return; }
  // 다시 받기 간격 — 항목 설정(기본 0초). 문자 비용 · 남용을 막는다
  const wait = Math.ceil(((before.at || 0) + f.verify.resendSec * 1000 - Date.now()) / 1000);
  if (before.sent && wait > 0) { m.errors![key] = `${wait}초 뒤에 다시 받을 수 있어요.`; return; }
  const code = newCode(), to = phoneKey(v);
  delete m.errors![key];
  m.verify![key] = { sent: true, ok: false, tries: before.tries || 0, sends: (before.sends || 0) + 1, to, code: codeKey(to, code), at: Date.now(), until: Date.now() + f.verify.ttlMin * 60_000, ...(CODE_DELIVERY === 'screen' ? { shown: code } : {}) };
  // 실행 기록에는 인증번호를 적지 않는다 — 관리자의 대화 기록으로 나간다
  tr(s, '인증', CODE_DELIVERY === 'screen' ? '인증번호를 만듦(문자를 보내지 않고 화면에 보여 줌)' : '인증번호 발송');
}

/** 휴대폰 인증 항목의 설정(횟수 · 유효 시간 · 다시 받기 간격) — 없으면 기본값 */
function verifyFieldOf(s: Session, m: Msg, key: string): FormField {
  const n = formNodeOf(s, m);
  return formSpec(n?.cfg ?? {}).fields.find((x) => x.key === key) ?? formSpec({ fields: [{ key, type: 'phone_verify' }] }).fields[0];
}

/** 받은 인증번호를 확인한다. 맞으면 인증번호(대조 값 · 원문)는 대화 상태에서 지운다. 정한 횟수만큼 틀리면 「인증 3회 실패」 출구(출구 이름은 그대로 둔다) */
export async function checkCode(s: Session, mi: number, key: string, code: string) {
  const m = s.msgs[mi], vs = m.verify![key];
  if (!vs || !vs.sent) return;
  const f = verifyFieldOf(s, m, key);
  if (!vs.code || !vs.to || (vs.until || 0) < Date.now()) {
    delete vs.code; delete vs.shown; delete vs.until;
    m.errors![key] = '인증번호가 만료됐어요. 다시 받아 주세요.'; tr(s, '인증', '만료'); return;
  }
  if (codeMatches(vs.to, String(code).trim(), vs.code)) {
    vs.ok = true; delete vs.code; delete vs.shown; delete vs.until; delete m.errors![key]; tr(s, '인증', '확인 완료');
    s.verified = { at: Date.now(), kind: 'phone', key, to: vs.to, hint: maskPhone(m.values?.[key] ?? '') };
    return;
  }
  vs.tries = (vs.tries || 0) + 1;
  if (vs.tries >= f.verify.tries) { delete vs.code; delete vs.shown; delete vs.until; closeForm(m, 'verify_fail'); s.wait = null; tr(s, '인증', `${f.verify.tries}회 실패`); await follow(s, m.flow!, m.node!, '인증 3회 실패'); }
  else m.errors![key] = `인증번호가 맞지 않아요. ${f.verify.tries - vs.tries}번 더 시도할 수 있어요.`;
}

export async function pickItem(s: Session, mi: number, j: number, typed = false) {
  const m = s.msgs[mi], row = m.items![j] as Record<string, string>;
  const n = gOf(s, flowById(m.flow!)!).nodes.find((x) => x.id === m.node)!;
  const spec = listSpec(n.cfg, listColumnsOf);
  m.chosen = j; m.done = true;
  // 고른 번호(saveTo)와, 누른 항목의 값 전부({접두어}_{칸}) · 매핑. 다시 고르면 모든 칸을 다시 쓴다(없는 값은 빈 값)
  const picked = pickValues(spec, row);
  Object.assign(s.vars, picked);
  if (Object.keys(picked).length) tr(s, '고름', Object.entries(picked).map(([k, v]) => `${k}=${v}`).join(', ').slice(0, 300));
  // 고른 것을 「나」의 말풍선으로 남긴다(끌 수 있다) — 옛 설정의 예약 목록은 지점 · 회의실 · 일시, 그 밖은 말풍선에 쓸 칸(기본 첫 칸)
  if (spec.echo && !typed) {
    const legacyReservation = spec.legacy && n.cfg.source === 'reservations';
    say(s, 'me', legacyReservation ? `${row.branch} ${row.room} · ${row.when}` : String(row[spec.echoField] || row._id || row.no || j + 1));
  }
  s.wait = null;
  await follow(s, m.flow!, m.node!, '고름');
}

/**
 * 대화 하나에 쌓이는 그린 결과(목록 카드 · 웹 본문)의 상한. 넘치면 오래된 것부터 줄인다 — 목록은 카드를 비우고(고른 항목은 말풍선으로 남아 있다),
 * 웹 본문은 입구 카드만 남긴다(웹 콘텐츠 노드가 붙으면). 대화 상태는 DB 의 JSON 칸 하나에 저장되고, 대화 기록 · 통계가 상태 전체를 읽는다.
 */
export const SESSION_RICH_BUDGET = 192 * 1024;
export function compactRich(s: Session): void {
  const sizeOf = (m: Msg) => (m.list ? richBytes(m.list.cards) + m.list.css.length + richBytes(m.items ?? []) : 0) + (m.web ? richBytes(m.web.body) + (m.web.css?.length ?? 0) : 0) + (m.chart ? richBytes([m.chart.labels, m.chart.series]) : 0);
  let total = s.msgs.reduce((sum, m) => sum + sizeOf(m), 0);
  for (const [i, m] of s.msgs.entries()) {
    if (total <= SESSION_RICH_BUDGET) break;
    // 지금 기다리는 목록과 방금 그린 것은 줄이지 않는다
    if (s.wait?.m === i || i === s.msgs.length - 1) continue;
    const before = sizeOf(m);
    if (m.list && !m.list.compacted) {
      m.list = { ...m.list, cards: [], names: [], links: [], css: '', compacted: true };
      if (m.done) m.items = [];
    } else if (m.web && !m.web.compacted && m.web.body.length) {
      // 웹 본문은 입구(제목 · 앞부분 · 원문 링크)만 남긴다
      m.web = { ...m.web, body: [], compacted: true };
    } else if (m.chart && !m.chart.compacted && m.chart.labels.length) {
      // 차트는 한 줄 요약만 남긴다(제목 · 설명 · 요약)
      m.chart = { ...m.chart, labels: [], series: [], compacted: true };
    } else continue;
    total -= before - sizeOf(m);
  }
}

/* ── 폼 안 목록 항목 · 흉내 본인인증(계약 4-6) ── */

export const FORM_LIST_TEXT = { error: '목록을 불러오지 못했어요.' } as const;
export const IDV_TEXT = {
  need: '본인인증을 마쳐 주세요.',
  cancel: '창을 닫아 본인인증을 마치지 못했어요.',
  fail: '본인인증에 실패했어요. 다시 시도해 주세요.',
  expired: '시간이 지났어요. 다시 시도해 주세요.',
} as const;
/** 흉내 창의 가상 사람 세 명 — 실제 사람이 아니다. 고르면 서버가 그 자리에서 가려 저장하고 원문은 어디에도 남기지 않는다 */
export const IDV_PEOPLE = [
  { name: '홍길동', phone: '01012345678', birth: '1990-01-15' },
  { name: '김시험', phone: '01098765432', birth: '1985-07-03' },
  { name: '이예시', phone: '01055556666', birth: '2001-11-30' },
] as const;

const listScope = (mi: number, key: string) => `lf${mi}_${key}`;
const emptyDrawn = (k: FormList, scope: string): FormListState['drawn'] => ({ layout: k.layout, cols: k.cols, fold: foldOf(k.layout, k.cols), scope, css: '', cards: [], names: [] });
const cellOf = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');

/** 폼 목록 설정을 목록 노드 그리기(renderList) 모양으로 — 칸 값은 미리 꺼내 두므로 칸의 from 경로는 쓰지 않는다. 읽히는 이름은 표시값 칸 */
function formListSpec(k: FormList): ListSpec {
  return {
    legacy: false, from: 'var', source: '', fields: k.fields.map((f) => ({ key: f.key, label: f.label, type: f.type })), rows: [], maps: k.maps,
    layout: k.layout, cols: k.cols, max: k.max, html: k.html, css: k.css, title: '', emptyText: '', failText: '', failExit: false, elseExit: false, leaveExit: false,
    pick: 'next', saveTo: '', as: '', map: [], linkField: '', echo: false, echoField: k.label || k.value,
  };
}

/**
 * 받은 줄을 그린다 — 칸(직접 입력은 칸 key, 변수 · API 는 from 점 경로)을 꺼내 목록 노드처럼 그리고,
 * 그린 줄마다 저장값 · 표시값 · 함께 저장할 값만 남긴다(줄 원본의 다른 칸은 대화 상태에 두지 않는다)
 */
function drawFormList(s: Session, k: FormList, data: unknown[], scope: string, manual: boolean): Pick<FormListState, 'rows' | 'drawn'> {
  const spec = formListSpec(k);
  const cells = data.map((it) => Object.fromEntries(k.fields.map((f) => [f.key, cellOf(pathGet(it, manual ? f.key : f.from || f.key))])));
  const r = renderList(spec, listRows(spec, cells), s.vars, scope);
  const rows: RemoteRow[] = r.rows.map((row) => {
    const keep: Record<string, string> = {};
    for (const x of k.keep) {
      const v = (row[x.field] ?? '').trim();
      if (x.key && v && v.length <= FORM_LIMITS.keepValue) keep[x.key] = v;
    }
    return { value: (row[k.value] ?? '').trim(), label: (row[k.label || k.value] ?? '').trim(), ...(Object.keys(keep).length ? { keep } : {}) };
  });
  return { rows, drawn: { layout: k.layout, cols: k.cols, fold: foldOf(k.layout, k.cols), scope, css: r.css, cards: r.cards, names: r.names } };
}

/** 폼이 열릴 때 직접 입력 · 목록 변수의 줄을 한 번 만든다(변수는 그때 값). API 목록은 화면이 form_options 로 부른다 */
function openLists(s: Session, mi: number, fields: FormField[]) {
  const m = s.msgs[mi];
  for (const f of fields) {
    const k = f.list;
    if (f.type !== 'list' || !k) continue;
    const scope = listScope(mi, f.key), lists = (m.lists ??= {});
    if (k.from === 'api') { lists[f.key] = { state: 'wait', rows: [], chosen: null, drawn: emptyDrawn(k, scope) }; continue; }
    const data = k.from === 'manual' ? k.rows : s.vars[k.var];
    if (!Array.isArray(data)) {
      lists[f.key] = { state: 'error', rows: [], chosen: null, drawn: emptyDrawn(k, scope), text: FORM_LIST_TEXT.error };
      tr(s, '목록', `「${f.label}」 원본 「${k.var}」이 목록이 아님`);
      continue;
    }
    const drawn = drawFormList(s, k, data, scope, k.from === 'manual');
    lists[f.key] = { ...drawn, chosen: null, ...(drawn.rows.length ? { state: 'ok' } : { state: 'empty', text: k.emptyText || EMPTY_TEXT }) };
  }
}

/** 고른 줄 */
const chosenRow = (m: Msg, key: string): RemoteRow | undefined => {
  const l = m.lists?.[key];
  return l && l.chosen !== null ? l.rows[l.chosen] : undefined;
};

/** 목록 · 본인인증 항목의 값을 서버가 아는 것으로 채운다 — 목록은 고른 줄의 저장값, 본인인증은 마쳤으면 「예」 */
function serverValues(m: Msg, fields: FormField[], values: Record<string, string>): Record<string, string> {
  for (const f of fields) {
    if (f.type === 'list') values[f.key] = chosenRow(m, f.key)?.value ?? '';
    if (f.type === 'idv') values[f.key] = m.idv?.[f.key]?.state === 'done' ? FORM_YES : '';
  }
  return values;
}

/** 숨겨진 항목의 값을 버린다. 숨겨진 본인인증은 결과도 버린다(시작 횟수는 남긴다) */
function dropHidden(s: Session, m: Msg, fields: FormField[], vis: FormField[]) {
  fields.filter((f) => !vis.includes(f)).forEach((f) => {
    inputKeys([f]).forEach((k) => { delete m.values![k]; });
    const e = f.type === 'idv' ? m.idv?.[f.key] : undefined;
    if (e && e.state !== 'ready') { m.idv![f.key] = { state: 'ready', starts: e.starts }; tr(s, '본인인증', '항목이 숨겨져 결과 버림'); }
  });
}

/** API 목록에 보낼 입력 — 선택지 API 와 같은 길(이 폼 항목은 화면 값, 아니면 대화 변수) */
function listInputs(s: Session, f: FormField, fields: FormField[], values: Record<string, string>) {
  const own = Object.fromEntries(remoteInputs(f, fields).map((k) => [k, String(values[k] ?? '').trim()]));
  const { inputs, empty } = optionInputs(s, f.source!, new Set(fields.map((x) => x.key)), values);
  return { own, inputs, empty, sig: optionsSig(f.source!.tool, inputs) };
}

/** 도구를 불러 목록 배열을 받는다 — 원본 보내기가 꺼진 도구는 개인정보를 가려 보낸다(선택지 API 와 같은 규칙) */
async function fetchListData(offline: boolean, src: ChoiceSource, inputs: Record<string, string>, s?: Session): Promise<{ name: string } & ({ ok: true; list: unknown[] } | { ok: false; why: string })> {
  const found = apiToolOf(src.tool), tool = found?.tool;
  if (!found || !tool) return { ok: false, name: src.tool, why: `도구 「${src.tool}」가 없음` };
  const sent = tool.raw ? revealAll(s, inputs) : labelInputs(s, tool.name, inputs);
  let res: { status: number; data: unknown };
  try { res = await requestTool(tool, sent, httpOf({ offline }, found.sample)); } catch (error) { return { ok: false, name: tool.name, why: error instanceof Error ? error.message : String(error) }; }
  if (res.status < 200 || res.status >= 300) return { ok: false, name: tool.name, why: String(res.status) };
  const mismatch = okMismatch(src, res.data);
  if (mismatch) return { ok: false, name: tool.name, why: `${res.status} · ${mismatch}` };
  const list = pathGet(res.data, src.list);
  if (!Array.isArray(list)) return { ok: false, name: tool.name, why: `${res.status} · 「${src.list || '(응답 전체)'}」가 목록이 아님` };
  return { ok: true, name: tool.name, list };
}

/**
 * API 목록 불러오기(form_options 의 목록 항목) — 30번 한도 · 입력 대조 값 · 10분 보관은 선택지 API 와 같다(보관은 지금 입력의 결과 하나).
 * 같은 입력으로 10분 안에 불러 둔 것이면 부르지 않고 고른 줄도 그대로 둔다. 10분이 지나 다시 부르면 고른 줄의 저장값을 새 목록에서 다시 찾는다
 */
async function loadList(s: Session, mi: number, f: FormField, fields: FormField[], given: Record<string, string>) {
  const m = s.msgs[mi], k = f.list!, src = f.source!, lists = (m.lists ??= {}), scope = listScope(mi, f.key);
  const before = lists[f.key];
  const { own, inputs, empty, sig } = listInputs(s, f, fields, given);
  const put = (e: Partial<FormListState>) => { lists[f.key] = { state: 'wait', rows: [], chosen: null, drawn: emptyDrawn(k, scope), for: own, ...e }; };
  if (empty.length) {
    const e = fields.find((x) => x.key === empty[0])!;
    return put({ text: `먼저 「${e.label}」${eulreul(e.label)} ${CHOICE_TYPES.includes(e.type) ? '골라' : '입력해'} 주세요.` });
  }
  if (before?.sig === sig && before.at && Date.now() - before.at < FORM_LIMITS.remoteTtlMs && before.state !== 'error') { before.for = own; return; }
  const remote = (m.remote ??= { calls: 0, by: {} });
  if (remote.calls >= FORM_LIMITS.remoteCalls) {
    tr(s, '목록', `${apiToolOf(src.tool)?.tool.name ?? src.tool} → 오류 · 조회 ${FORM_LIMITS.remoteCalls}번 넘음`);
    return put({ state: 'error', text: REMOTE_TEXT.limit, final: true });
  }
  remote.calls += 1;
  const got = await fetchListData(!!s.offline, src, inputs, s);
  if (!got.ok) { tr(s, '목록', `${got.name} → 오류 · ${got.why}`); return put({ state: 'error', text: FORM_LIST_TEXT.error }); }
  const drawn = drawFormList(s, k, got.list, scope, false);
  tr(s, '목록', `${got.name} → ${drawn.rows.length ? `${drawn.rows.length}개` : '0건'}`);
  const was = before?.sig === sig && before.chosen !== null ? before.rows[before.chosen]?.value : undefined;
  const again = was !== undefined ? drawn.rows.findIndex((r) => r.value === was) : -1;
  put({ ...drawn, chosen: again >= 0 ? again : null, sig, at: Date.now(), ...(drawn.rows.length ? { state: 'ok' } : { state: 'empty', text: k.emptyText || src.emptyText || EMPTY_TEXT }) });
}

/** API 목록이 지금 입력 · 10분 안의 것인가 — 고르기(form_pick)는 이것이 참일 때만 받는다 */
export function listFresh(s: Session, m: Msg, f: FormField, fields: FormField[], values: Record<string, string>): boolean {
  const l = m.lists?.[f.key];
  if (!l || l.state !== 'ok') return false;
  if (f.list?.from !== 'api') return true;
  const { empty, sig } = listInputs(s, f, fields, values);
  return !empty.length && l.sig === sig && !!l.at && Date.now() - l.at < FORM_LIMITS.remoteTtlMs;
}

/**
 * 제출 · 단계 때 API 목록의 고른 줄을 다시 본다 — 앞 항목 값이 바뀌어 입력이 달라졌으면 고른 줄을 지우고,
 * 10분이 지났으면 다시 불러 고른 줄의 저장값이 새 목록에 있는지 본다(없으면 「목록에서 다시 골라 주세요.」)
 */
async function listsChecked(s: Session, m: Msg, fields: FormField[], vis: FormField[]) {
  const mi = s.msgs.indexOf(m);
  for (const f of vis) {
    const l = m.lists?.[f.key];
    if (f.type !== 'list' || f.list?.from !== 'api' || !f.source || !l || l.chosen === null) continue;
    const { empty, sig } = listInputs(s, f, fields, m.values!);
    if (empty.length || l.sig !== sig) {
      l.chosen = null; m.values![f.key] = '';
      tr(s, '목록', `「${f.label}」 API 입력이 바뀌어 고른 줄을 지움`);
      if (f.required) m.errors![f.key] ??= `${f.label}${eulreul(f.label)} 골라 주세요.`;
      continue;
    }
    if (l.at && Date.now() - l.at < FORM_LIMITS.remoteTtlMs) continue;
    await loadList(s, mi, f, fields, m.values!);
    const now = m.lists![f.key];
    m.values![f.key] = chosenRow(m, f.key)?.value ?? '';
    if (now.chosen === null) {
      m.errors![f.key] ??= now.state === 'error' ? REMOTE_TEXT.retry : REMOTE_TEXT.outside;
      tr(s, '목록', `재검증 「${f.label}」 → ${now.state === 'error' ? '오류' : '목록 밖'}`);
    }
  }
}

/**
 * 목록 줄 고르기(form_pick) — 서버가 보관한 줄을 고른다(화면이 보낸 이 항목 값은 보지 않는다). 폼 값은 conversation.ts 가 먼저 넣는다.
 * select 는 고르기만, submit 은 제출과 같고, next 는 그 항목이 든 단계의 [다음]과 같다(마지막 보이는 단계면 제출)
 */
export async function pickFormRow(s: Session, mi: number, key: string, index: number) {
  const m = s.msgs[mi], n = formNodeOf(s, m);
  if (!n) return;
  const spec = formSpec(n.cfg), f = spec.fields.find((x) => x.key === key)!;
  m.lists![key].chosen = index;
  if (m.errors) delete m.errors[key];
  tr(s, '목록', `「${f.label}」 ${index + 1}번째 줄 고름`);
  if (f.list?.tap === 'submit') return submitForm(s, mi);
  if (f.list?.tap === 'next') {
    const at = stepOfKeys(spec), step = at.get(key) ?? 0;
    const values = serverValues(m, spec.fields, acceptedValues(spec.fields, m.values || {}));
    const vis = spec.fields.filter((x) => fieldVisible(x, values, s));
    const later = spec.steps.some((_st, j) => j > step && vis.some((x) => at.get(x.key) === j));
    return later ? stepForm(s, mi, step) : submitForm(s, mi);
  }
}

/** 본인인증 시작(idv_start) — 새 거래를 만든다. 앞 거래는 버린다(한 항목에 열린 거래는 하나). 창 주소 값의 원문은 상태에 두지 않는다 */
export function idvStart(s: Session, mi: number, key: string) {
  const m = s.msgs[mi], before = m.idv?.[key];
  const tx = newIdvTx();
  (m.idv ??= {})[key] = { state: 'open', tx, token: idvKey(idvUrlToken(tx)), at: Date.now(), starts: (before?.starts ?? 0) + 1 };
  if (m.errors) delete m.errors[key];
  tr(s, '본인인증', '시작');
}

/** 본인인증 상태 확인(idv_status) — 10분이 지났으면 만료, 창이 신호 없이 닫혔으면(closed) 취소 */
export function idvStatus(s: Session, mi: number, key: string, closed: boolean) {
  const e = s.msgs[mi].idv?.[key];
  if (!e || e.state !== 'open') return;
  if (Date.now() - (e.at ?? 0) >= IDV_TTL_MS) { e.state = 'expired'; tr(s, '본인인증', '만료'); return; }
  if (closed) { e.state = 'cancel'; tr(s, '본인인증', '취소'); }
}

/** 창 주소 — open 일 때만 화면에 싣는다 */
export const idvUrl = (tx: string): string => `/v1/idv/mock/${tx}?t=${idvUrlToken(tx)}`;

/** 흉내 창의 거래가 이 대화에서 기다리는 폼의 것인지 — 기다리는 폼(되묻는 중이면 그 앞의 폼)의 본인인증 항목만 본다 */
function idvOf(s: Session, tx: string): IdvState | undefined {
  if (s.reauth?.idv?.tx === tx) return s.reauth.idv;
  const w = s.wait?.type === 'confirm' ? s.wait.from : s.wait;
  if (!w || w.type !== 'form') return undefined;
  return Object.values(s.msgs[w.m]?.idv ?? {}).find((e) => e.tx === tx);
}
export type IdvAnswer = 'ok' | 'not_found' | 'expired' | 'closed';
/** 흉내 창 요청 확인 — 거래 · 창 주소 값이 맞는가(not_found), 10분 안인가(expired, 상태도 만료로), 아직 열려 있는가(closed) */
export function idvCheck(s: Session, tx: string, token: string): IdvAnswer {
  const e = idvOf(s, tx);
  if (!e?.token || !idvMatches(token, e.token)) return 'not_found';
  if (Date.now() - (e.at ?? 0) >= IDV_TTL_MS) {
    if (e.state === 'open') { e.state = 'expired'; tr(s, '본인인증', '만료'); }
    return 'expired';
  }
  return e.state === 'open' ? 'ok' : 'closed';
}
/**
 * 흉내 창의 결과(한 거래에 한 번) — 가상 사람을 고르면 그 자리에서 가린 값만 남기고 완료, fail 이면 실패.
 * 이름 · 번호 · 거래 id 는 실행 기록에 남기지 않는다
 */
export function idvFinish(s: Session, tx: string, token: string, pick: number | null): IdvAnswer {
  const c = idvCheck(s, tx, token);
  if (c !== 'ok') return c;
  const e = idvOf(s, tx)!;
  const p = pick === null ? undefined : IDV_PEOPLE[pick];
  // 다시 인증(API-11) — 처음 인증한 사람(번호의 대조 값)과 같아야 완료. 결과 값은 남기지 않는다
  // 실행 기록 한 줄은 흉내 창 경로가 상태를 저장하는 신호이기도 하다(app.ts withIdv)
  if (s.reauth?.idv === e) { e.state = p && phoneKey(digitsOf(p.phone)) === s.verified?.to ? 'done' : 'fail'; tr(s, '다시 인증', '본인인증 창 결과 받음'); return 'ok'; }
  if (!p) { e.state = 'fail'; tr(s, '본인인증', '실패'); return 'ok'; }
  e.state = 'done';
  const key = Object.entries(s.msgs.find((m) => Object.values(m.idv ?? {}).includes(e))?.idv ?? {}).find(([, v]) => v === e)?.[0] ?? '';
  s.verified = { at: Date.now(), kind: 'idv', key, to: phoneKey(digitsOf(p.phone)) };
  e.result = { name: maskAs('name', p.name), phone: maskPhone(p.phone), birth: maskAs('birth', p.birth) };
  tr(s, '본인인증', '완료');
  return 'ok';
}
