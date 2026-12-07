// 등록 API 도구의 요청 헤더 값 — 설계 서비스(api app/Support/ToolSecret.php)가 잠가 릴리스에 싣고, 실행 서비스는 도구를 부를 때만 푼다.
// 키는 두 서비스가 함께 가진 INTERNAL_SECRET 에서 뽑는다(SHA-256 「tool-header-key:」 + 값). 모양: 「v1.」 + base64url(IV 12 + 태그 16 + 암호문), AES-256-GCM.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const PREFIX = 'v1.';
let key: Buffer | null = null;

/** 앱을 만들 때 한 번 — INTERNAL_SECRET */
export function setToolSecretKey(internalSecret: string): void {
  key = createHash('sha256').update(`tool-header-key:${internalSecret}`).digest();
}

/** 잠근다 — 설계 서비스가 하는 일을 시험에서 흉내 낼 때 쓴다 */
export function sealToolSecret(plain: string): string {
  if (!key) throw new Error('도구 헤더 키가 없습니다.');
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
}

/** 푼다 — 모양이 틀리거나 키가 다르면 예외(도구 호출이 「시스템 오류」가 된다). 메시지에 값은 싣지 않는다 */
export function openToolSecret(sealed: string): string {
  const raw = key && sealed.startsWith(PREFIX) ? Buffer.from(sealed.slice(PREFIX.length), 'base64url') : null;
  if (!raw || raw.length < 28) throw new Error('도구 헤더 값을 풀지 못했습니다(설계 서비스와 INTERNAL_SECRET 이 다르거나 값이 깨짐).');
  try {
    const d = createDecipheriv('aes-256-gcm', key!, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch {
    throw new Error('도구 헤더 값을 풀지 못했습니다(설계 서비스와 INTERNAL_SECRET 이 다르거나 값이 깨짐).');
  }
}
