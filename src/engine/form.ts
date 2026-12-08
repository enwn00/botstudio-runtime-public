// 입력 폼 노드의 설정 — 한 모양으로 읽기(formSpec), 저장을 막는 규칙(formCfgErrors), 공개를 막는 규칙(formPublishErrors), 항목이 만드는 변수(fieldVars).
// 제출 시 검증(check)은 확인 버튼을 누르면 등록 API 도구를 불러 낸 값을 확인하는 설정이다 — 판정은 엔진(engine.ts submitForm)이 한다.
// 대화 실행 서비스(엔진)와 관리자 편집기(문제 탭 · 설정)가 같이 쓴다 — botstudio-admin/src/lib/form.ts 에 같은 사본이 있다(check-shared-code.sh).
// 설계 서비스의 FormRules.php 가 같은 상한 · 문장으로 저장과 공개를 막는다. 옛 그래프(보기는 글자 배열, 보이는 조건은 값 하나)는 고치지 않고 그대로 읽는다 —
// 새 칸은 모두 없어도 되고, 없으면 지금까지의 동작이다.
import type { Visible } from './cond.ts';
import { listCfgErrors, listSpec, type CodeMap, type ListField, type ListLayout } from './list.ts';
import { MASK_TYPES } from './mask.ts';
import type { Cfg } from './types.ts';

export const FORM_LIMITS = {
  fields: 30, title: 100, desc: 500, label: 40, hint: 60, submitLabel: 20, options: 100, option: 100, cfgBytes: 60 * 1024,
  value: 500, values: 50, valueBytes: 16 * 1024, digits: 30, address: 200, tries: 10, ttlMin: 10, resendSec: 300,
  checkInputs: 20, checkMap: 10, checkPath: 100, checkText: 200, checkTries: 10, checkCalls: 15, steps: 5, stepTitle: 40, stepDesc: 200,
  sourceInputs: 10, sourcePath: 100, remoteCalls: 30, remoteRows: 100, remoteText: 100, remoteTtlMs: 600_000, emptyText: 60,
  keep: 10, keepValue: 500, remoteDates: 366, addressQuery: 60, addressRows: 20,
} as const;
/** 저장 이름 — 영문 소문자로 시작하는 영문 소문자 · 숫자 · 밑줄 41자까지(다른 노드의 저장 이름과 같은 규칙) */
export const FIELD_KEY_RE = /^[a-z][a-z0-9_]{0,40}$/;
export const FORM_FIELD_TYPES = ['radio', 'select', 'checkbox', 'text', 'number', 'date', 'time', 'phone_verify', 'bizno', 'consent', 'address', 'list', 'idv'] as const;
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];
/** 보기 안에서 고르는 항목 */
export const PICK_TYPES: readonly string[] = ['radio', 'select'];
/** 여러 개 고르는 항목 — 값은 고른 저장값들을 쉼표로 이은 글(보기 순서대로), 저장값에는 쉼표를 쓸 수 없다 */
export const MULTI_TYPES: readonly string[] = ['checkbox'];
/** 보기가 있는 항목 — 하나 고르기 · 여러 개 고르기 */
export const CHOICE_TYPES: readonly string[] = [...PICK_TYPES, ...MULTI_TYPES];
/** 여러 개 고르기 값의 구분자 */
export const MULTI_SEP = ',';
/** 여러 개 고르기 값을 저장값 목록으로 — 빈 칸은 버린다 */
export const multiValues = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : String(v ?? '').split(MULTI_SEP)).map((x) => x.trim()).filter(Boolean);
/** 여러 개 고르기에서 받을 값 — 보기 안의 값만, 겹친 값은 하나로, 보기 순서대로 */
export const multiPicked = (choices: Choice[], v: unknown): Choice[] => { const got = new Set(multiValues(v)); return choices.filter((c, i) => got.has(c.value) && choices.findIndex((x) => x.value === c.value) === i); };
/** 여러 개 고르기의 개수 범위 — 필수면 최소 1, max 0 은 제한 없음 */
export const multiRange = (f: Pick<FormField, 'required' | 'min' | 'max'>): { min: number; max: number } => ({ min: Math.max(f.min, f.required ? 1 : 0), max: f.max });
/** 이 폼들에서 여러 개 고르기 항목의 저장 이름 — 조건의 「포함」을 글자 단위가 아니라 값 단위로 판정할 대상 */
export const multiKeysOf = (cfgs: Cfg[]): string[] => [...new Set(cfgs.flatMap((c) => (Array.isArray(c.fields) ? c.fields : []).filter((f: unknown) => !!f && typeof f === 'object' && (f as Record<string, unknown>).type === 'checkbox').map((f: Record<string, unknown>) => str(f.key)).filter(Boolean)))];
/** 말로 채우는 폼 항목 종류 — 휴대폰 인증 · 사업자등록번호 · 동의 · 주소는 채우지 않는다(인증 · 동의는 고객이 직접, 주소는 세 칸이라 말 하나로 못 채움) */
export const SAY_FILL_TYPES: readonly string[] = [...PICK_TYPES, 'text', 'number', 'date', 'time'];
/** API 로 고를 값을 불러올 수 있는 항목 — 선택 항목(보기)과 날짜(고를 수 있는 날) */
export const SOURCE_TYPES: readonly string[] = [...PICK_TYPES, 'date'];
/** API 날짜의 받은 값 형식 — 비우면 YYYY-MM-DD */
export const DATE_FORMATS = ['YYYY-MM-DD', 'YYYYMMDD', 'YYYY.MM.DD', 'YYYY/MM/DD'] as const;
/** 항목 유형마다 고를 수 있는 마스킹 — 보기에서 고르는 항목은 정해진 값만 저장하므로 없다. 휴대폰 인증 · 사업자등록번호는 늘 가린다 */
export const MASKS_BY_TYPE: Record<string, readonly string[]> = {
  text: MASK_TYPES, number: ['phone', 'birth', 'card', 'account', 'bizno'], date: ['birth'], address: ['address'],
};
/** 인증 기본값 — 지금까지의 고정값(3번 틀리면 · 3분 · 다시 받기 간격 없음) */
export const VERIFY_DEFAULTS = { tries: 3, ttlMin: 3, resendSec: 0 } as const;
export const DATE_RANGES = ['future', 'any'] as const;
/** 폼 표시 방식 — card 채팅 안 카드(기본), sheet 채팅창 전체를 덮는 시트 */
export const FORM_DISPLAYS = ['card', 'sheet'] as const;
/** 시트가 열리는 방식 — button 입구 카드의 [작성하기](기본), auto 처음 보일 때 한 번 자동으로 */
export const FORM_OPENS = ['button', 'auto'] as const;
/** 동의 · 인증 값 */
export const YES = '예', NO = '아니오';

export interface Choice { value: string; label: string; parent?: string; wide?: boolean }
/**
 * 선택지를 API 로 불러오기 — 등록 API 도구(예시 API 도구 포함)를 불러 보기를 만든다. 선택 항목(radio · select)에만.
 * 조회는 화면이 시작하고(form_options 입력), 엔진이 결과를 폼 메시지에 보관해 제출할 때 고른 값이 그 목록에 있는지 다시 본다(engine.ts loadOptions)
 */
