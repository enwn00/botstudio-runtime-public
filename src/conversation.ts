// 대화 한 번을 엔진에 넘기고, 고객 화면이 그릴 수 있는 모양으로 돌려준다.
// 엔진(src/engine)은 화면에 있던 것을 그대로 옮긴 것이고, 여기가 HTTP 와 엔진 사이의 얇은 층이다.
import { listColumnsOf } from './engine/catalog.ts';
import { foldOf, listRows, listSpec, type ListLayout, type ListPick } from './engine/list.ts';
import { renderList } from './render/list.ts';
import { signCss, signRich, type Rich } from './render/rich.ts';
import { mediaPath } from './fetch/media.ts';
import { visibleOf } from './engine/cond.ts';
import type { ChartShown } from './engine/chart.ts';
import { formSpec, inputKeys, multiRange, remoteInputs, stepOfKeys, type FormField } from './engine/form.ts';
import { maskAs } from './engine/mask.ts';
import { withBot, type Knowledge } from './engine/context.ts';
import { IDV_TEXT, checkCode, choose, exitForm, LEAVE_VIA, fieldVisible, formNodeOf, idvStart, idvStatus, idvUrl, holdPrivate, keepPrivate, privateValues, listFresh, loadOptions, maskBiz, maskPrivate, takeSetKeys, multiKeys, pickFormRow, searchAddress, maskPhone, newSession, pickItem, resetSession, runOneNode, sendCode, sessStart, shownVars, startCodeFlow, stepForm, submitForm, takeFormInput, userText, type FormClosedBy, type Msg, type Session } from './engine/engine.ts';
import { IDV_MAX_STARTS, IDV_TTL_MS, idvMock } from './engine/context.ts';
import { bandOf, entityName, scoreIntents } from './engine/nlu.ts';
import { classify } from './engine/rules.ts';
import type { Bot, Flow, GNode } from './engine/types.ts';

export type Input =
  /** values: 열린 폼 칸의 지금 값(form 입력과 같은 모양) — 말로 보내기로 낼 때만 쓴다(E-4b). 없으면 옛 동작 */
  | { type: 'text'; text: string; values?: Record<string, string> }
  | { type: 'choice'; label: string }
  | { type: 'form'; values: Record<string, string> }
  | { type: 'form_exit' }
  | { type: 'form_step'; step: number; values: Record<string, string> }
  | { type: 'form_options'; field: string; values: Record<string, string> }
  | { type: 'form_address'; field: string; query: string }
  | { type: 'send_code'; field: string; phone: string }
  | { type: 'check_code'; field: string; code: string }
  | { type: 'pick'; index: number }
  /** 폼 안 목록 항목의 줄 고르기 — values 는 폼 전체 값(form 입력과 같은 모양) */
  | { type: 'form_pick'; field: string; index: number; values: Record<string, string> }
  /** 흉내 본인인증 시작 · 상태 확인(closed — 창이 신호 없이 닫힘) */
  | { type: 'idv_start'; field: string; values?: Record<string, string> }
  | { type: 'idv_status'; field: string; closed?: boolean };

/** 지금 대화 상태에서는 받을 수 없는 입력(예: 기다리는 폼이 없는데 폼을 냈다) */
export class NotApplicable extends Error {}
const IDV_UNAVAILABLE = '지금은 본인인증을 쓸 수 없어요.';

/** 방금 시작한 본인인증 거래 id — 실행 서비스가 흉내 창 요청을 이 대화로 찾을 표에 넣는다 */
export function idvTxOf(s: Session, field: string): string | undefined {
  const w = s.wait;
  return w?.type === 'form' ? s.msgs[w.m]?.idv?.[field]?.tx : undefined;
}

/**
 * 화면에 보내는 항목 — 정리된 모양(form.ts formSpec). options 는 옛 화면을 위한 저장값 목록이고, 새 화면은 choices(표시명 · 저장값 · 상위값)를 쓴다.
 * 상위 항목이 있으면 화면이 고른 상위값의 보기만 보여 준다(서버도 그것만 받는다)
 */
interface FieldSpec {
  key: string; label: string; type: string; required?: boolean; options?: string[];
  choices?: { value: string; label: string; parent?: string; wide?: boolean }[]; parent?: string;
  hint?: string; maxLength?: number; digits?: { min: number; max: number } | null; range?: 'any'; columns?: number;
  /** 여러 개 고르기(checkbox) — 최소 개수(필수면 1 이상) · 최대 개수(없으면 제한 없음). 값은 고른 저장값들을 쉼표로 이은 글로 낸다 */
  min?: number; max?: number;
  visible?: { target: string; op: string; value: string; values?: string[] } | null;
  /** 보기를 API 로 불러오는 항목 — choices · options 를 싣지 않는다. remoteInputs 는 조회에 쓰는 이 폼 항목(화면이 「다 찼나」를 판정), emptyText 는 0건 문구 */
  remote?: true; remoteInputs?: string[]; emptyText?: string;
  /** 주소 항목에 주소 찾기 도구가 있다 — 화면은 [주소 찾기]를 보이고 form_address 를 보낸다 */
  search?: true;
  /** 목록 항목 — 누르면 동작, API 로 불러오면 remote · remoteInputs(그린 줄은 폼 메시지의 lists[key]) */
  list?: { tap: 'select' | 'submit' | 'next'; remote?: true; remoteInputs?: string[] };
  /** 흉내 본인인증 항목 — 버튼 문구, 제공자가 mock 이 아니면 unavailable(상태는 폼 메시지의 idv[key]) */
  idv?: { button: string; unavailable?: true };
}
const viewField = (f: FormField, all: FormField[]): FieldSpec => (f.type === 'list' || f.type === 'idv' ? {
  key: f.key, label: f.label, type: f.type, required: f.required, visible: f.visible,
  ...(f.type === 'list' ? { list: { tap: f.list?.tap ?? 'select', ...(f.list?.from === 'api' ? { remote: true as const, remoteInputs: remoteInputs(f, all) } : {}) } } : {}),
  ...(f.type === 'idv' ? { idv: { button: f.idv?.button ?? '', ...(idvMock() ? {} : { unavailable: true as const }) } } : {}),
} : {
  key: f.key, label: f.label, type: f.type, required: f.required, visible: f.visible,
  ...(f.source ? { remote: true as const, remoteInputs: remoteInputs(f, all), ...(f.source.emptyText ? { emptyText: f.source.emptyText } : {}) }
    : f.choices.length || PICK.includes(f.type) ? { options: f.choices.map((c) => c.value), choices: f.choices } : {}),
  ...(f.parent ? { parent: f.parent } : {}), ...(f.hint ? { hint: f.hint } : {}),
  ...(f.type === 'text' ? { maxLength: f.maxLength } : {}), ...(f.type === 'number' && f.digits ? { digits: f.digits } : {}),
  ...(f.type === 'date' && f.range === 'any' && !f.source ? { range: 'any' as const } : {}), ...(f.columns ? { columns: f.columns } : {}),
  ...(f.type === 'checkbox' ? { min: multiRange(f).min, ...(f.max ? { max: f.max } : {}) } : {}),
  ...(f.type === 'address' && f.search ? { search: true as const } : {}),
});
const PICK: readonly string[] = ['radio', 'select', 'checkbox'];

