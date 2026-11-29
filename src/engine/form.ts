// 입력 폼 노드의 설정 — 한 모양으로 읽기(formSpec), 저장을 막는 규칙(formCfgErrors), 공개를 막는 규칙(formPublishErrors), 항목이 만드는 변수(fieldVars).
// 대화 실행 서비스(엔진)와 관리자 편집기(문제 탭 · 설정)가 같이 쓴다 — botstudio-admin/src/lib/form.ts 에 같은 사본이 있다(check-shared-code.sh).
// 설계 서비스의 FormRules.php 가 같은 상한 · 문장으로 저장과 공개를 막는다. 옛 그래프(보기는 글자 배열, 보이는 조건은 값 하나)는 고치지 않고 그대로 읽는다 —
// 새 칸은 모두 없어도 되고, 없으면 지금까지의 동작이다.
import type { Visible } from './cond.ts';
import { MASK_TYPES } from './mask.ts';
import type { Cfg } from './types.ts';

export const FORM_LIMITS = {
  fields: 30, title: 100, desc: 500, label: 40, hint: 60, submitLabel: 20, options: 100, option: 100, cfgBytes: 60 * 1024,
  value: 500, values: 50, valueBytes: 16 * 1024, digits: 30, address: 200, tries: 10, ttlMin: 10, resendSec: 300,
} as const;
/** 저장 이름 — 영문 소문자로 시작하는 영문 소문자 · 숫자 · 밑줄 41자까지(다른 노드의 저장 이름과 같은 규칙) */
export const FIELD_KEY_RE = /^[a-z][a-z0-9_]{0,40}$/;
export const FORM_FIELD_TYPES = ['radio', 'select', 'text', 'number', 'date', 'time', 'phone_verify', 'bizno', 'consent', 'address'] as const;
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];
/** 보기 안에서 고르는 항목 */
export const PICK_TYPES: readonly string[] = ['radio', 'select'];
/** 항목 유형마다 고를 수 있는 마스킹 — 보기에서 고르는 항목은 정해진 값만 저장하므로 없다. 휴대폰 인증 · 사업자등록번호는 늘 가린다 */
export const MASKS_BY_TYPE: Record<string, readonly string[]> = {
  text: MASK_TYPES, number: ['phone', 'birth', 'card', 'account', 'bizno'], date: ['birth'], address: ['address'],
};
/** 인증 기본값 — 지금까지의 고정값(3번 틀리면 · 3분 · 다시 받기 간격 없음) */
export const VERIFY_DEFAULTS = { tries: 3, ttlMin: 3, resendSec: 0 } as const;
export const DATE_RANGES = ['future', 'any'] as const;
/** 동의 · 인증 값 */
export const YES = '예', NO = '아니오';

export interface Choice { value: string; label: string; parent?: string; wide?: boolean }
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
  /** 선택 버튼 배치 — 0 이면 자동 */
  columns: number;
  verify: { tries: number; ttlMin: number; resendSec: number };
}
export interface FormSpec { title: string; desc: string; submitLabel: string; echo: boolean; fields: FormField[] }

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const int = (v: unknown, min: number, max: number, fallback: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback);