export interface ChoiceSource {
  /** 등록 도구 id 또는 예시 API 도구 id */
  tool: string;
  /** 도구 입력 이름 → 앞 항목의 저장 이름 또는 대화 변수 이름 */
  inputs: Record<string, string>;
  /** 응답에서 배열이 있는 점 경로 — 비우면 응답 전체가 배열 */
  list: string;
  /** 줄 안에서 저장값 경로 */
  value: string;
  /** 줄 안에서 표시명 경로 — 비우면 저장값과 같다 */
  label: string;
  /** 0건일 때 문구 — 비우면 기본 문구(EMPTY_TEXT) */
  emptyText: string;
  /** 성공 조건 — 2xx 다음에 응답 전체 기준 경로의 값(글자로 바꾼 것)이 value 와 같아야 성공. 없으면 2xx 이고 목록이 배열이면 성공 */
  ok: { path: string; value: string } | null;
  /** 함께 저장할 값 — 고른 줄 안의 경로 값을 key 이름의 변수로(제출 때 서버가 다시 꺼낸다) */
  keep: { path: string; key: string }[];
  /** 날짜 항목만: value 경로 값의 형식(DATE_FORMATS) — 비우면 YYYY-MM-DD */
  dateFormat: string;
}
/** API 날짜가 0건일 때의 기본 문구 */
export const DATE_EMPTY_TEXT = '고를 수 있는 날짜가 없어요.';
/**
 * 주소 찾기 — 주소 항목에서 등록 API 도구(예시 API 도구 포함)로 검색어를 보내 주소를 찾는다(form_address 입력). 고른 결과는 다시 검증하지 않는다.
 * 실제 주소 API 는 키를 넣은 등록 도구로 만들어 tool 에 고르면 붙는다
 */
export interface AddressSearch {
  tool: string;
  /** 검색어를 넣을 도구 입력 이름 */
  input: string;
  /** 결과 배열 경로 — 비우면 응답 전체 */
  list: string;
  /** 줄 안 기본주소(도로명) · 우편번호 · 보조 표시(지번) 경로 */
  road: string; zip: string; sub: string;
  ok: { path: string; value: string } | null;
}
/** 선택지를 불러왔는데 0건일 때의 기본 문구 */
export const EMPTY_TEXT = '고를 수 있는 항목이 없어요.';

/** 목록 항목의 데이터 출처 — 직접 입력 · 대화의 목록 변수 · API(field.source) */
export const FORM_LIST_FROMS = ['manual', 'var', 'api'] as const;
/** 목록 항목을 누르면 — select 고르기만, submit 누르면 이동(카드), next 누르면 다음 단계(단계 시트) */
export const FORM_LIST_TAPS = ['select', 'submit', 'next'] as const;
/**
 * 목록 입력 항목(type list) — 칸 · 틀 · CSS · 코드 값 바꾸기는 목록 노드(list.ts)와 같고, 저장값 · 표시값 · 함께 저장할 값을 칸 key 로 고른다.
 * api 는 field.source 로 부르고(source.value · label · keep 은 비움) 줄을 칸(from 경로)으로 꺼낸다
 */
export interface FormList {
  from: 'manual' | 'var' | 'api';
  rows: Record<string, string>[];
  var: string;
  fields: ListField[];
  maps: CodeMap[];
  layout: ListLayout; cols: number; max: number;
  html: string; css: string;
  emptyText: string;
  /** 저장값 칸 key · 표시값 칸 key(비우면 저장값 칸) */
  value: string; label: string;
  keep: { field: string; key: string }[];
  tap: 'select' | 'submit' | 'next';
}
/** 흉내 휴대폰 본인인증(type idv) — 버튼 문구와 결과(늘 가린 값)를 넣을 변수 이름. 비운 이름은 저장하지 않는다 */
export interface FormIdv { button: string; save: { name: string; phone: string; birth: string } }
/** 본인인증 결과로 저장할 수 있는 값 — 이름 · 휴대폰번호 · 생년월일(늘 가린 값) */
export const IDV_SAVES = [['name', '이름'], ['phone', '휴대폰번호'], ['birth', '생년월일']] as const;
export interface FormField {
  key: string; label: string; type: string; required: boolean;
  /** 보기 — 옛 설정(options: 글자 배열)은 값 = 표시명으로 읽는다 */
  choices: Choice[];
  /** 보기를 「표시명 · 저장값」으로 따로 적었는가 — 그때만 {key}_label 변수를 만든다(옛 그래프에 변수를 늘리지 않게) */
  labeled: boolean;
  /** 상위 선택 항목(앞에 있는 고르는 항목) — 그 값에 맞는 보기만 보인다 */
  parent: string;
  visible: Visible | null;
  hint: string;
  /** 글자: 최대 글자 수(없으면 500) */
  maxLength: number;
  /** 숫자: 자릿수(없으면 제한 없음) */
  digits: { min: number; max: number } | null;
  /** 날짜: 고를 수 있는 날(오늘부터 · 지난 날도) */
  range: 'future' | 'any';
  /** 마스킹 유형 — 비우면 가리지 않음(휴대폰 인증 · 사업자등록번호는 늘 가림) */
  mask: string;
  /** 원본도 보관 — 켜면 {key} 는 원본, {key}_masked 는 가린 값(원본이 대화 기록에 남는다) */
  keepRaw: boolean;
  /** 말풍선에서 가림 — 켜면 낸 값을 고객 말풍선에 「이름 ●●●●」로 보인다(변수 · 도구에는 그대로). 사번 · 휴대폰 뒤 4자리 같은 확인용 칸 */
  echoHide: boolean;
  /** 선택 버튼 배치 — 0 이면 자동 */
  columns: number;
  /** 여러 개 고르기: 최소 개수(0~보기 수) · 최대 개수(0 이면 제한 없음) */
  min: number; max: number;
  verify: { tries: number; ttlMin: number; resendSec: number };
  /** 보기를 API 로 불러온다 — 있으면 choices 는 비어 있고 늘 {key}_label 을 만든다(날짜는 고를 수 있는 날을 불러오고 _label 은 없다) */
  source: ChoiceSource | null;
  /** 주소 항목만: 주소 찾기 — 없으면 세 칸 직접 입력 */
  search: AddressSearch | null;
  /** 목록 항목만(다른 항목에 있어도 읽어 저장 검사가 알린다) */
  list: FormList | null;
  /** 본인인증 항목만(다른 항목에 있어도 읽어 저장 검사가 알린다) */
  idv: FormIdv | null;
}
/**
 * 제출 시 검증 — 확인 버튼을 누르면(항목 검사를 다 통과한 뒤) 등록 API 도구를 부른다.
 * 2xx 이고 pass.path 의 값이 pass.value 와 같으면 통과(path 를 비우면 2xx 면 통과), 2xx 인데 다르거나 4xx 면 업무 실패(폼이 남고 문구를 보인다),
 * 시간 초과 · 5xx · JSON 아님 · 허용 호스트 밖이면 시스템 오류(횟수를 세지 않고 「잠시 뒤 다시」). 업무 실패가 maxTries 번이면 「검증 실패」 출구.
 */
export interface FormCheck {
  /** 등록 도구 id — 비우면 검증하지 않는다 */
  tool: string;
  /** 도구 입력 이름 → 이 폼의 항목 저장 이름(또는 앞에서 만든 대화 변수) */
  inputs: Record<string, string>;
  pass: { path: string; value: string };
  /** 실패 응답에서 고객에게 보일 문구의 경로 — 태그를 빼고 200자까지. 비었거나 값이 없으면 failText */
  messagePath: string;
  failText: string;
  /** 통과하면 응답의 값을 변수로 */
  map: { path: string; key: string }[];
  maxTries: number;
  /** 실패 문구를 보일 항목(저장 이름) — 비우면 확인 버튼 위 */
  field: string;
}
export const CHECK_DEFAULTS = { maxTries: 5, failText: '입력한 내용을 확인하지 못했어요. 다시 확인해 주세요.' } as const;
/** 응답 경로 — 점으로 이은 영문 · 숫자 · 밑줄 · 하이픈(목록 칸 · 도구 출력과 같은 꼴) */
export const CHECK_PATH_RE = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/;