/**
 * API 선택지 한 항목의 지금 상태 — wait(이 폼 입력 · 상위가 먼저) · ok(choices) · empty · error(retry 가 false 면 한도에 걸려 다시 시도할 수 없음).
 * for 는 이 결과를 만든 이 폼 항목 값(remoteInputs 만) — 화면이 지금 값과 견줘 낡았는지 본다
 */
interface RemoteView { state: 'wait' | 'ok' | 'empty' | 'error'; choices?: { value: string; label: string }[]; text?: string; for: Record<string, string>; retry?: false }
/** 주소 찾기 한 항목의 지금 상태 — 검색어는 싣지 않는다 */
interface AddressView { state: 'wait' | 'ok' | 'empty' | 'error'; rows?: { road: string; zip: string; sub: string }[]; text?: string; retry?: false }
/** 폼 안 목록 항목의 그린 줄 — 줄의 저장값 · 함께 저장할 값은 싣지 않는다(화면은 카드와 순번만 안다) */
interface FormListView { state: 'wait' | 'ok' | 'empty' | 'error'; layout: ListLayout; cols: number; fold: number; scope: string; css: string; cards: Rich[][]; names: string[]; chosen: number | null; text?: string; for?: Record<string, string>; retry?: false }
/** 흉내 본인인증 상태 — url 은 open 일 때만, shown(가린 이름 · 번호)은 done 일 때만 */
interface IdvView { state: 'ready' | 'open' | 'cancel' | 'fail' | 'done' | 'expired'; url?: string; shown?: { name: string; phone: string }; text?: string }

/** via · tone · tries 는 미리보기(관리자 테스트 탭)에만 들어간다 */
export type ViewMessage =
  | { index: number; type: 'user'; text: string }
  | { index: number; type: 'bot'; text: string; source?: string; sources?: string[]; replies?: string[]; stale?: true; suggest?: true; links?: { label: string; url: string }[]; via?: string }
  | { index: number; type: 'notice'; text: string; tone?: 'warn' | 'err' }
  | { index: number; type: 'form'; title: string; desc: string; fields: FieldSpec[]; values: Record<string, string>; errors: Record<string, string>; verify: Record<string, { sent: boolean; ok: boolean; tries?: number; testCode?: string; until?: number; left?: number; wait?: number }>; done: boolean; abandoned: boolean; fixed?: Record<string, boolean>; submitLabel?: string; display?: 'sheet'; open?: 'auto'; steps?: { title: string; desc: string; keys: string[] }[]; step?: number; adjusted?: string[]; formError?: { kind: 'check' | 'system'; text: string }; checking?: boolean; remote?: Record<string, RemoteView>; address?: Record<string, AddressView>; lists?: Record<string, FormListView>; idv?: Record<string, IdvView>; closedBy?: FormClosedBy }
  /**
   * 목록 — 항목마다 그린 카드(정리된 나무)와 범위를 묶은 CSS(scope 는 목록 상자의 data-lst 값). 원래 항목 값은 내보내지 않는다(틀에 쓴 것만 보인다).
   * fold 는 처음에 보일 개수이자 「더보기」로 더 펼칠 개수(0 이면 접지 않음), names 는 항목마다 읽히는 이름, links 는 pick 이 link 일 때 항목마다 열 주소(없으면 빈 값).
   * compacted 는 대화가 길어 지난 목록의 카드를 줄여 둔 것이다
   */
  /**
   * 웹 콘텐츠 — 노드가 실행될 때 한 번 가져와 정리한 본문(정리된 나무). ok 가 거짓이면 「불러오지 못했어요」 카드(failText · 원문 링크).
   * display 가 sheet 면 화면은 입구 카드(site · title · lead · cover · [자세히 보기])를 남기고 본문은 전체 화면 시트로 연다(open 이 auto 면 새로 온 것만 바로)
   */
  /** 차트 — 데이터만(가로축 이름 · 계열 값 · 요약). 화면이 SVG 로 그린다. 모양은 engine/chart.ts ChartShown */
  | ({ index: number; type: 'chart' } & ChartShown)
  | { index: number; type: 'web'; ok: boolean; title: string; desc?: string; site?: string; url?: string; body: Rich[]; truncated: boolean; fold: boolean; display: 'card' | 'sheet'; open: 'button' | 'auto'; cover?: string; lead: string; failText?: string; compacted?: boolean; scope?: string; css?: string }
  | { index: number; type: 'list'; title: string; layout: ListLayout; cols: number; fold: number; pick: ListPick; scope: string; css: string; cards: Rich[][]; names: string[]; links?: string[]; chosen: number | null; done: boolean; compacted?: boolean };

export interface View {
  messages: ViewMessage[];
  /** 고객의 답을 기다리는 메시지(index 는 messages 의 index 값). 글은 언제든 칠 수 있다 */
  wait: { type: 'choice' | 'confirm' | 'form' | 'list'; index: number } | null;
  /** 진행 중인 흐름이 없다 */
  ended: boolean;
  /**
   * 시나리오(또는 상담사 연결)를 끝까지 마쳤다 — 화면이 「대화를 마쳤어요」를 띄울 때다.
   * 문서 답이나 「잘 이해하지 못했어요」처럼 한 번 답하고 만 것(못 알아들었을 때 흐름)은 ended 여도 closed 가 아니다
   */
  closed: boolean;
  /** 상담사에게 넘기며 끝났다 — 화면은 「대화를 마쳤어요」 대신 넘겼다고 알린다. 상담 시간이 아니라 넘기지 못한 것은 아니다 */
  handoff: boolean;
}

