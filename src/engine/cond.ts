// 조건 한 줄의 판정 — 조건 분기 노드와 입력 폼의 「보이는 조건」이 같이 쓴다. 가져오는 것이 없는 파일이라 세 곳에 같은 사본을 둔다:
// 대화 실행 서비스(엔진 · 서버의 다시 판정), 관리자 페이지(src/lib/cond.ts — 편집기 · 테스트 탭), 고객 채팅창(src/lib/cond.ts — 화면의 보이기 · 숨기기).
// 화면과 서버가 다른 함수로 판정하면, 화면에는 보이는데 서버는 숨겨서 받지 않는(또는 그 반대) 항목이 생긴다 — check-shared-code.sh 가 세 사본을 견준다.

export interface CondRow { target: string; op: string; value: string }

/**
 * multi 는 여러 개 고르기 항목의 저장 이름 — 그 값(「red,blue」)의 포함 · 포함하지 않음은 글자가 아니라 고른 값 단위로 본다(「re」는 들어 있지 않다).
 * 보통 글 변수의 포함은 지금처럼 글자 포함이다
 */
export function evalRow(r: CondRow, vars: Record<string, unknown>, multi: readonly string[] = []): boolean {
  const v = vars[r.target];
  if ((r.op === 'contains' || r.op === 'not_contains') && multi.includes(r.target)) {
    const has = (Array.isArray(v) ? v.map(String) : String(v ?? '').split(',')).map((x) => x.trim()).includes(String(r.value).trim());
    return r.op === 'contains' ? has : !has;
  }
  const s = Array.isArray(v) ? (v.length ? String(v.length) : '') : v == null ? '' : String(v);
  switch (r.op) {
    case 'eq': return s === String(r.value);
    case 'ne': return s !== String(r.value);
    case 'gte': return s !== '' && Number(s) >= Number(r.value);
    case 'lte': return s !== '' && Number(s) <= Number(r.value);
    case 'gt': return s !== '' && Number(s) > Number(r.value);
    case 'lt': return s !== '' && Number(s) < Number(r.value);
    case 'contains': return s.includes(r.value);
    case 'not_contains': return !s.includes(r.value);
    case 'empty': return s === '';
    case 'not_empty': return s !== '';
  }
  return false;
}

/** 입력 폼 항목의 보이는 조건 — 앞 항목의 값이나 대화 변수. op 'in' 은 values 중 하나일 때(여러 값) */
export interface Visible { target: string; op: string; value: string; values?: string[] }

/**
 * 항목이 보이는가. values 는 폼에 지금 적힌 값, vars 는 대화 변수(같은 이름이면 폼 값이 앞선다).
 * 고객 채팅창은 대화 변수를 모르므로 vars 없이 부르고, 폼 밖 변수를 보는 조건은 서버가 판정해 보낸 값(fixed)을 쓴다.
 * multi 는 여러 개 고르기 항목의 저장 이름(화면은 이 폼의 checkbox 항목, 서버는 봇 전체의 checkbox 항목)
 */
export function visibleOf(field: { key?: string; visible?: Visible | null }, values: Record<string, string>, vars: Record<string, unknown> = {}, fixed: Record<string, boolean> = {}, multi: readonly string[] = []): boolean {
  if (!field.visible || !field.visible.target) return true;
  if (field.key && field.key in fixed) return fixed[field.key];
  const all: Record<string, unknown> = { ...vars, ...values };
  if (field.visible.op === 'in') return (field.visible.values ?? []).includes(String(all[field.visible.target] ?? ''));
  return evalRow({ target: field.visible.target, op: field.visible.op, value: field.visible.value }, all, multi);
}