/** 단계형 시트의 한 단계 — keys 는 이 단계 항목의 저장 이름, check 는 [다음] 때 부르는 단계 검증(제출 시 검증과 같은 모양) */
export interface FormStep { title: string; desc: string; keys: string[]; check: FormCheck | null }
/** steps 는 시트일 때만 읽는다(카드면 빈 배열 — 단계 없는 폼) */
export interface FormSpec { title: string; desc: string; submitLabel: string; echo: boolean; /** 칸이 다 찼을 때 「네 보내 주세요」 같은 짧은 대답으로도 낸다(기본 꺼짐 — 4-8 명세 9-5 는 고객이 [확인]을 누름) */ sayToSubmit: boolean; display: 'card' | 'sheet'; open: 'button' | 'auto'; fields: FormField[]; check: FormCheck | null; steps: FormStep[] }

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const int = (v: unknown, min: number, max: number, fallback: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback);

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});

/** 선택지 API 설정을 한 모양으로 — 칸이 객체가 아니면 없음(도구를 비워도 있음 — 저장 검사가 「도구를 골라 주세요」를 알린다) */
function readSource(v: unknown): ChoiceSource | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  return {
    tool: str(o.tool),
    inputs: Object.fromEntries(Object.entries(obj(o.inputs)).map(([k, x]) => [k, str(x)]).filter(([, x]) => x)),
    list: str(o.list), value: str(o.value), label: str(o.label), emptyText: str(o.emptyText),
    ok: readOk(o.ok),
    keep: (Array.isArray(o.keep) ? o.keep : []).map(obj).map((m) => ({ path: str(m.path), key: str(m.key) })),
    dateFormat: str(o.dateFormat),
  };
}
/** 주소 찾기 설정을 한 모양으로 — 칸이 객체가 아니면 없음(도구를 비워도 있음 — 저장 검사가 알린다) */
function readSearch(v: unknown): AddressSearch | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  return { tool: str(o.tool), input: str(o.input), list: str(o.list), road: str(o.road), zip: str(o.zip), sub: str(o.sub), ok: readOk(o.ok) };
}
/** 목록 항목 설정을 한 모양으로 — 칸 · 틀 · 줄은 목록 노드 읽기(listSpec)를 그대로 쓴다. 객체가 아니면 없음 */
function readList(v: unknown): FormList | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const from = (FORM_LIST_FROMS as readonly unknown[]).includes(o.from) ? (o.from as FormList['from']) : 'manual';
  const spec = listSpec({ ...o, from: from === 'manual' ? 'manual' : 'var', html: str(o.html) }, () => []);
  return {
    from, rows: from === 'manual' ? spec.rows : [], var: str(o.var), fields: spec.fields, maps: spec.maps,
    layout: spec.layout, cols: spec.cols, max: spec.max, html: spec.html, css: spec.css,
    emptyText: str(o.emptyText), value: str(o.value), label: str(o.label),
    keep: (Array.isArray(o.keep) ? o.keep : []).map(obj).map((m) => ({ field: str(m.field), key: str(m.key) })),
    tap: (FORM_LIST_TAPS as readonly unknown[]).includes(o.tap) ? (o.tap as FormList['tap']) : 'select',
  };
}
/** 본인인증 설정을 한 모양으로 — 객체가 아니면 없음 */
function readIdv(v: unknown): FormIdv | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>, s = obj(o.save);
  return { button: str(o.button), save: { name: str(s.name), phone: str(s.phone), birth: str(s.birth) } };
}
/** 성공 조건 — 경로 · 값이 둘 다 비면 없음(옛 설정과 같다) */
function readOk(v: unknown): { path: string; value: string } | null {
  const o = obj(v), path = str(o.path), value = str(o.value);
  return path || value ? { path, value } : null;
}

function readField(f: Record<string, unknown>): FormField {
  const v = f.visible && typeof f.visible === 'object' ? (f.visible as Record<string, unknown>) : null;
  const source = readSource(f.source);
  const labeled = !!source || Array.isArray(f.choices);
  const choices: Choice[] = source ? [] : Array.isArray(f.choices)
    ? (f.choices as unknown[]).filter((c) => c && typeof c === 'object').map((c) => {
      const o = c as Record<string, unknown>;
      return { value: str(o.value), label: str(o.label) || str(o.value), ...(str(o.parent) ? { parent: str(o.parent) } : {}), ...(o.wide === true ? { wide: true } : {}) };
    })
    : (Array.isArray(f.options) ? f.options.map(str) : []).map((o) => ({ value: o, label: o }));
  const d = f.digits && typeof f.digits === 'object' ? (f.digits as Record<string, unknown>) : null;
  const vf = f.verify && typeof f.verify === 'object' ? (f.verify as Record<string, unknown>) : {};
  return {
    key: str(f.key), label: str(f.label), type: str(f.type), required: f.required === true || f.type === 'phone_verify' || f.type === 'idv',
    choices, labeled, parent: str(f.parent),
    visible: v && str(v.target) ? { target: str(v.target), op: str(v.op) || 'eq', value: str(v.value), ...(Array.isArray(v.values) ? { values: v.values.map(str) } : {}) } : null,
    hint: str(f.hint),
    maxLength: int(f.maxLength, 1, FORM_LIMITS.value, FORM_LIMITS.value),
    digits: d ? { min: int(d.min, 1, FORM_LIMITS.digits, 1), max: int(d.max, 1, FORM_LIMITS.digits, FORM_LIMITS.digits) } : null,
    range: f.range === 'any' ? 'any' : 'future',
    mask: str(f.mask), keepRaw: f.keepRaw === true, echoHide: f.echoHide === true,
    columns: int(f.columns, 1, 4, 0),
    min: int(f.min, 0, FORM_LIMITS.options, 0), max: int(f.max, 1, FORM_LIMITS.options, 0),
    verify: { tries: int(vf.tries, 1, FORM_LIMITS.tries, VERIFY_DEFAULTS.tries), ttlMin: int(vf.ttlMin, 1, FORM_LIMITS.ttlMin, VERIFY_DEFAULTS.ttlMin), resendSec: int(vf.resendSec, 0, FORM_LIMITS.resendSec, VERIFY_DEFAULTS.resendSec) },
    source,
    search: readSearch(f.search),
    list: readList(f.list),
    idv: readIdv(f.idv),
  };
}

/** 제출 시 검증을 한 모양으로 — 도구를 고르지 않았으면 없음 */
function readCheck(v: unknown): FormCheck | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (!str(o.tool)) return null;
  const pass = obj(o.pass);
  return {
    tool: str(o.tool),
    inputs: Object.fromEntries(Object.entries(obj(o.inputs)).map(([k, x]) => [k, str(x)]).filter(([, x]) => x)),
    pass: { path: str(pass.path), value: str(pass.value) },
    messagePath: str(o.messagePath), failText: str(o.failText) || CHECK_DEFAULTS.failText,
    map: (Array.isArray(o.map) ? o.map : []).map(obj).map((m) => ({ path: str(m.path), key: str(m.key) })),
    maxTries: int(o.maxTries, 1, FORM_LIMITS.checkTries, CHECK_DEFAULTS.maxTries),
    field: str(o.field),
  };
}

