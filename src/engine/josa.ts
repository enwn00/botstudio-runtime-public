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