/** 미리보기(관리자 테스트 탭)의 응답 — 고객용 모양에 실행 기록 · 변수 · 지금 노드를 더한다 */
export interface PreviewView extends View {
  debug: { trace: Session['trace']; vars: Session['vars']; at: Session['at']; stack: Session['stack']; toolResults: Session['toolResults'] };
}

/** 엔진이 남기는 안내 중 경고 · 오류는 시나리오를 만든 사람에게 하는 말이라, 고객에게는 이 문장으로 바꿔 보여 준다 */
const TROUBLE = '죄송해요, 여기서는 더 도와드리기 어려워요. 다른 문의를 입력하시거나 「상담사」라고 말씀해 주세요.';

/** 대화를 시작한다. 인트로를 쓰는 봇은 인사 흐름을 돌리지 않고 빈 대화로 시작한다(인사는 인트로가 대신한다). */
/** startCode 는 챗봇을 연 주소의 시작 코드(?start=) — 맞는 시나리오가 있으면 인트로를 쓰는 봇도 그 시나리오로 시작한다 */
/** customerId 는 서명 토큰을 검증한 고객 식별값(customer-token.ts) — 있으면 sys_customer_id 로 */
export function start(bot: Bot, useIntro: boolean, knowledge: Knowledge, startCode = '', customerId = ''): Promise<Session> {
  return withBot(bot, async () => {
    const s = newSession('phone', 'live', {});
    const seed: Record<string, string> = { ...(startCode ? { sys_start_code: startCode } : {}), ...(customerId ? { sys_customer_id: customerId } : {}) };
    if (useIntro && !(startCode && startCodeFlow(s, startCode))) { resetSession(s); Object.assign(s.vars, seed); } else await sessStart(s, null, seed);
    return s;
  }, knowledge);
}

/**
 * 미리보기 대화를 시작한다. 관리자 테스트 탭처럼 인트로 없이 「시작 인사」 흐름(또는 고른 흐름)부터 돌린다. 시험 상황(toolResults)은 도구가 돌려줄 결과다.
 * offline 이면 바깥 가져오기를 하지 않는다(읽기 전용 데모 — 로그인하지 않은 방문자가 고른 주소를 서버가 가져오지 않게)
 */
/** seed 는 봇 테스트의 시작 변수 · 테스트 입력값(bot-test.ts botTestSeed) */
export function startPreview(bot: Bot, from: string | null, toolResults: Record<string, string>, knowledge: Knowledge, offline = false, seed: Record<string, string> = {}): Promise<Session> {
  return withBot(bot, async () => {
    const s = newSession('test', 'draft', { ...toolResults });
    if (offline) s.offline = true;
    await sessStart(s, from, seed);
    return s;
  }, knowledge);
}

/**
 * 노드 하나의 미리보기 — 관리자 설정 창(목록 · 웹 콘텐츠)이 저장하기 전의 설정으로 고객에게 보일 메시지를 본다. 출구는 따라가지 않는다.
 * vars 는 시험 값(목록이면 원본 변수에 보기 항목을 넣어 보낸다). DB 에 남기지 않는다
 */
export function previewNode(bot: Bot, node: GNode, vars: Record<string, unknown>, knowledge: Knowledge, offline = false): Promise<{ view: PreviewView; port: string | null }> {
  const flow: Flow = { id: '__preview', name: '미리보기', kind: '일반', active: true, graph: { nodes: [node], edges: [] }, saved: { nodes: [], edges: [] }, savedName: '미리보기', live: null, updated: '', dirty: false };
  const withFlow: Bot = { ...bot, flows: [...bot.flows.filter((f) => f.id !== flow.id), flow] };
  return withBot(withFlow, async () => {
    const s = newSession('test', 'draft', {});
    resetSession(s);
    if (offline) s.offline = true;
    Object.assign(s.vars, vars);
    const port = await runOneNode(s, flow, node);
    return { view: view(withFlow, s, { debug: true }), port };
  }, knowledge);
}

/**
 * 입력 폼에 남은 휴대폰 번호 · 사업자등록번호를 가린다. 엔진은 낸 값(원문)으로 검사하고 변수에는 가려서 넣는다 —
 * 폼 메시지에 남은 원문은 여기서 가려, 대화 상태(DB)와 응답 어디에도 원문이 남지 않게 한다. 인증번호만 받고 그만둔 폼도 같다.
 */
