// 개인정보 가리기 — 입력 폼의 항목별 마스킹, 휴대폰 인증 · 사업자등록번호, 발화에서 뽑은 값이 같은 규칙을 쓴다.
// 대화 상태(DB) · 응답 · 대화 기록에는 가린 값만 남기는 것이 기본이다(항목이 「원본도 보관」을 켠 때만 원본이 변수에 남는다).
// 관리자 페이지(src/lib/mask.ts)에 같은 사본이 있다 — 편집기가 「저장되는 변수」의 보기 값을 보여 줄 때 쓴다.

export const MASK_TYPES = ['name', 'phone', 'birth', 'email', 'address', 'card', 'account', 'bizno'] as const;
export type MaskType = (typeof MASK_TYPES)[number];
export const MASK_LABELS: Record<MaskType, string> = { name: '이름', phone: '전화번호', birth: '생년월일', email: '이메일', address: '주소', card: '카드번호', account: '계좌번호', bizno: '사업자등록번호' };

export const digitsOf = (v: unknown): string => String(v ?? '').replace(/[-\s]/g, '');
/** 제 모양이 아닌 값은 끝 네 글자만 남기고 가린다(원문을 그대로 돌려주지 않는다) */
export const maskTail = (v: string): string => String(v).replace(/[^\s-](?=(?:[\s-]*[^\s-]){4})/g, '*');
/** 휴대폰 번호는 가운데를, 사업자등록번호는 뒤 다섯 자리를 가린다 */
export const maskPhone = (p: string): string => { const d = digitsOf(p); return d.length === 11 ? `${d.slice(0, 3)}-****-${d.slice(7)}` : maskTail(p); };
export const maskBiz = (b: string): string => { const d = digitsOf(b); return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 5)}-*****` : maskTail(b); };

/** 유형별 가리기. 빈 값은 빈 값 */
export function maskAs(type: MaskType | string, raw: string): string {
  const v = String(raw ?? '').trim();
  if (!v) return '';
  switch (type) {
    case 'name': {
      const chars = [...v];
      if (/^[가-힣]+$/.test(v)) return chars.length <= 2 ? `${chars[0]}*` : `${chars[0]}${'*'.repeat(chars.length - 2)}${chars[chars.length - 1]}`;
      return v.split(/\s+/).map((w) => w[0] + '*'.repeat(Math.max(1, w.length - 1))).join(' ');
    }
    case 'phone': return maskPhone(v);
    case 'bizno': return maskBiz(v);
    case 'birth': { const m = /^(\d{4})[-./]?\d{1,2}[-./]?\d{1,2}$/.exec(v); return m ? `${m[1]}-**-**` : maskTail(v); }
    case 'email': { const at = v.indexOf('@'); return at > 0 ? `${v.slice(0, Math.min(2, at))}${'*'.repeat(Math.max(1, at - 2))}${v.slice(at)}` : maskTail(v); }
    // 주소는 앞의 두 낱말(시 · 구)만 남긴다
    case 'address': { const words = v.split(/\s+/); return words.length > 2 ? `${words.slice(0, 2).join(' ')} ${words.slice(2).map(() => '***').join(' ')}` : `${words[0]} ***`; }
    default: return maskTail(v);
  }
}