/** 단계 목록을 한 모양으로 — 객체가 아닌 줄은 버리고 5개까지 */
function readSteps(v: unknown): FormStep[] {
  return (Array.isArray(v) ? v : []).filter((x: unknown) => x && typeof x === 'object' && !Array.isArray(x)).slice(0, FORM_LIMITS.steps).map((x) => {
    const o = x as Record<string, unknown>;
    return { title: str(o.title), desc: str(o.desc), keys: (Array.isArray(o.keys) ? o.keys : []).map(str).filter(Boolean), check: readCheck(o.check) };
  });
}

/** 폼 설정을 한 모양으로 — 모양이 틀린 칸은 빈 값 · 기본값으로 읽는다(검사는 formCfgErrors 가 따로 알린다) */
export function formSpec(c: Cfg): FormSpec {
  const fields = (Array.isArray(c.fields) ? c.fields : []).filter((f: unknown) => f && typeof f === 'object').map(readField);
  return { title: str(c.title), desc: str(c.desc), submitLabel: str(c.submitLabel), echo: c.echo !== false, sayToSubmit: c.sayToSubmit === true, display: c.display === 'sheet' ? 'sheet' : 'card', open: c.open === 'auto' ? 'auto' : 'button', fields, check: readCheck(c.check), steps: c.display === 'sheet' ? readSteps(c.steps) : [] };
}

/** 폼이 낼 수 있는 출구 — 휴대폰 인증이 있으면 「인증 3회 실패」, 제출 시 검증이 있으면 「검증 실패」 */
export function formPorts(c: Cfg): string[] {
  const spec = formSpec(c);
  return ['완료', ...(spec.fields.some((f) => f.type === 'phone_verify') ? ['인증 3회 실패'] : []), ...(spec.check || spec.steps.some((st) => st.check) ? ['검증 실패'] : []), '나가기'];
}

/** 항목 저장 이름 → 단계 번호(0부터). 어느 단계에도 없는 항목은 마지막 단계(만드는 중 — 공개 규칙이 막는다). 단계가 없으면 빈 표 */
export function stepOfKeys(spec: Pick<FormSpec, 'fields' | 'steps'>): Map<string, number> {
  const at = new Map<string, number>();
  if (!spec.steps.length) return at;
  spec.steps.forEach((st, i) => st.keys.forEach((k) => { if (!at.has(k)) at.set(k, i); }));
  spec.fields.forEach((f) => { if (!at.has(f.key)) at.set(f.key, spec.steps.length - 1); });
  return at;
}

/** 단계 검증이 받을 값 가운데 이 폼 항목을 고쳐 넣는 것(글자 · 숫자 항목) — 변수로 따로 만들지 않는다 */
export const STEP_ADJUST_TYPES: readonly string[] = ['text', 'number'];

/** 선택지를 불러올 때 쓰는 이 폼의 항목(앞 항목의 저장 이름) — 화면이 「다 찼나」를 판정한다. 대화 변수 이름은 넣지 않는다 */
export function remoteInputs(f: Pick<FormField, 'source' | 'parent'>, fields: Pick<FormField, 'key'>[]): string[] {
  if (!f.source) return [];
  const keys = new Set(fields.map((x) => x.key));
  return [...new Set([...(f.parent ? [f.parent] : []), ...Object.values(f.source.inputs)])].filter((k) => keys.has(k));
}

/** 상위값에 맞는 보기 — 상위 항목이 없으면 전부, 있으면 고른 상위값의 것만(상위를 고르기 전에는 없음). API 로 불러오는 항목은 없음(엔진이 보관한 목록을 본다) */
export const choicesFor = (f: FormField, values: Record<string, string>): Choice[] => (f.parent ? f.choices.filter((c) => c.parent === (values[f.parent] ?? '')) : f.choices);

/** 항목이 저장 이름 말고도 만드는 변수와 그 뜻 */
export function derivedVars(f: Pick<FormField, 'key' | 'type' | 'labeled' | 'keepRaw' | 'mask'>): { key: string; label: string }[] {
  const out: { key: string; label: string }[] = [];
  if (PICK_TYPES.includes(f.type) && f.labeled) out.push({ key: `${f.key}_label`, label: '표시명' });
  if (MULTI_TYPES.includes(f.type)) out.push({ key: `${f.key}_label`, label: '표시명들' }, { key: `${f.key}_count`, label: '고른 개수' });
  if (f.type === 'date') out.push({ key: `${f.key}_iso`, label: '날짜(YYYY-MM-DD)' });
  if (f.type === 'address') out.push({ key: `${f.key}_detail`, label: '상세주소' }, { key: `${f.key}_zip`, label: '우편번호' });
  if (f.type === 'phone_verify') out.push({ key: `${f.key}_verified`, label: '인증 여부' });
  if (f.type === 'list') out.push({ key: `${f.key}_label`, label: '표시값' });
  if (f.mask && f.keepRaw) out.push({ key: `${f.key}_masked`, label: '가린 값' });
  return out;
}
export const derivedKeys = (f: Pick<FormField, 'key' | 'type'> & Partial<Pick<FormField, 'labeled' | 'keepRaw' | 'mask'>>): string[] =>
  derivedVars({ labeled: false, keepRaw: false, mask: '', ...f }).map((d) => d.key);

/** 제출 시 검증이 통과하면 만드는 변수 */
export const checkVars = (spec: Pick<FormSpec, 'check'> & Partial<Pick<FormSpec, 'steps' | 'fields'>>): { key: string; label: string }[] => {
  const own = new Set((spec.fields ?? []).map((f) => f.key));
  const steps = (spec.steps ?? []).flatMap((st, i) => (st.check?.map ?? []).filter((m) => m.key && !own.has(m.key)).map((m) => ({ key: m.key, label: `${i + 1}단계 검증 응답 ${m.path}` })));
  return [...steps, ...(spec.check?.map ?? []).filter((m) => m.key).map((m) => ({ key: m.key, label: `검증 응답 ${m.path}` }))];
};

/** 선택지 API 의 「함께 저장할 값」이 만드는 변수 */
export const keepVars = (spec: { fields: (Pick<FormField, 'label' | 'source'> & Partial<Pick<FormField, 'type' | 'list' | 'idv'>>)[] }): { key: string; label: string }[] =>
  spec.fields.flatMap((f) => [
    ...(f.type === 'list' ? [] : (f.source?.keep ?? []).filter((k) => k.key).map((k) => ({ key: k.key, label: `「${f.label}」 줄의 ${k.path}` }))),
    ...(f.type === 'list' ? (f.list?.keep ?? []).filter((k) => k.key).map((k) => ({ key: k.key, label: `「${f.label}」 고른 줄의 ${k.field}` })) : []),
    ...(f.type === 'idv' && f.idv ? IDV_SAVES.filter(([k]) => f.idv!.save[k]).map(([k, name]) => ({ key: f.idv!.save[k], label: `본인인증 ${name}(가린 값)` })) : []),
  ]);

/** 화면이 내도 되는 값의 열쇠 — 항목 열쇠와 주소의 상세 · 우편번호 칸 */
export const inputKeys = (fields: FormField[]): string[] => fields.flatMap((f) => (f.type === 'address' ? [f.key, `${f.key}_detail`, `${f.key}_zip`] : [f.key]));