function hideRawValues(s: Session): void {
  // 마지막 말 · 고객 말풍선의 휴대폰 · 사업자등록번호 · 이메일(F-4d ④) — 이번 턴의 나누기 · 검색 · 도구는 원문으로 끝났고, 저장 전에 가린다
  // 이번 턴에 원문을 든 변수 — 마지막 말과, 값 설정 노드가 넣은 변수(마지막 말을 옮긴 것일 수 있다)
  const setKeys = takeSetKeys(s);
  const raws = new Map<string, string>();
  for (const v of [s.vars.sys_utterance, ...setKeys.map((k) => s.vars[k])]) if (typeof v === 'string') privateValues(v).forEach(([raw, hidden]) => raws.set(raw, hidden));
  // 원문은 암호문으로만 다음 턴까지 둔다(F-4h, 「원본 보내기」 도구 입력용). 끝난 대화는 표를 지운다
  if (s.ended) delete s.vault; else keepPrivate(s, [...raws]);
  if (typeof s.vars.sys_utterance === 'string') s.vars.sys_utterance = maskPrivate(s.vars.sys_utterance);
  s.msgs.forEach((m) => { if (m.who === 'me' && typeof m.text === 'string') m.text = maskPrivate(m.text); });
  // 봇 말풍선이 그 변수를 보여 줬으면({sys_utterance} · 옮긴 변수) 고객이 말한 값만 찾아 가린다(F-4g).
  // 봇 글에 원래 적힌 번호 · 메일(고객센터 연락처 등)은 건드리지 않는다. 같은 턴의 도구 · 검색 · 폼은 이미 원문으로 끝났다
  if (raws.size) {
    const found = [...raws].sort((a, b) => b[0].length - a[0].length);
    s.msgs.forEach((m) => { if (m.who !== 'me' && typeof m.text === 'string') m.text = found.reduce((t, [raw, hidden]) => t.split(raw).join(hidden), m.text); });
  }
  // 실행 기록 · 다음 턴에 다시 쓰는 말 · 이번 턴 값 설정 노드가 넣은 변수(F-4e)
  s.trace.forEach((t) => { t.text = maskPrivate(t.text); });
  // 디버그 줄(「상담사 연결 · 넘긴 값: …」) — 관리자 대화 기록에만 보이는 줄이라 변수에 원문이 있어도(가리지 않는 폼 칸 · 도구가 준 값) 통째로 가린다
  s.msgs.forEach((m) => { if (m.who === 'sys' && typeof m.text === 'string') m.text = maskPrivate(m.text); });
  if (s.wait?.type === 'confirm') Object.assign(s.wait, holdPrivate(s.wait.text, s.wait.held));
  if (s.opener) Object.assign(s.opener, holdPrivate(s.opener.text, s.opener.held));
  setKeys.forEach((k) => { if (typeof s.vars[k] === 'string') s.vars[k] = maskPrivate(s.vars[k]); });
  s.msgs.forEach((m) => {
    if (m.who !== 'form' || !m.values) return;
    const fields = formSpec(formNodeOf(s, m)?.cfg ?? {}).fields;
    fields.forEach((f) => {
      const v = m.values![f.key];
      if (!v) return;
      if (f.type === 'phone_verify') m.values![f.key] = maskPhone(v);
      if (f.type === 'bizno') m.values![f.key] = maskBiz(v);
      // 항목별 마스킹 — 「원본도 보관」을 켜지 않았으면 폼 메시지의 원문도 가린다(주소는 상세주소까지)
      if (f.mask && !f.keepRaw) {
        m.values![f.key] = maskAs(f.mask, v);
        if (f.type === 'address' && m.values![`${f.key}_detail`]) m.values![`${f.key}_detail`] = '***';
      }
    });
  });
}

/** 고객의 입력 하나를 처리한다. 대화 상태(s)를 바꾼다. */
export function apply(bot: Bot, s: Session, input: Input, knowledge: Knowledge): Promise<void> {
  return withBot(bot, async () => {
    try { await applyInput(s, input); } finally { hideRawValues(s); }
  }, knowledge);
}

async function applyInput(s: Session, input: Input): Promise<void> {
  // 「하던 것을 그만두고 넘어갈까요?」를 물은 채 하던 폼 · 목록을 그대로 썼다 — 하던 것을 이어 가기로 본다
  if (s.wait?.type === 'confirm' && s.wait.from && input.type !== 'text' && input.type !== 'choice') s.wait = s.wait.from;
  const w = s.wait;
  const waitingForm = (): { m: Msg; mi: number; fields: FormField[]; node: NonNullable<ReturnType<typeof formNodeOf>> } => {
    if (!w || w.type !== 'form') throw new NotApplicable('지금은 입력 폼을 기다리고 있지 않습니다.');
    const m = s.msgs[w.m], node = formNodeOf(s, m);
    if (!node) throw new NotApplicable('입력 폼을 찾지 못했습니다.');
    return { m, mi: w.m, fields: formSpec(node.cfg).fields, node };
  };
  const verifyField = (fields: FormField[], key: string) => {
    if (!fields.some((f) => f.key === key && f.type === 'phone_verify')) throw new NotApplicable(`「${key}」는 휴대폰 인증 항목이 아닙니다.`);
  };
  switch (input.type) {
    case 'text':
      if (!input.text.trim()) throw new NotApplicable('보낼 말이 비어 있습니다.');
      await userText(s, input.text, input.values); return;
    case 'choice': {
      if (!w || (w.type !== 'choice' && w.type !== 'confirm')) throw new NotApplicable('지금은 고를 보기가 없습니다.');
      if (!(s.msgs[w.m].replies || []).includes(input.label)) throw new NotApplicable(`「${input.label}」는 지금 보기에 없습니다.`);
      await choose(s, input.label); return;
    }
    case 'form': {
      const { m, mi, fields } = waitingForm();
      takeFormInput(m, fields, input.values);
      await submitForm(s, mi); return;
    }
    case 'form_step': {
      const { m, mi, fields, node } = waitingForm();
      const steps = formSpec(node.cfg).steps;
      if (!steps.length) throw new NotApplicable('이 폼은 단계가 없습니다.');
      if (!Number.isInteger(input.step) || input.step < 0 || input.step >= steps.length) throw new NotApplicable(`${input.step}단계는 이 폼에 없습니다.`);
      if (input.step > (m.step ?? 0)) throw new NotApplicable('앞 단계를 먼저 마쳐 주세요.');
      takeFormInput(m, fields, input.values);
      await stepForm(s, mi, input.step); return;
    }
    case 'form_exit': await exitForm(s, waitingForm().mi); return;
    case 'form_options': {
      const { mi, fields } = waitingForm();
      const f = fields.find((x) => x.key === input.field);
      if (!f) throw new NotApplicable(`「${input.field}」는 이 폼의 항목이 아닙니다.`);
      if (!f.source) throw new NotApplicable(`「${input.field}」는 보기를 API 로 불러오는 항목이 아닙니다.`);
      await loadOptions(s, mi, f.key, input.values); return;
    }
    case 'form_address': {
      const { mi, fields } = waitingForm();
      const f = fields.find((x) => x.key === input.field);
      if (!f) throw new NotApplicable(`「${input.field}」는 이 폼의 항목이 아닙니다.`);
      if (!f.search) throw new NotApplicable(`「${input.field}」는 주소 찾기를 쓰는 항목이 아닙니다.`);
      await searchAddress(s, mi, f.key, input.query); return;
    }
    case 'send_code': {
      const { m, mi, fields } = waitingForm();
      verifyField(fields, input.field);
      m.values![input.field] = input.phone;
      sendCode(s, mi, input.field); return;
    }
    case 'check_code': {
      const { m, mi, fields } = waitingForm();
      verifyField(fields, input.field);
      if (!m.verify![input.field]?.sent) throw new NotApplicable('인증번호를 먼저 받아 주세요.');
      await checkCode(s, mi, input.field, input.code); return;
    }
    case 'form_pick': {
      const { m, mi, fields, node } = waitingForm();
      const f = fields.find((x) => x.key === input.field);
      if (!f || f.type !== 'list' || !f.list) throw new NotApplicable(`「${input.field}」는 이 폼의 목록 항목이 아닙니다.`);
      const keys = new Set(inputKeys(fields));
      const values = Object.fromEntries(Object.entries(input.values).filter(([k]) => keys.has(k)).map(([k, v]) => [k, String(v)]));
      if (!fieldVisible(f, values, s)) throw new NotApplicable(`「${f.label}」는 지금 보이지 않는 항목입니다.`);
      const l = m.lists?.[f.key];
      if (!l || !Number.isInteger(input.index) || input.index < 0 || input.index >= l.rows.length) throw new NotApplicable('목록에 없는 줄입니다.');
      if (!listFresh(s, m, f, fields, values)) throw new NotApplicable('목록이 바뀌었어요. 목록을 다시 불러와 주세요.');
      if (f.list.tap === 'next' && (stepOfKeys(formSpec(node.cfg)).get(f.key) ?? 0) > (m.step ?? 0)) throw new NotApplicable('앞 단계를 먼저 마쳐 주세요.');
      m.values = values;
      await pickFormRow(s, mi, f.key, input.index); return;
    }
    case 'idv_start': {
      const { m, mi, fields } = waitingForm();
      const f = fields.find((x) => x.key === input.field);
      if (!f || f.type !== 'idv') throw new NotApplicable(`「${input.field}」는 이 폼의 본인인증 항목이 아닙니다.`);
      if (!idvMock()) throw new NotApplicable(IDV_UNAVAILABLE);
      // 보이는 조건은 화면이 보낸 지금 폼 값으로 본다(아직 내지 않은 값에 따라 보이는 항목도 시작할 수 있게). 값을 보내지 않으면 서버가 아는 값
      const keys = new Set(inputKeys(fields));
      const now = input.values ? Object.fromEntries(Object.entries(input.values).filter(([k]) => keys.has(k)).map(([k, v]) => [k, String(v)])) : m.values || {};
      if (!fieldVisible(f, now, s)) throw new NotApplicable(`「${f.label}」는 지금 보이지 않는 항목입니다.`);
      const e = m.idv?.[f.key];
      if (e?.state === 'done') throw new NotApplicable('본인인증을 이미 마쳤어요.');
      if ((e?.starts ?? 0) >= IDV_MAX_STARTS) throw new NotApplicable(`본인인증은 ${IDV_MAX_STARTS}번까지 시작할 수 있어요. 「나가기」 후 처음부터 다시 해 주세요.`);
      idvStart(s, mi, f.key); return;
    }
    case 'idv_status': {
      const { mi, fields } = waitingForm();
      const f = fields.find((x) => x.key === input.field);
      if (!f || f.type !== 'idv') throw new NotApplicable(`「${input.field}」는 이 폼의 본인인증 항목이 아닙니다.`);
      idvStatus(s, mi, f.key, input.closed === true); return;
    }
    case 'pick': {
      if (!w || w.type !== 'list') throw new NotApplicable('지금은 고를 목록이 없습니다.');
      if (!(s.msgs[w.m].items || [])[input.index]) throw new NotApplicable('목록에 없는 항목입니다.');
      await pickItem(s, w.m, input.index); return;
    }
  }
}