function readField(f: Record<string, unknown>): FormField {
  const v = f.visible && typeof f.visible === 'object' ? (f.visible as Record<string, unknown>) : null;
  const labeled = Array.isArray(f.choices);
  const choices: Choice[] = labeled
    ? (f.choices as unknown[]).filter((c) => c && typeof c === 'object').map((c) => {
      const o = c as Record<string, unknown>;
      return { value: str(o.value), label: str(o.label) || str(o.value), ...(str(o.parent) ? { parent: str(o.parent) } : {}), ...(o.wide === true ? { wide: true } : {}) };
    })
    : (Array.isArray(f.options) ? f.options.map(str) : []).map((o) => ({ value: o, label: o }));
  const d = f.digits && typeof f.digits === 'object' ? (f.digits as Record<string, unknown>) : null;
  const vf = f.verify && typeof f.verify === 'object' ? (f.verify as Record<string, unknown>) : {};
  return {
    key: str(f.key), label: str(f.label), type: str(f.type), required: f.required === true || f.type === 'phone_verify',
    choices, labeled, parent: str(f.parent),
    visible: v && str(v.target) ? { target: str(v.target), op: str(v.op) || 'eq', value: str(v.value), ...(Array.isArray(v.values) ? { values: v.values.map(str) } : {}) } : null,
    hint: str(f.hint),
    maxLength: int(f.maxLength, 1, FORM_LIMITS.value, FORM_LIMITS.value),
    digits: d ? { min: int(d.min, 1, FORM_LIMITS.digits, 1), max: int(d.max, 1, FORM_LIMITS.digits, FORM_LIMITS.digits) } : null,
    range: f.range === 'any' ? 'any' : 'future',
    mask: str(f.mask), keepRaw: f.keepRaw === true,
    columns: int(f.columns, 1, 4, 0),
    verify: { tries: int(vf.tries, 1, FORM_LIMITS.tries, VERIFY_DEFAULTS.tries), ttlMin: int(vf.ttlMin, 1, FORM_LIMITS.ttlMin, VERIFY_DEFAULTS.ttlMin), resendSec: int(vf.resendSec, 0, FORM_LIMITS.resendSec, VERIFY_DEFAULTS.resendSec) },
  };
}

/** 폼 설정을 한 모양으로 — 모양이 틀린 칸은 빈 값 · 기본값으로 읽는다(검사는 formCfgErrors 가 따로 알린다) */
export function formSpec(c: Cfg): FormSpec {
  const fields = (Array.isArray(c.fields) ? c.fields : []).filter((f: unknown) => f && typeof f === 'object').map(readField);
  return { title: str(c.title), desc: str(c.desc), submitLabel: str(c.submitLabel), echo: c.echo !== false, fields };
}

/** 상위값에 맞는 보기 — 상위 항목이 없으면 전부, 있으면 고른 상위값의 것만(상위를 고르기 전에는 없음) */
export const choicesFor = (f: FormField, values: Record<string, string>): Choice[] => (f.parent ? f.choices.filter((c) => c.parent === (values[f.parent] ?? '')) : f.choices);