/**
 * 저장을 막는 규칙 — 고쳐야만 돌 수 있는 것(이름 규칙 · 겹침 · 상한 · 크기 · 조건과 상위 항목의 순서 · 값의 범위). 만드는 중인 빈 것(항목 없음 · 보기 없음)은 공개 규칙에서 본다.
 * T 는 노드 이름(「…」)
 */
export function formCfgErrors(c: Cfg, T: string): string[] {
  const out: string[] = [];
  const L = FORM_LIMITS;
  if (c.fields !== undefined && !Array.isArray(c.fields)) return [`${T}: 입력 항목 목록의 모양이 맞지 않습니다`];
  const spec = formSpec(c);
  const raw = (Array.isArray(c.fields) ? c.fields : []).filter((f: unknown) => f && typeof f === 'object') as Record<string, unknown>[];
  if (spec.title.length > L.title) out.push(`${T}: 폼 제목은 ${L.title}자까지입니다`);
  if (spec.desc.length > L.desc) out.push(`${T}: 폼 안내 문구는 ${L.desc}자까지입니다`);
  if (spec.submitLabel.length > L.submitLabel) out.push(`${T}: 확인 버튼 문구는 ${L.submitLabel}자까지입니다`);
  if (c.display !== undefined && !(FORM_DISPLAYS as readonly unknown[]).includes(c.display)) out.push(`${T}: 표시 방식은 「카드」 · 「전체 화면 시트」 중 하나여야 합니다`);
  if (c.open !== undefined && !(FORM_OPENS as readonly unknown[]).includes(c.open)) out.push(`${T}: 열리는 방식은 「버튼을 누르면」 · 「바로」 중 하나여야 합니다`);
  if (spec.fields.length > L.fields) out.push(`${T}: 입력 항목은 ${L.fields}개까지입니다`);
  const keys = spec.fields.map((f) => f.key);
  const made: string[] = [];
  spec.fields.forEach((f, i) => {
    const r = raw[i];
    const label = f.label;
    if (!FIELD_KEY_RE.test(f.key)) out.push(`${T} 「${label}」의 저장 이름은 영문 소문자·숫자·밑줄만 쓸 수 있습니다`);
    else if (f.key.startsWith('sys_')) out.push(`${T} 「${label}」의 저장 이름은 sys_ 로 시작할 수 없습니다(시스템 변수)`);
    for (const k of [f.key, ...derivedKeys(f), ...keepVars({ fields: [f] }).map((x) => x.key).filter((x) => FIELD_KEY_RE.test(x) && !x.startsWith('sys_'))]) {
      if (made.includes(k)) out.push(`${T}의 저장 이름 「${k}」가 겹칩니다`);
      made.push(k);
    }
    if (!(FORM_FIELD_TYPES as readonly string[]).includes(f.type)) out.push(`${T} 「${label}」의 종류 「${f.type}」를 알 수 없습니다`);
    if (label.length > L.label) out.push(`${T} 「${label.slice(0, 20)}…」의 이름은 ${L.label}자까지입니다`);
    if (f.hint.length > L.hint) out.push(`${T} 「${label}」의 흐린 안내는 ${L.hint}자까지입니다`);
    // 보기
    if (f.choices.length > L.options) out.push(`${T} 「${label}」의 보기는 ${L.options}개까지입니다`);
    if (f.choices.some((o) => o.value.length > L.option || o.label.length > L.option)) out.push(`${T} 「${label}」의 보기 하나는 ${L.option}자까지입니다`);
    if (f.choices.some((o) => !o.value.trim())) out.push(`${T} 「${label}」에 저장값이 빈 보기가 있습니다`);
    const values = f.choices.map((o) => `${o.parent ?? ''}|${o.value}`);
    const twice = f.choices.find((_o, j) => values.indexOf(values[j]) !== j);
    if (twice) out.push(`${T} 「${label}」의 보기 「${twice.value}」가 겹칩니다`);
    if (f.parent) {
      const pi = keys.indexOf(f.parent), p = spec.fields[pi];
      if (!p || pi >= i || !PICK_TYPES.includes(p.type)) out.push(`${T} 「${label}」의 상위 항목은 앞에 있는 선택 항목만 쓸 수 있습니다`);
      // 상위가 API 로 불러오는 항목이면 상위값을 미리 알 수 없어 보지 않는다
      else if (!p.source) {
        const wrong = f.choices.filter((o) => !p.choices.some((pc) => pc.value === o.parent));
        if (wrong.length) out.push(`${T} 「${label}」의 보기 「${wrong[0].label}」의 상위값 「${wrong[0].parent ?? ''}」가 「${p.label}」의 저장값에 없습니다`);
      }
    } else if (f.choices.some((o) => o.parent)) out.push(`${T} 「${label}」의 보기에 상위값이 있는데 상위 항목을 고르지 않았습니다`);
    if (f.type === 'checkbox') out.push(...multiErrors(f, r, T));
    if (f.type === 'list' || r.list !== undefined) out.push(...listFieldErrors(f, r, i, spec, T));
    if (f.type !== 'list' && f.source) out.push(...sourceErrors(f, i, spec.fields, T));
    if (f.type === 'idv' || r.idv !== undefined) out.push(...idvErrors(f, r, T));
    if (f.search) out.push(...searchErrors(f, T));
    if (r.columns !== undefined && f.columns === 0) out.push(`${T} 「${label}」의 버튼 배치는 한 줄에 1~4개입니다`);
    // 유형별 값
    if (r.maxLength !== undefined && (typeof r.maxLength !== 'number' || f.maxLength !== r.maxLength)) out.push(`${T} 「${label}」의 최대 글자 수는 1~${L.value}입니다`);
    const rd = (f.digits ? r.digits : {}) as Record<string, unknown>;
    if (f.digits && (f.digits.min > f.digits.max || (rd.min !== undefined && rd.min !== f.digits.min) || (rd.max !== undefined && rd.max !== f.digits.max))) out.push(`${T} 「${label}」의 자릿수는 1~${L.digits} 사이이고 최소가 최대보다 크지 않아야 합니다`);
    if (r.range !== undefined && !(DATE_RANGES as readonly string[]).includes(String(r.range))) out.push(`${T} 「${label}」의 날짜 범위는 「오늘부터」 · 「지난 날도」 중 하나여야 합니다`);
    if (f.type !== 'idv' && f.mask && !(MASKS_BY_TYPE[f.type] ?? []).includes(f.mask)) out.push(`${T} 「${label}」에는 「${f.mask}」 마스킹을 쓸 수 없습니다`);
    if (f.type !== 'idv' && f.keepRaw && !f.mask) out.push(`${T} 「${label}」은 마스킹을 고른 항목만 원본을 보관할 수 있습니다`);
    const vf = (r.verify && typeof r.verify === 'object' ? r.verify : {}) as Record<string, unknown>;
    if ((vf.tries !== undefined && vf.tries !== f.verify.tries) || (vf.ttlMin !== undefined && vf.ttlMin !== f.verify.ttlMin) || (vf.resendSec !== undefined && vf.resendSec !== f.verify.resendSec)) {
      out.push(`${T} 「${label}」의 인증 설정은 횟수 1~${L.tries} · 유효 시간 1~${L.ttlMin}분 · 다시 받기 간격 0~${L.resendSec}초입니다`);
    }
    // 보이는 조건
    if (f.visible && keys.includes(f.visible.target) && keys.indexOf(f.visible.target) >= i) out.push(`${T} 「${label}」의 보이는 조건은 앞 항목만 쓸 수 있습니다`);
    if (f.visible?.op === 'in' && !(f.visible.values ?? []).length) out.push(`${T} 「${label}」의 보이는 조건에 값을 하나 이상 골라 주세요`);
  });
  if (spec.fields.filter((f) => f.type === 'phone_verify').length > 1) out.push(`${T}: 휴대폰 인증 항목은 하나만 둘 수 있습니다`);
  if (spec.fields.filter((f) => f.type === 'list' && f.list?.tap === 'submit').length > 1) out.push(`${T}: 「누르면 이동」 목록 항목은 하나만 둘 수 있습니다`);
  if (spec.fields.filter((f) => f.type === 'idv').length > 1) out.push(`${T}: 휴대폰 본인인증 항목은 하나만 둘 수 있습니다`);
  if (spec.fields.some((f) => f.type === 'idv') && spec.fields.some((f) => f.type === 'phone_verify')) out.push(`${T}: 휴대폰 본인인증과 휴대폰 인증번호 항목은 한 폼에 함께 둘 수 없습니다`);
  out.push(...checkErrors(c.check, spec.check, spec, made, T));
  out.push(...stepErrors(c, spec, made, T));
  if (new TextEncoder().encode(JSON.stringify(c)).length > L.cfgBytes) out.push(`${T}: 입력 폼 설정이 ${L.cfgBytes / 1024}KB 를 넘습니다`);
  return out;
}