/**
 * 고객 화면이 그릴 메시지. 실행 기록(trace) · 지나간 노드(via) · 넘긴 값 같은 관리 정보는 넣지 않는다.
 * debug(미리보기)이면 관리 정보를 함께 넣는다 — 시나리오를 만든 사람에게 하는 경고도 원문 그대로 보여 준다.
 */
export function view(bot: Bot, s: Session, options?: { history?: boolean }): View;
export function view(bot: Bot, s: Session, options: { debug: true }): PreviewView;
export function view(bot: Bot, s: Session, { debug = false, history = false }: { debug?: boolean; history?: boolean } = {}): View | PreviewView {
  return withBot(bot, () => {
    const w = s.wait, messages: ViewMessage[] = [];
    s.msgs.forEach((m, index) => {
      if (m.who === 'me') { messages.push({ index, type: 'user', text: m.text || '' }); return; }
      if (m.who === 'sys') {
        if (debug) messages.push({ index, type: 'notice', text: m.text || '', ...(m.tone ? { tone: m.tone } : {}) });
        else if (m.tone) messages.push({ index, type: 'notice', text: TROUBLE });
        return;
      }
      if (m.who === 'bot') {
        const waitingHere = !!w && w.m === index && (w.type === 'choice' || w.type === 'confirm');
        const source = m.src ? (debug ? m.src : m.src.replace(/ · 근거 점수.*$/, '')) : '';
        messages.push({ index, type: 'bot', text: m.text || '', ...(source ? { source } : {}), ...(m.srcs?.length ? { sources: m.srcs } : {}), ...(waitingHere && m.replies ? { replies: m.replies } : history && m.replies?.length ? { replies: m.replies, stale: true as const } : {}), ...(history && m.suggest ? { suggest: true as const } : {}), ...(m.miss ? { miss: true as const } : {}), ...(m.links?.length ? { links: m.links } : {}), ...(debug && m.via ? { via: m.via } : {}) });
        return;
      }
      if (m.who === 'chart') {
        if (m.chart) messages.push({ index, type: 'chart', ...m.chart });
        return;
      }
      if (m.who === 'web') {
        const w = m.web;
        if (!w) return;
        const offline = !!s.offline;
        const cover = w.cover && !offline ? mediaPath(w.cover) : '';
        messages.push({
          index, type: 'web', ok: w.ok, title: w.title, ...(w.desc ? { desc: w.desc } : {}), ...(w.site ? { site: w.site } : {}), ...(w.url ? { url: w.url } : {}),
          body: signRich(w.body, offline), truncated: w.truncated, fold: w.fold, display: w.display, open: w.open, ...(cover ? { cover } : {}), lead: w.lead,
          ...(w.ok ? {} : { failText: w.failText }), ...(w.compacted ? { compacted: true } : {}),
          // 노드 CSS(범위를 묶은 것) — 카드 · 시트 상자의 data-web 이 scope 다. url(https://…) 은 대신 받기 주소로
          ...(w.css && w.scope ? { scope: w.scope, css: signCss(w.css, offline) } : {}),
        });
        return;
      }
      const node = formNodeOf(s, m);
      if (m.who === 'list') {
        // 새 대화는 그린 결과를 저장해 두었다. 옛 대화(받은 항목만 있음)는 그 노드의 옛 설정으로 지금 그린다
        let drawn = m.list;
        if (!drawn) {
          if (!node) return;
          const spec = listSpec(node.cfg, listColumnsOf), scope = `l${index}`;
          const r = renderList(spec, listRows(spec, (m.items || []) as unknown[]), s.vars, scope);
          drawn = { title: spec.title, layout: spec.layout, cols: spec.cols, fold: foldOf(spec.layout, spec.cols), pick: 'next', css: r.css, scope, cards: r.cards, names: r.names, links: [] };
        }
        const offline = !!s.offline;
        messages.push({
          index, type: 'list', title: drawn.title, layout: drawn.layout, cols: drawn.cols, fold: drawn.fold, pick: drawn.pick, scope: drawn.scope,
          css: signCss(drawn.css, offline), cards: drawn.cards.map((card) => signRich(card, offline)), names: drawn.names,
          ...(drawn.pick === 'link' ? { links: drawn.links } : {}), chosen: m.chosen ?? null, done: !!m.done, ...(drawn.compacted ? { compacted: true } : {}),
        });
        return;
      }
      if (!node) return;
      if (m.who === 'form') {
        // testCode — 문자를 보내지 않는 시험 방식에서 화면에 보여 줄 인증번호. 인증을 마쳤거나 만료됐으면 없다
        const spec = formSpec(node.cfg);
        // until(유효 시각) · left(남은 횟수) · wait(다시 받기까지 남은 초)는 서버가 센 값 — 화면은 보여 주기만 한다
        const verify = Object.fromEntries(Object.entries(m.verify || {}).map(([k, v]) => {
          const f = spec.fields.find((x) => x.key === k);
          const tries = f?.verify.tries ?? 3, wait = Math.max(0, Math.ceil(((v.at || 0) + (f?.verify.resendSec ?? 0) * 1000 - Date.now()) / 1000));
          const live = !!v.sent && !v.ok && (v.until || 0) >= Date.now();
          return [k, { sent: !!v.sent, ok: !!v.ok, ...(live && v.shown ? { testCode: v.shown } : {}), ...(live ? { until: v.until } : {}), left: Math.max(0, tries - (v.tries || 0)), ...(v.sent && wait ? { wait } : {}), ...(debug ? { tries: v.tries || 0 } : {}) }];
        }));
        // 끝난 폼의 낸 값은 고객 응답에 다시 싣지 않는다(닫힌 카드는 값을 보여 주지 않는다 — 관리자 대화 기록에는 남는다)
        // 폼 밖 변수를 보는 보이는 조건은 화면이 판정할 수 없다(대화 변수를 보내지 않는다) — 서버가 판정한 값만 실어 보낸다(fixed)
        const fields = spec.fields.map((f) => viewField(f, spec.fields));
        const keys = new Set(fields.map((f) => f.key));
        const fixed = Object.fromEntries(spec.fields.filter((f) => f.visible?.target && !keys.has(f.visible.target)).map((f) => [f.key, visibleOf(f, {}, s.vars, {}, multiKeys(s))]));
        // formError — 제출 시 검증의 실패 문구(업무 실패 check · 시스템 오류 system). checking — 확인 버튼이 바깥 API 를 부른다(화면이 「확인하는 중」을 보인다)
        // 단계형이면 지금 단계의 단계 검증 문구가 먼저다
        const shownError = m.stepCheck?.[m.step ?? 0]?.error ?? m.check?.error;
        const formError = !m.done && shownError ? { formError: shownError } : {};
        // 단계형 — 단계 정의(단계 검증 설정은 싣지 않음) · 서버가 아는 지금 단계 · 단계 검증이 고쳐 넣은 항목. 지문 · 받은 값은 싣지 않는다
        const steps = spec.steps.length ? { steps: spec.steps.map((st) => ({ title: st.title, desc: st.desc, keys: st.keys })), ...(!m.done ? { step: m.step ?? 0 } : {}) } : {};
        const adjusted = !m.done && m.adjusted?.length ? { adjusted: m.adjusted } : {};
        // API 선택지 — 끝나지 않은 폼에만. 대조 값 · 불러온 시각은 싣지 않는다
        const remote = !m.done && m.remote && Object.keys(m.remote.by).length ? {
          remote: Object.fromEntries(Object.entries(m.remote.by).map(([k, e]): [string, RemoteView] => [k, {
            state: e.state, ...(e.state === 'ok' ? { choices: e.rows.map(({ value, label }) => ({ value, label })) } : {}), ...(e.text ? { text: e.text } : {}), for: e.for, ...(e.final ? { retry: false as const } : {}),
          }])),
        } : {};
        // 주소 찾기 — 끝나지 않은 폼에만
        const address = !m.done && m.remote?.addr && Object.keys(m.remote.addr).length ? {
          address: Object.fromEntries(Object.entries(m.remote.addr).map(([k, e]): [string, AddressView] => [k, {
            state: e.state, ...(e.state === 'ok' ? { rows: e.rows } : {}), ...(e.text ? { text: e.text } : {}), ...(e.final ? { retry: false as const } : {}),
          }])),
        } : {};
        // 폼 안 목록 — 그린 카드 · 고른 순번만(줄의 저장값 · 함께 저장할 값은 싣지 않는다). 끝나지 않은 폼에만
        const offline = !!s.offline;
        const lists = !m.done && m.lists && Object.keys(m.lists).length ? {
          lists: Object.fromEntries(Object.entries(m.lists).map(([k, l]): [string, FormListView] => [k, {
            state: l.state, layout: l.drawn.layout, cols: l.drawn.cols, fold: l.drawn.fold, scope: l.drawn.scope, css: signCss(l.drawn.css, offline),
            cards: l.drawn.cards.map((card) => signRich(card, offline)), names: l.drawn.names, chosen: l.chosen,
            ...(l.text ? { text: l.text } : {}), ...(l.for ? { for: l.for } : {}), ...(l.final ? { retry: false as const } : {}),
          }])),
        } : {};
        // 흉내 본인인증 — 끝나지 않은 폼에만. 창 주소는 열려 있고 10분 안일 때만, 가린 이름 · 번호는 마쳤을 때만
        const idvFields = spec.fields.filter((f) => f.type === 'idv');
        const idv = !m.done && idvFields.length ? {
          idv: Object.fromEntries(idvFields.map((f): [string, IdvView] => {
            const e = m.idv?.[f.key];
            const st = e?.state === 'open' && Date.now() - (e.at ?? 0) >= IDV_TTL_MS ? 'expired' : e?.state ?? 'ready';
            return [f.key, {
              state: st, ...(st === 'open' && e?.tx ? { url: idvUrl(e.tx) } : {}), ...(st === 'done' && e?.result ? { shown: { name: e.result.name, phone: e.result.phone } } : {}),
              ...(st === 'cancel' || st === 'fail' || st === 'expired' ? { text: IDV_TEXT[st] } : {}),
            }];
          })),
        } : {};
        // 목록 항목의 값(고른 줄의 저장값)은 화면에 싣지 않는다 — 끝난 폼은 표시값이 남는다(관리자 대화 기록)
        const listKeys = new Set(spec.fields.filter((f) => f.type === 'list').map((f) => f.key));
        const values = m.done ? (debug ? m.values || {} : {}) : Object.fromEntries(Object.entries(m.values || {}).filter(([k]) => !listKeys.has(k)));
        messages.push({ index, type: 'form', title: spec.title, desc: spec.desc, ...(spec.submitLabel ? { submitLabel: spec.submitLabel } : {}), ...(spec.display === 'sheet' ? { display: 'sheet' as const, ...(spec.open === 'auto' ? { open: 'auto' as const } : {}) } : {}), fields, values, errors: m.errors || {}, verify, done: !!m.done, abandoned: !!m.abandoned, ...(Object.keys(fixed).length ? { fixed } : {}), ...steps, ...adjusted, ...formError, ...(spec.check || spec.steps.some((st) => st.check) ? { checking: true } : {}), ...remote, ...address, ...lists, ...idv, ...(m.done && m.closed ? { closedBy: m.closed } : {}) });
        return;
      }
    });
    const shown: View = { messages, wait: w ? { type: w.type, index: w.m } : null, ended: s.ended, closed: s.ended && s.endedIn !== '폴백', handoff: handedOff(s) };
    if (!debug) return shown;
    return { ...shown, debug: { trace: s.trace, vars: shownVars(s.vars, bot.entities), at: s.at, stack: s.stack, toolResults: s.toolResults } };
  });
}

