// 받침에 따라 조사를 고른다. 숫자는 끝자리를 읽는 소리로 본다(1·7·8 → ㄹ, 3 → ㅁ, 6 → ㄱ, 0 → ㅇ).
const DIGIT_FINAL: Record<string, string> = { '0': 'ㅇ', '1': 'ㄹ', '2': '', '3': 'ㅁ', '4': '', '5': '', '6': 'ㄱ', '7': 'ㄹ', '8': 'ㄹ', '9': '' };

export function finalOf(word: string | number): string {
  const ch = String(word).replace(/[」』)\]\s]+$/, '').slice(-1);
  if (/[0-9]/.test(ch)) return DIGIT_FINAL[ch];
  const code = ch.charCodeAt(0);
  if (code < 0xac00 || code > 0xd7a3) return '';
  const f = (code - 0xac00) % 28;
  return f === 0 ? '' : f === 8 ? 'ㄹ' : 'x';
}

export const iga = (w: string | number) => (finalOf(w) ? '이' : '가');
export const eunneun = (w: string | number) => (finalOf(w) ? '은' : '는');
export const eulreul = (w: string | number) => (finalOf(w) ? '을' : '를');
export const wagwa = (w: string | number) => (finalOf(w) ? '과' : '와');
export const euro = (w: string | number) => {
  const f = finalOf(w);
  return !f || f === 'ㄹ' ? '로' : '으로';
};

/** 문구의 {변수} · {변수|조사} — 조사는 값의 받침에 맞춰 고른다(「{상태|으로}」 · 「{상태|로}」 어느 쪽을 적어도 같다) */
export const VAR_REF = /\{([a-z_][a-z0-9_]*)(?:\|(으로|로|을|를|이|가|은|는|과|와))?\}/g;
const JOSA_PICK: Record<string, (w: string | number) => string> = { 으로: euro, 로: euro, 을: eulreul, 를: eulreul, 이: iga, 가: iga, 은: eunneun, 는: eunneun, 과: wagwa, 와: wagwa };
/** 값 뒤에 붙일 조사(조사가 없거나 값이 비면 빈 글자) */
export const josaAfter = (word: string, josa: string | undefined): string => (josa && word ? (JOSA_PICK[josa]?.(word) ?? josa) : '');