/** 여러 개 고르기의 저장 규칙 — 저장값의 쉼표, 최소 · 최대 개수 */
function multiErrors(f: FormField, r: Record<string, unknown>, T: string): string[] {
  const out: string[] = [], label = f.label;
  if (f.choices.some((o) => o.value.includes(MULTI_SEP))) out.push(`${T} 「${label}」: 여러 개 고르기 항목의 값에는 쉼표를 쓸 수 없습니다`);
  // 상위 항목이 있으면 상위값마다 보기 수가 다르다 — 가장 많은 쪽을 기준으로 본다
  const n = f.parent ? Math.max(0, ...f.choices.map((o) => f.choices.filter((x) => x.parent === o.parent).length)) : f.choices.length;
  const bad = (k: 'min' | 'max', lo: number) => r[k] !== undefined && r[k] !== null && r[k] !== '' && (r[k] !== f[k] || f[k] < lo || (n > 0 && f[k] > n));
  if (bad('min', 0)) out.push(`${T} 「${label}」의 최소 개수는 0~보기 수(${n}개)입니다`);
  if (bad('max', 1)) out.push(`${T} 「${label}」의 최대 개수는 1~보기 수(${n}개)이고, 비우면 제한이 없습니다`);
  if (f.max && f.min > f.max) out.push(`${T} 「${label}」의 최소 개수가 최대 개수보다 큽니다`);
  return out;
}

/** 선택지 API 의 저장 규칙 — 도구가 봇에 있는지 · 필수 입력은 문제 탭(rules.ts)이 본다 */
function sourceErrors(f: FormField, i: number, fields: FormField[], T: string): string[] {
  const L = FORM_LIMITS, k = f.source!, label = f.label, out: string[] = [];
  const keys = fields.map((x) => x.key);
  if (!SOURCE_TYPES.includes(f.type)) out.push(`${T} 「${label}」은 선택 · 날짜 항목만 API 로 불러올 수 있습니다`);
  if (!k.tool) out.push(`${T} 「${label}」의 API 도구를 골라 주세요`);
  const inputs = Object.values(k.inputs);
  if (inputs.length > L.sourceInputs || inputs.some((v) => !FIELD_KEY_RE.test(v))) out.push(`${T} 「${label}」의 API 입력은 ${L.sourceInputs}개까지이고 항목 · 변수 이름만 넣을 수 있습니다`);
  if (inputs.some((v) => keys.includes(v) && keys.indexOf(v) >= i)) out.push(`${T} 「${label}」의 API 입력은 앞에 있는 항목만 쓸 수 있습니다`);
  if (inputs.some((v) => { const x = fields[keys.indexOf(v)]; return !!x && keys.indexOf(v) < i && (!!x.mask || x.type === 'phone_verify' || x.type === 'bizno'); })) out.push(`${T} 「${label}」의 API 입력에는 가리는 항목을 쓸 수 없습니다`);
  const p = f.parent ? fields[keys.indexOf(f.parent)] : undefined;
  if (p && !inputs.includes(f.parent)) out.push(`${T} 「${label}」은 상위 항목 「${p.label}」을 API 입력에 넣어야 합니다`);
  if (!k.value || [k.list, k.value, k.label, k.ok?.path ?? '', ...k.keep.map((x) => x.path)].some((x) => x && (x.length > L.sourcePath || !CHECK_PATH_RE.test(x)))) out.push(`${T} 「${label}」의 응답 경로는 점으로 이은 영문 · 숫자 · 밑줄 ${L.sourcePath}자까지입니다(예: data.items)`);
  if (k.emptyText.length > L.emptyText) out.push(`${T} 「${label}」의 0건 문구는 ${L.emptyText}자까지입니다`);
  if (k.ok && !k.ok.value) out.push(`${T} 「${label}」의 성공 조건 값을 적어 주세요(경로를 비우면 2xx 이고 목록이 배열이면 성공)`);
  if (k.ok && k.ok.value.length > L.sourcePath) out.push(`${T} 「${label}」의 성공 조건 값은 ${L.sourcePath}자까지입니다`);
  if (k.keep.length > L.keep) out.push(`${T} 「${label}」에서 함께 저장할 값은 ${L.keep}개까지입니다`);
  k.keep.forEach((x) => {
    if (!x.path) out.push(`${T} 「${label}」에서 함께 저장할 값 「${x.key}」의 경로가 비어 있습니다`);
    if (!FIELD_KEY_RE.test(x.key) || x.key.startsWith('sys_')) out.push(`${T} 「${label}」에서 함께 저장할 이름 「${x.key}」은 영문 소문자로 시작하는 영문 소문자 · 숫자 · 밑줄이어야 합니다(sys_ 제외)`);
  });
  if (f.type === 'date' && k.dateFormat && !(DATE_FORMATS as readonly string[]).includes(k.dateFormat)) out.push(`${T} 「${label}」의 날짜 형식은 ${DATE_FORMATS.join(' · ')} 중 하나여야 합니다`);
  return out;
}

/**
 * 목록 항목의 저장 규칙(계약 4-6 1-2) — 칸 · 틀 · CSS · 코드 값 문장은 목록 노드 문장 앞에 「T 「label」의 목록: 」을 붙여 그대로 낸다.
 * api 의 도구 · 입력 · 경로는 선택지 API 규칙(sourceErrors)을 그대로 쓰되 저장값 · 표시값 · 함께 저장할 값은 목록 설정에서 고른다
 */