/** 한 문장을 어디로 보낼지 — 관리자 화면(의도 테스트 · 평가 세트 · 빠른 메뉴 확인)이 쓴다. 대화는 만들지 않는다. */
export interface ClassifyResult {
  text: string;
  kind: 'handoff' | 'intent' | 'doc' | 'none';
  label: string;
  conf: number;
  intent?: string;
  band?: 'ok' | 'ask';
  example?: string;
  /** 이 인텐트로 시작하는 켜진 시나리오 */
  flowId?: string;
  /** 시나리오가 없을 때 쓰는 간편 답변 */
  answer?: string;
  /** 문서로 갈 때 — 나누기 확인에서는 모델을 부르지 않으므로 answer 는 가장 가까운 조각이다 */
  doc?: { label: string; source: string; answer: string; score: number };
  /** 가장 근처의 인텐트(못 알아들었을 때) */
  near?: string;
  /** 확신도가 0 보다 큰 인텐트 후보 셋. band 는 추론 기준으로 본 구간(바로 시작 · 되묻기 · 못 알아들음) */
  candidates: { intent: string; conf: number; example: string; band: 'ok' | 'ask' | 'fail' }[];
  entities: { entity: string; name: string; value: string }[];
}

export function classifyTexts(bot: Bot, texts: string[], knowledge: Knowledge): Promise<ClassifyResult[]> {
  return withBot(bot, () => Promise.all(texts.map(async (text): Promise<ClassifyResult> => {
    const r = await classify(text, bot);
    const candidates = scoreIntents(text, bot.intents, bot.entities).filter((x) => x.conf > 0).slice(0, 3).map((x) => ({ intent: x.intent.name, conf: x.conf, example: x.example, band: bandOf(bot.nlu, x.conf) }));
    const entities = r.ents.map((g) => ({ entity: g.entity, name: entityName(bot.entities, g.entity), value: g.value }));
    const base = { text, kind: r.kind, label: r.label, candidates, entities };
    switch (r.kind) {
      case 'handoff': return { ...base, conf: 0 };
      case 'intent': return { ...base, conf: r.conf, intent: r.intent, band: r.band, example: r.example, ...(r.flow ? { flowId: r.flow.id } : {}), ...(r.it.answer ? { answer: r.it.answer } : {}) };
      case 'doc': return { ...base, conf: r.conf, doc: { label: r.doc.label, source: r.doc.source, answer: r.doc.answer, score: r.doc.score } };
      case 'none': return { ...base, conf: r.conf, ...(r.near ? { near: r.near } : {}) };
    }
  })), knowledge);
}