/** 항목이 저장 이름 말고도 만드는 변수와 그 뜻 */
export function derivedVars(f: Pick<FormField, 'key' | 'type' | 'labeled' | 'keepRaw' | 'mask'>): { key: string; label: string }[] {
  const out: { key: string; label: string }[] = [];
  if (PICK_TYPES.includes(f.type) && f.labeled) out.push({ key: `${f.key}_label`, label: '표시명' });
  if (f.type === 'date') out.push({ key: `${f.key}_iso`, label: '날짜(YYYY-MM-DD)' });
  if (f.type === 'address') out.push({ key: `${f.key}_detail`, label: '상세주소' }, { key: `${f.key}_zip`, label: '우편번호' });
  if (f.type === 'phone_verify') out.push({ key: `${f.key}_verified`, label: '인증 여부' });
  if (f.mask && f.keepRaw) out.push({ key: `${f.key}_masked`, label: '가린 값' });
  return out;
}
export const derivedKeys = (f: Pick<FormField, 'key' | 'type'> & Partial<Pick<FormField, 'labeled' | 'keepRaw' | 'mask'>>): string[] =>
  derivedVars({ labeled: false, keepRaw: false, mask: '', ...f }).map((d) => d.key);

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
  if (spec.fields.length > L.fields) out.push(`${T}: 입력 항목은 ${L.fields}개까지입니다`);
  const keys = spec.fields.map((f) => f.key);
  const made: string[] = [];
  spec.fields.forEach((f, i) => {
    const r = raw[i];
    const label = f.label;
    if (!FIELD_KEY_RE.test(f.key)) out.push(`${T} 「${label}」의 저장 이름은 영문 소문자·숫자·밑줄만 쓸 수 있습니다`);
    else if (f.key.startsWith('sys_')) out.push(`${T} 「${label}」의 저장 이름은 sys_ 로 시작할 수 없습니다(시스템 변수)`);
    for (const k of [f.key, ...derivedKeys(f)]) {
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
      else {
        const wrong = f.choices.filter((o) => !p.choices.some((pc) => pc.value === o.parent));
        if (wrong.length) out.push(`${T} 「${label}」의 보기 「${wrong[0].label}」의 상위값 「${wrong[0].parent ?? ''}」가 「${p.label}」의 저장값에 없습니다`);
      }
    } else if (f.choices.some((o) => o.parent)) out.push(`${T} 「${label}」의 보기에 상위값이 있는데 상위 항목을 고르지 않았습니다`);
    if (r.columns !== undefined && f.columns === 0) out.push(`${T} 「${label}」의 버튼 배치는 한 줄에 1~4개입니다`);
    // 유형별 값
    if (r.maxLength !== undefined && (typeof r.maxLength !== 'number' || f.maxLength !== r.maxLength)) out.push(`${T} 「${label}」의 최대 글자 수는 1~${L.value}입니다`);
    const rd = (f.digits ? r.digits : {}) as Record<string, unknown>;
    if (f.digits && (f.digits.min > f.digits.max || (rd.min !== undefined && rd.min !== f.digits.min) || (rd.max !== undefined && rd.max !== f.digits.max))) out.push(`${T} 「${label}」의 자릿수는 1~${L.digits} 사이이고 최소가 최대보다 크지 않아야 합니다`);
    if (r.range !== undefined && !(DATE_RANGES as readonly string[]).includes(String(r.range))) out.push(`${T} 「${label}」의 날짜 범위는 「오늘부터」 · 「지난 날도」 중 하나여야 합니다`);
    if (f.mask && !(MASKS_BY_TYPE[f.type] ?? []).includes(f.mask)) out.push(`${T} 「${label}」에는 「${f.mask}」 마스킹을 쓸 수 없습니다`);
    if (f.keepRaw && !f.mask) out.push(`${T} 「${label}」은 마스킹을 고른 항목만 원본을 보관할 수 있습니다`);
    const vf = (r.verify && typeof r.verify === 'object' ? r.verify : {}) as Record<string, unknown>;
    if ((vf.tries !== undefined && vf.tries !== f.verify.tries) || (vf.ttlMin !== undefined && vf.ttlMin !== f.verify.ttlMin) || (vf.resendSec !== undefined && vf.resendSec !== f.verify.resendSec)) {
      out.push(`${T} 「${label}」의 인증 설정은 횟수 1~${L.tries} · 유효 시간 1~${L.ttlMin}분 · 다시 받기 간격 0~${L.resendSec}초입니다`);
    }
    // 보이는 조건
    if (f.visible && keys.includes(f.visible.target) && keys.indexOf(f.visible.target) >= i) out.push(`${T} 「${label}」의 보이는 조건은 앞 항목만 쓸 수 있습니다`);
    if (f.visible?.op === 'in' && !(f.visible.values ?? []).length) out.push(`${T} 「${label}」의 보이는 조건에 값을 하나 이상 골라 주세요`);
  });
  if (spec.fields.filter((f) => f.type === 'phone_verify').length > 1) out.push(`${T}: 휴대폰 인증 항목은 하나만 둘 수 있습니다`);
  if (new TextEncoder().encode(JSON.stringify(c)).length > L.cfgBytes) out.push(`${T}: 입력 폼 설정이 ${L.cfgBytes / 1024}KB 를 넘습니다`);
  return out;
}

/** 공개를 막는 규칙 — 만드는 중에는 저장할 수 있지만 고객에게 내보낼 수는 없는 것 */
export function formPublishErrors(c: Cfg, T: string): string[] {
  const spec = formSpec(c);
  const out: string[] = [];
  if (!spec.fields.length) out.push(`${T}에 입력 항목이 없습니다`);
  spec.fields.forEach((f) => { if (PICK_TYPES.includes(f.type) && !f.choices.length) out.push(`${T} 「${f.label}」에 보기가 없습니다`); });
  return out;
}
