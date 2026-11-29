// 입력 폼 노드의 설정 — 한 모양으로 읽기(formSpec), 저장을 막는 규칙(formCfgErrors), 공개를 막는 규칙(formPublishErrors).
// 대화 실행 서비스(엔진)와 관리자 편집기(문제 탭 · 설정)가 같이 쓴다 — botstudio-admin/src/lib/form.ts 에 같은 사본이 있다(check-shared-code.sh).
// 설계 서비스의 FormRules.php 가 같은 상한 · 문장으로 저장과 공개를 막는다. 옛 그래프(보기는 글자 배열, 보이는 조건은 값 하나)는 고치지 않고 그대로 읽는다.
import type { Visible } from './cond.ts';
import type { Cfg } from './types.ts';

export const FORM_LIMITS = { fields: 30, title: 100, desc: 500, label: 40, options: 100, option: 100, cfgBytes: 60 * 1024, value: 500, values: 50, valueBytes: 16 * 1024 } as const;
/** 저장 이름 — 영문 소문자로 시작하는 영문 소문자 · 숫자 · 밑줄 41자까지(다른 노드의 저장 이름과 같은 규칙) */
export const FIELD_KEY_RE = /^[a-z][a-z0-9_]{0,40}$/;
export const FORM_FIELD_TYPES = ['radio', 'select', 'text', 'number', 'date', 'time', 'phone_verify', 'bizno'] as const;
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];
/** 보기 안에서 고르는 항목 */
export const PICK_TYPES: readonly string[] = ['radio', 'select'];

export interface FormField { key: string; label: string; type: string; required: boolean; options: string[]; visible: Visible | null }
export interface FormSpec { title: string; desc: string; fields: FormField[] }

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/** 폼 설정을 한 모양으로 — 모양이 틀린 칸은 빈 값으로 읽는다(검사는 formCfgErrors 가 따로 알린다) */
export function formSpec(c: Cfg): FormSpec {
  const fields = (Array.isArray(c.fields) ? c.fields : []).filter((f: unknown) => f && typeof f === 'object').map((f: Record<string, unknown>): FormField => {
    const v = f.visible && typeof f.visible === 'object' ? (f.visible as Record<string, unknown>) : null;
    return {
      key: str(f.key), label: str(f.label), type: str(f.type), required: f.required === true,
      options: Array.isArray(f.options) ? f.options.map(str) : [],
      visible: v && str(v.target) ? { target: str(v.target), op: str(v.op) || 'eq', value: str(v.value) } : null,
    };
  });
  return { title: str(c.title), desc: str(c.desc), fields };
}

/** 항목이 저장 이름 말고도 만드는 변수 — 휴대폰 인증은 {key}_verified */
export const derivedKeys = (f: Pick<FormField, 'key' | 'type'>): string[] => (f.type === 'phone_verify' ? [`${f.key}_verified`] : []);

/**
 * 저장을 막는 규칙 — 고쳐야만 돌 수 있는 것(이름 규칙 · 겹침 · 상한 · 크기 · 조건의 순서). 만드는 중인 빈 것(항목 없음 · 보기 없음)은 공개 규칙에서 본다.
 * T 는 노드 이름(「…」)
 */
export function formCfgErrors(c: Cfg, T: string): string[] {
  const out: string[] = [];
  const L = FORM_LIMITS;
  if (c.fields !== undefined && !Array.isArray(c.fields)) return [`${T}: 입력 항목 목록의 모양이 맞지 않습니다`];
  const spec = formSpec(c);
  if (spec.title.length > L.title) out.push(`${T}: 폼 제목은 ${L.title}자까지입니다`);
  if (spec.desc.length > L.desc) out.push(`${T}: 폼 안내 문구는 ${L.desc}자까지입니다`);
  if (spec.fields.length > L.fields) out.push(`${T}: 입력 항목은 ${L.fields}개까지입니다`);
  const keys = spec.fields.map((f) => f.key);
  const made: string[] = [];
  spec.fields.forEach((f, i) => {
    if (!FIELD_KEY_RE.test(f.key)) out.push(`${T} 「${f.label}」의 저장 이름은 영문 소문자·숫자·밑줄만 쓸 수 있습니다`);
    else if (f.key.startsWith('sys_')) out.push(`${T} 「${f.label}」의 저장 이름은 sys_ 로 시작할 수 없습니다(시스템 변수)`);
    for (const k of [f.key, ...derivedKeys(f)]) {
      if (made.includes(k)) out.push(`${T}의 저장 이름 「${k}」가 겹칩니다`);
      made.push(k);
    }
    if (!(FORM_FIELD_TYPES as readonly string[]).includes(f.type)) out.push(`${T} 「${f.label}」의 종류 「${f.type}」를 알 수 없습니다`);
    if (f.label.length > L.label) out.push(`${T} 「${f.label.slice(0, 20)}…」의 이름은 ${L.label}자까지입니다`);
    if (f.options.length > L.options) out.push(`${T} 「${f.label}」의 보기는 ${L.options}개까지입니다`);
    if (f.options.some((o) => o.length > L.option)) out.push(`${T} 「${f.label}」의 보기 하나는 ${L.option}자까지입니다`);
    const twice = f.options.find((o, j) => f.options.indexOf(o) !== j);
    if (twice !== undefined) out.push(`${T} 「${f.label}」의 보기 「${twice}」가 겹칩니다`);
    if (f.visible && keys.includes(f.visible.target) && keys.indexOf(f.visible.target) >= i) out.push(`${T} 「${f.label}」의 보이는 조건은 앞 항목만 쓸 수 있습니다`);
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
  spec.fields.forEach((f) => { if (PICK_TYPES.includes(f.type) && !f.options.length) out.push(`${T} 「${f.label}」에 보기가 없습니다`); });
  return out;
}