/* ── 대화 기록 — 관리자 화면이 지난 대화를 볼 때 쓴다 ── */

/**
 * 대화 하나가 어떻게 끝났는지.
 * waiting 은 입력 폼 · 목록 · 보기에서 고객의 답을 기다리는 채로 멈춘 것(중간에 떠났을 수 있다),
 * done 은 시나리오를 끝까지 마친 것, handoff 는 상담사 연결로 끝난 것,
 * doc 은 문서로 답한 것, answered 는 간편 답변, missed 는 못 알아들었다고 한 것, limited 는 비용 상한 안내로 끝난 것이다.
 */
export type SessionOutcome = 'waiting' | 'done' | 'handoff' | 'doc' | 'answered' | 'stopped' | 'missed' | 'limited';

export interface SessionSummary {
  id: string;
  release: number;
  /** ISO 시각. 저장소가 시각을 주지 않으면 빈 값 */
  startedAt: string;
  updatedAt: string;
  channel: string;
  /** 고객이 입력한 횟수(말 · 보기 · 폼 · 목록) */
  turns: number;
  /** 고객이 처음 한 말(60자까지) */
  firstText: string;
  /** 지나간 흐름의 이름(차례대로, 이어서 같은 것은 한 번만) */
  path: string[];
  outcome: SessionOutcome;
}