function listFieldErrors(f: FormField, r: Record<string, unknown>, i: number, spec: FormSpec, T: string): string[] {
  const L = FORM_LIMITS, label = f.label, out: string[] = [];
  const raw = r.list;
  if (f.type !== 'list') return [`${T} 「${label}」은 목록 항목만 목록 설정을 쓸 수 있습니다`];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [`${T} 「${label}」의 목록 설정이 없습니다`];
  const o = raw as Record<string, unknown>, k = f.list!;
  if (!(FORM_LIST_FROMS as readonly unknown[]).includes(o.from)) out.push(`${T} 「${label}」의 목록 데이터는 직접 입력 · 목록 변수 · API 중 하나여야 합니다`);
  const rows = Array.isArray(o.rows) ? o.rows : [];
  if (o.from === 'manual' && (rows.length < 1 || rows.length > 20)) out.push(`${T} 「${label}」의 직접 입력 항목은 1~20개입니다`);
  if (o.from === 'var' && !FIELD_KEY_RE.test(k.var)) out.push(`${T} 「${label}」의 목록 변수를 골라 주세요`);
  if (o.from === 'api') {
    if (!f.source) out.push(`${T} 「${label}」의 API 도구를 골라 주세요`);
    else {
      const s = f.source;
      if (s.value || s.label || s.keep.length) out.push(`${T} 「${label}」은 목록 설정에서 저장값 · 표시값 · 함께 저장할 값을 고릅니다`);
      // 도구 · 입력 · 목록 경로 · 성공 조건 · 0건 문구는 선택지 API 와 같은 문장(저장값 경로는 칸이 맡으므로 빈 값을 채워 본다)
      out.push(...sourceErrors({ ...f, type: 'select', source: { ...s, value: s.value || 'value', label: '', keep: [] } }, i, spec.fields, T).filter((e) => !e.includes('선택 · 날짜 항목만')));
    }
  }
  // 빈 틀은 목록 노드와 같은 판정(html 칸이 문자열인데 비어 있으면 막는다 — 칸이 없는 옛 설정은 옛 모양으로 그린다)
  if (typeof o.html === 'string' && !o.html.trim()) out.push(`${T} 「${label}」의 목록 항목 HTML 이 비어 있습니다. 설정 창에서 [기본 틀 넣기]를 눌러 주세요`);
  // 목록 노드 문장 — 출처 · 줄 수 · 0건 문구는 위에서 따로 본다
  const node = { ...o, from: o.from === 'manual' ? 'manual' : 'var', html: str(o.html), emptyText: '', rows: o.from === 'manual' ? rows : undefined };
  out.push(...listCfgErrors(node, '').filter((e) => !e.includes('직접 입력 항목은')).map((e) => `${T} 「${label}」의 목록${e}`));
  const keys = k.fields.map((x) => x.key);
  if (!k.value || !keys.includes(k.value)) out.push(`${T} 「${label}」의 저장값 칸을 골라 주세요`);
  if (k.label && !keys.includes(k.label)) out.push(`${T} 「${label}」의 표시값 칸 「${k.label}」이 목록 칸에 없습니다`);
  if (k.keep.length > L.keep) out.push(`${T} 「${label}」에서 함께 저장할 값은 ${L.keep}개까지입니다`);
  k.keep.forEach((x) => {
    if (!keys.includes(x.field)) out.push(`${T} 「${label}」에서 함께 저장할 칸 「${x.field}」이 목록 칸에 없습니다`);
    if (!FIELD_KEY_RE.test(x.key) || x.key.startsWith('sys_')) out.push(`${T} 「${label}」에서 함께 저장할 이름 「${x.key}」은 영문 소문자로 시작하는 영문 소문자 · 숫자 · 밑줄이어야 합니다(sys_ 제외)`);
  });
  const sheet = spec.display === 'sheet';
  if (!(FORM_LIST_TAPS as readonly unknown[]).includes(o.tap)) out.push(`${T} 「${label}」의 누르면 동작을 골라 주세요`);
  else if (k.tap === 'next' && !spec.steps.length) out.push(`${T} 「${label}」의 「누르면 다음 단계」는 단계가 있는 전체 화면 시트에서만 쓸 수 있습니다`);
  else if (k.tap === 'submit' && sheet) out.push(`${T} 「${label}」의 「누르면 이동」은 카드에서만 쓸 수 있습니다`);
  else if (k.tap === 'next') {
    const at = stepOfKeys(spec), mine = at.get(f.key);
    const last = spec.fields.filter((x) => at.get(x.key) === mine).pop();
    if (last?.key !== f.key) out.push(`${T} 「${label}」의 「누르면 다음 단계」 목록은 그 단계의 마지막 항목이어야 합니다`);
  }
  if (k.emptyText.length > L.emptyText) out.push(`${T} 「${label}」의 0건 문구는 ${L.emptyText}자까지입니다`);
  return out;
}

/** 본인인증 항목의 저장 규칙(계약 4-6 2-2) — 한 폼에 하나 · 인증번호 항목과 함께 둘 수 없음은 폼 전체에서 본다 */
function idvErrors(f: FormField, r: Record<string, unknown>, T: string): string[] {
  const label = f.label, out: string[] = [];
  if (f.type !== 'idv') return [`${T} 「${label}」은 본인인증 항목만 본인인증 설정을 쓸 수 있습니다`];
  if (!f.idv) return [`${T} 「${label}」의 본인인증 설정이 없습니다`];
  const b = f.idv.button.trim();
  if (!b || f.idv.button.length > 20) out.push(`${T} 「${label}」의 버튼 문구는 1~20자입니다`);
  IDV_SAVES.forEach(([k]) => {
    const name = f.idv!.save[k];
    if (name && (!FIELD_KEY_RE.test(name) || name.startsWith('sys_'))) out.push(`${T} 「${label}」의 결과 저장 이름 「${name}」은 영문 소문자로 시작하는 영문 소문자 · 숫자 · 밑줄이어야 합니다(sys_ 제외)`);
  });
  if (r.mask !== undefined || r.keepRaw !== undefined) out.push(`${T} 「${label}」의 결과는 늘 가린 값으로 저장합니다`);
  return out;
}

/** 주소 찾기의 저장 규칙 — 도구가 봇에 있는지 · 검색어 입력이 도구에 있는지는 문제 탭(rules.ts)이 본다 */
function searchErrors(f: FormField, T: string): string[] {
  const L = FORM_LIMITS, k = f.search!, label = f.label, out: string[] = [];
  if (f.type !== 'address') out.push(`${T} 「${label}」은 주소 항목만 주소 찾기를 쓸 수 있습니다`);
  if (!k.tool) out.push(`${T} 「${label}」의 주소 찾기 도구를 골라 주세요`);
  if (!k.input || k.input.length > L.sourcePath) out.push(`${T} 「${label}」의 주소 찾기 검색어를 넣을 도구 입력을 골라 주세요`);
  if (!k.road || [k.list, k.road, k.zip, k.sub, k.ok?.path ?? ''].some((x) => x && (x.length > L.sourcePath || !CHECK_PATH_RE.test(x)))) out.push(`${T} 「${label}」의 주소 찾기 응답 경로는 점으로 이은 영문 · 숫자 · 밑줄 ${L.sourcePath}자까지입니다(예: results.road)`);
  if (k.ok && !k.ok.value) out.push(`${T} 「${label}」의 주소 찾기 성공 조건 값을 적어 주세요(경로를 비우면 2xx 이고 목록이 배열이면 성공)`);
  if (k.ok && k.ok.value.length > L.sourcePath) out.push(`${T} 「${label}」의 주소 찾기 성공 조건 값은 ${L.sourcePath}자까지입니다`);
  return out;
}

