// 흐름의 「고객용 이름」(엔진 E-1 · F-1) — 흐름을 바꿀지 묻는 확인 질문에 고객에게 보이는 이름. 비면 시나리오 이름을 쓴다.
// 서버(FlowController::customerName)와 같은 규칙: 앞뒤 빈칸을 지우고 40자까지, 비우면 null.
import { eulreul } from './josa.ts';

export const CUSTOMER_NAME_MAX = 40;

/** 저장할 값 — 앞뒤 빈칸을 지운 글, 비면 ''(서버가 null 로 저장한다) */
export const customerNameToSave = (v: string | null | undefined): string => (v ?? '').trim();

/** 칸 아래 안내 — 비면 대신 쓰는 시나리오 이름을 알린다 */
export function customerNameHelp(name: string, customerName: string | null | undefined): string {
  const v = customerNameToSave(customerName);
  if (!v) return `비우면 시나리오 이름 「${name}」${eulreul(name)} 씁니다.`;
  return '다른 시나리오로 바꿀지 물을 때 고객에게 이 이름으로 보입니다.';
}

/** 칸 검사 — 서버 문장과 같게 */
export const customerNameError = (v: string | null | undefined): string =>
  customerNameToSave(v).length > CUSTOMER_NAME_MAX ? `고객용 이름은 ${CUSTOMER_NAME_MAX}자까지 넣을 수 있습니다.` : '';

/** 판 비교 한 줄 — 견줄 판의 값을 알 때만(undefined 면 서버가 판의 값을 주지 않은 것). 같으면 null */
export function customerNameChange(before: string | null | undefined, after: string | null | undefined, name: string): { before: string; after: string } | null {
  if (before === undefined) return null;
  const b = customerNameToSave(before), a = customerNameToSave(after);
  if (a === b) return null;
  const show = (v: string) => v || `(비움 — 「${name}」)`;
  return { before: show(b), after: show(a) };
}

/** 고객용 이름만 바꿔도 「저장 안 됨」 */
export const customerNameDirty = (f: { customerName?: string | null; savedCustomerName?: string }) => customerNameToSave(f.customerName) !== (f.savedCustomerName ?? '');