const iso = (ms?: number) => (ms ? new Date(ms).toISOString() : '');

/** 실행 기록에서 지나간 흐름을 뽑는다 — 「시작」 · 「흐름」은 `「이름」`, 「이동」은 `「앞」 → 「뒤」`, 「모듈」은 `「이름」 부름 …` 꼴이다(engine.ts 가 남긴다) */
function pathOf(s: Session): string[] {
  const path: string[] = [];
  const push = (name?: string) => { if (name && path.at(-1) !== name) path.push(name); };
  for (const t of s.trace) {
    if (t.kind === '시작' || t.kind === '흐름') push(/^「(.+)」/.exec(t.text)?.[1]);
    else if (t.kind === '이동') push(/→ 「(.+)」$/.exec(t.text)?.[1]);
    else if (t.kind === '모듈' && t.text.includes('부름')) push(/^「(.+?)」/.exec(t.text)?.[1]);
    else if (t.kind === '문서' && t.text !== '근거 없음') push('문서로 답함');
  }
  return path.slice(0, 12);
}

/** 상담사에게 넘기며 끝났는가. 예전에 시작한 대화에는 표시(handedOff)가 없어, 「상담사 연결」 흐름에서 끝났으면 넘긴 것으로 본다 */
export const handedOff = (s: Session): boolean => s.ended && (s.handedOff ?? s.endedIn === '상담사');

export function outcomeOf(s: Session): SessionOutcome {
  if (s.wait) return 'waiting';
  if (handedOff(s)) return 'handoff';
  if (s.ended && s.endedIn && s.endedIn !== '폴백') return 'done';
  const last = [...s.msgs].reverse().find((m) => m.who === 'bot');
  // 그만두는 말로 하던 단계를 멈춘 채 끝남 — 말을 알아듣고 처리한 것이라 못 알아들음이 아니다(engine.ts 의 LEAVE_VIA)
  if (last?.via?.startsWith(LEAVE_VIA)) return 'stopped';
  if (last?.srcs?.length || last?.src) return 'doc';
  if (last?.via?.includes('언어 모델 상한')) return 'limited';
  if (last?.via?.startsWith('간편 답변')) return 'answered';
  // 예전에 시작한 대화에는 endedIn 이 없다 — 끝났으면 시나리오를 마친 것으로 본다(폴백이 끝난 경우는 위에서 갈렸다)
  if (s.ended && !s.endedIn && pathOf(s).some((name) => name !== '문서로 답함')) return 'done';
  return 'missed';
}

/** 대화 목록에 보일 한 줄 */
export function summarize(record: { id: string; release: number; state: Session; createdAt?: number; updatedAt?: number }): SessionSummary {
  const s = record.state;
  const mine = s.msgs.filter((m) => m.who === 'me');
  return {
    id: record.id,
    release: record.release,
    startedAt: iso(record.createdAt),
    updatedAt: iso(record.updatedAt),
    channel: String(s.vars.sys_channel ?? ''),
    turns: mine.length,
    firstText: String(mine[0]?.text ?? '').slice(0, 60),
    path: pathOf(s),
    outcome: outcomeOf(s),
  };
}

/** 최근 며칠의 대화를 모아 본 것 — 관리자 대시보드와 「못 알아들은 말」 목록이 쓴다 */
export interface SessionStats {
  days: number;
  /** 집계한 대화 수(고객이 한 번이라도 입력한 것) */
  total: number;
  byOutcome: Record<SessionOutcome, number>;
  /** 못 알아들은 말 — 인텐트로도 문서로도 답하지 못한 고객의 말. 많이 나온 순, 같으면 최근 순 */
  missed: { text: string; count: number; lastAt: string }[];
  /** 대화가 상한(limit)만큼 있어 그보다 오래된 것은 세지 못했다 */
  truncated: boolean;
}

const OUTCOMES: SessionOutcome[] = ['done', 'doc', 'answered', 'waiting', 'stopped', 'missed', 'limited', 'handoff'];
/** 실행 기록의 「나누기」 줄 — `「고객의 말」 → 근거 없음 …` 이면 인텐트로도 문서로도 답하지 못한 말이다 */
const MISSED_LINE = /^「([\s\S]*)」 → 근거 없음/;
const MAX_MISSED = 30;

/**
 * 대화들을 결과별로 세고, 못 알아들은 말을 모은다. records 는 최근 순, limit 는 그것을 읽을 때 준 상한이다.
 * 못 알아들은 말은 고객이 친 문장이므로 휴대폰 번호 · 사업자등록번호 · 이메일을 가려서 낸다.
 */
export function statsOf(records: { state: Session; updatedAt?: number }[], days: number, limit: number): SessionStats {
  const byOutcome = Object.fromEntries(OUTCOMES.map((o) => [o, 0])) as Record<SessionOutcome, number>;
  const missed = new Map<string, { text: string; count: number; last: number }>();
  for (const record of records) {
    byOutcome[outcomeOf(record.state)]++;
    for (const line of record.state.trace) {
      const said = line.kind === '나누기' ? MISSED_LINE.exec(line.text)?.[1] : undefined;
      const text = maskPrivate(said ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
      if (!text) continue;
      const found = missed.get(text) ?? { text, count: 0, last: 0 };
      found.count++;
      found.last = Math.max(found.last, record.updatedAt ?? 0);
      missed.set(text, found);
    }
  }
  return {
    days,
    total: records.length,
    byOutcome,
    missed: [...missed.values()].sort((a, b) => b.count - a.count || b.last - a.last).slice(0, MAX_MISSED).map((m) => ({ text: m.text, count: m.count, lastAt: iso(m.last) })),
    truncated: records.length >= limit,
  };
}
