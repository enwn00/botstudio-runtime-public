// 봇 로고 — 설계 서비스가 릴리스의 skin.logo 에 그림(base64)까지 실어 보낸다.
// 채팅 화면에는 그림 주소(/runtime/v1/bots/:id/logo?v=해시)와 가로세로만 알리고, 그림은 그 주소로 따로 내준다(설정 응답을 가볍게).
// png · jpg · webp 만 받는다(SVG 는 스크립트를 품을 수 있어 받지 않는다). 그림 머리도 다시 본다.
import type { Snapshot } from './snapshot.ts';

export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
/** 설계 서비스의 상한(256KB)과 같다 */
export const LOGO_MAX_BYTES = 256 * 1024;

export interface Logo { type: (typeof LOGO_TYPES)[number]; hash: string; width: number; height: number; bytes: Buffer }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 그림 머리가 그 종류인가 */
function headMatches(type: string, b: Buffer): boolean {
  if (type === 'image/png') return b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (type === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8;
  return b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
}

/** skin.logo 를 읽는다 — 없으면 null, 모양이 틀리면 고칠 말 */
export function readLogo(skin: Record<string, unknown>): Logo | null | string {
  const l = skin.logo;
  if (l === undefined || l === null) return null;
  if (!isObject(l)) return 'skin.logo 의 모양이 맞지 않습니다.';
  if (!LOGO_TYPES.includes(l.type as Logo['type'])) return 'skin.logo 는 png · jpg · webp 만 받습니다.';
  if (typeof l.hash !== 'string' || !/^[0-9a-f]{8,64}$/.test(l.hash)) return 'skin.logo.hash 의 모양이 맞지 않습니다.';
  if (!Number.isInteger(l.width) || !Number.isInteger(l.height) || (l.width as number) < 1 || (l.height as number) < 1) return 'skin.logo 의 가로 · 세로가 맞지 않습니다.';
  if (typeof l.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(l.data)) return 'skin.logo.data 는 base64 여야 합니다.';
  const bytes = Buffer.from(l.data, 'base64');
  if (bytes.length === 0 || bytes.length > LOGO_MAX_BYTES) return `skin.logo 그림은 ${LOGO_MAX_BYTES / 1024}KB 까지입니다.`;
  if (!headMatches(l.type as string, bytes)) return 'skin.logo 그림이 알린 종류와 다릅니다.';
  return { type: l.type as Logo['type'], hash: l.hash, width: l.width as number, height: l.height as number, bytes };
}

/** 릴리스 검사용 — 문제가 있으면 문장 하나 */
export function logoErrors(skin: unknown): string[] {
  if (!isObject(skin)) return [];
  const got = readLogo(skin);
  return typeof got === 'string' ? [got] : [];
}

export function logoOf(s: Snapshot): Logo | null {
  const got = readLogo(s.skin);
  return typeof got === 'string' ? null : got;
}

/** 채팅 화면에 보내는 스킨 — 그림 바이트는 빼고 */
export function publicSkin(skin: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(skin).filter(([key]) => key !== 'logo'));
}

/** 채팅 화면에 알리는 로고 — 없으면 null(봇 얼굴 + 봇 이름) */
export function logoInfo(s: Snapshot): { url: string; width: number; height: number } | null {
  const l = logoOf(s);
  return l ? { url: `/runtime/v1/bots/${encodeURIComponent(s.botId)}/logo?v=${l.hash}`, width: l.width, height: l.height } : null;
}