/** 제출 시 검증의 저장 규칙 — 모양 · 상한 · 이름(변수로 받을 이름은 항목이 만드는 이름과 겹치지 않게). 도구가 있는지 · 필수 입력은 봇의 도구 목록을 아는 문제 탭(rules.ts)이 본다 */
function checkErrors(r: unknown, k: FormCheck | null, spec: FormSpec, made: string[], T: string, W = '제출 시 검증', skipMap: string[] = [], fieldIn?: string[]): string[] {
  const L = FORM_LIMITS;
  const out: string[] = [];
  if (r === undefined || r === null) return out;
  if (typeof r !== 'object' || Array.isArray(r)) return [`${T}: ${W} 설정의 모양이 맞지 않습니다`];
  if (!k) return out;
  const inputs = Object.entries(k.inputs);
  if (inputs.length > L.checkInputs) out.push(`${T}: ${W}의 입력은 ${L.checkInputs}개까지입니다`);
  if (inputs.some(([, v]) => !FIELD_KEY_RE.test(v))) out.push(`${T}: ${W}의 입력에는 항목 · 변수 이름만 넣을 수 있습니다`);
  const paths = [k.pass.path, k.messagePath, ...k.map.map((m) => m.path)].filter(Boolean);
  if (paths.some((p) => p.length > L.checkPath || !CHECK_PATH_RE.test(p))) out.push(`${T}: ${W}의 응답 경로는 점으로 이은 영문 · 숫자 · 밑줄 ${L.checkPath}자까지입니다(예: result.code)`);
  if (k.pass.path && !k.pass.value) out.push(`${T}: ${W}의 통과 값을 적어 주세요(경로를 비우면 2xx 응답이면 통과)`);
  if (k.pass.value.length > L.checkPath) out.push(`${T}: ${W}의 통과 값은 ${L.checkPath}자까지입니다`);
  if (k.failText.length > L.checkText) out.push(`${T}: ${W}의 실패 문구는 ${L.checkText}자까지입니다`);
  if (k.map.length > L.checkMap) out.push(`${T}: ${W}에서 받을 변수는 ${L.checkMap}개까지입니다`);
  k.map.forEach((m) => {
    if (!m.path) out.push(`${T}: ${W}에서 받을 변수 「${m.key}」의 응답 경로가 비어 있습니다`);
    if (!FIELD_KEY_RE.test(m.key) || m.key.startsWith('sys_')) out.push(`${T}: ${W}에서 받을 변수 이름 「${m.key}」은 영문 소문자로 시작하는 영문 소문자 · 숫자 · 밑줄이어야 합니다(sys_ 제외)`);
    else if (skipMap.includes(m.key)) return;
    else if (made.includes(m.key)) out.push(`${T}의 저장 이름 「${m.key}」가 겹칩니다`);
    made.push(m.key);
  });
  const rr = r as Record<string, unknown>;
  if (rr.maxTries !== undefined && rr.maxTries !== k.maxTries) out.push(`${T}: ${W}의 실패 횟수는 1~${L.checkTries}번입니다`);
  if (k.field && !(fieldIn ?? spec.fields.map((f) => f.key)).includes(k.field)) out.push(`${T}: ${W}의 실패 문구를 보일 항목 「${k.field}」이 이 폼에 없습니다`);
  return out;
}

/** 단계 정의의 저장 규칙 — 시트에서만, 5개까지, 항목은 한 단계에 · 폼 차례대로, 상위 항목 · 보이는 조건 · 단계 검증 입력은 같거나 앞 단계 */
function stepErrors(c: Cfg, spec: FormSpec, made: string[], T: string): string[] {
  const L = FORM_LIMITS, out: string[] = [];
  if (c.steps === undefined || c.steps === null) return out;
  const raw = Array.isArray(c.steps) ? c.steps : null;
  if (!raw || raw.some((x: unknown) => !x || typeof x !== 'object' || Array.isArray(x))) return [`${T}: 단계 목록의 모양이 맞지 않습니다`];
  if (!raw.length) return out;
  if (c.display !== 'sheet') return [`${T}: 단계는 전체 화면 시트에서만 쓸 수 있습니다`];
  if (raw.length > L.steps) out.push(`${T}: 단계는 ${L.steps}개까지입니다`);
  const steps = spec.steps, keys = spec.fields.map((f) => f.key);
  steps.forEach((st, i) => {
    const n = i + 1;
    if (st.title.length > L.stepTitle) out.push(`${T}: ${n}단계 제목은 ${L.stepTitle}자까지입니다`);
    if (st.desc.length > L.stepDesc) out.push(`${T}: ${n}단계 안내는 ${L.stepDesc}자까지입니다`);
    st.keys.filter((k) => !keys.includes(k)).forEach((k) => out.push(`${T}: ${n}단계의 항목 「${k}」가 이 폼에 없습니다`));
    const at = st.keys.filter((k) => keys.includes(k)).map((k) => keys.indexOf(k));
    if (at.some((x, j) => j > 0 && x <= at[j - 1])) out.push(`${T}: ${n}단계의 항목 차례가 폼 항목 차례와 다릅니다`);
  });
  spec.fields.forEach((f) => { if (steps.filter((st) => st.keys.includes(f.key)).length > 1) out.push(`${T} 「${f.label}」이 두 단계에 들어 있습니다`); });
  const stepOf = stepOfKeys(spec);
  spec.fields.forEach((f) => {
    const mine = stepOf.get(f.key)!;
    if (f.parent && stepOf.has(f.parent) && stepOf.get(f.parent)! > mine) out.push(`${T} 「${f.label}」의 상위 항목은 같거나 앞 단계여야 합니다`);
    if (f.visible && stepOf.has(f.visible.target) && stepOf.get(f.visible.target)! > mine) out.push(`${T} 「${f.label}」의 보이는 조건은 같거나 앞 단계 항목만 쓸 수 있습니다`);
  });
  steps.forEach((st, i) => {
    const n = i + 1, W = `${n}단계 검증`;
    const rawCheck = (raw[i] as Record<string, unknown>).check;
    const mineKeys = spec.fields.filter((f) => stepOf.get(f.key) === i).map((f) => f.key);
    out.push(...checkErrors(rawCheck, st.check, spec, made, T, W, keys, mineKeys));
    if (!st.check) return;
    Object.entries(st.check.inputs).forEach(([input, v]) => { if (stepOf.has(v) && stepOf.get(v)! > i) out.push(`${T}: ${W}의 입력 「${input}」에는 같거나 앞 단계 항목만 넣을 수 있습니다`); });
    st.check.map.forEach((m) => {
      if (!keys.includes(m.key)) return;
      const f = spec.fields[keys.indexOf(m.key)];
      if (stepOf.get(m.key)! > i || !STEP_ADJUST_TYPES.includes(f.type)) out.push(`${T}: ${W}이 받을 값 「${m.key}」은 같거나 앞 단계의 글자 · 숫자 항목이어야 합니다`);
    });
  });
  return out;
}

/** 공개를 막는 규칙 — 만드는 중에는 저장할 수 있지만 고객에게 내보낼 수는 없는 것 */
export function formPublishErrors(c: Cfg, T: string): string[] {
  const spec = formSpec(c);
  const out: string[] = [];
  if (!spec.fields.length) out.push(`${T}에 입력 항목이 없습니다`);
  spec.fields.forEach((f) => { if (CHOICE_TYPES.includes(f.type) && !f.source && !f.choices.length) out.push(`${T} 「${f.label}」에 보기가 없습니다`); });
  const keys = spec.fields.map((f) => f.key);
  spec.steps.forEach((st, i) => {
    if (!st.title.trim()) out.push(`${T}: ${i + 1}단계 제목을 적어 주세요`);
    if (!st.keys.some((k) => keys.includes(k))) out.push(`${T}: ${i + 1}단계에 입력 항목이 없습니다`);
  });
  if (spec.steps.length) spec.fields.forEach((f) => { if (!spec.steps.some((st) => st.keys.includes(f.key))) out.push(`${T} 「${f.label}」의 단계를 골라 주세요`); });
  return out;
}
