// 이미지 대신 받기 — 목록 · 웹 콘텐츠의 바깥 이미지를 실행 서비스가 받아 같은 출처(/v1/media)로 내준다.
// 그래서 두 화면의 CSP 는 img-src 'self' 그대로다: 가져온 남의 페이지 이미지가 고객 브라우저를 추적하지 못하고, 고객 IP 가 아무 사이트에나 가지 않는다.
// 실행 서비스가 내보낸 주소만 받는다 — 주소마다 서명(HMAC)을 붙이고, 서명이 맞지 않으면 가져오지 않는다(아무 주소나 대신 받아 주는 길이 되지 않게).
// 서명에는 만료가 없다: 대화 기록을 나중에 열어도 그때 이미지가 보여야 한다. 내부 비밀(INTERNAL_SECRET)을 바꾸면 그 전에 내보낸 주소는 깨진다 —
// 화면은 대화를 볼 때마다 저장된 원래 주소로 다시 서명하므로, 대화 기록 · 미리보기는 새 열쇠로 다시 보인다(이미 열려 있던 화면만 깨진다).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { openSafe, type FetchedStream } from './safe-fetch.ts';

let mediaKey = '';
/** 서명 열쇠. 내부 비밀에서 갈라 쓴다(새 환경 값을 만들지 않는다) */
export const setMediaKey = (key: string) => { mediaKey = key; };

/** 대신 받는 주소의 최대 길이 */
export const MAX_MEDIA_URL = 1000;
/** 받을 이미지 종류 — SVG 는 받지 않는다(스크립트를 품을 수 있다) */
export const MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'];
const MEDIA_POLICY = { hosts: 'any' as const, connectTimeoutMs: 3000, timeoutMs: 5000, maxBytes: 3 * 1024 * 1024, types: (type: string) => MEDIA_TYPES.includes(type), headers: { accept: MEDIA_TYPES.join(', ') } };

const sign = (url: string) => createHmac('sha256', mediaKey).update('media:' + url).digest('hex').slice(0, 32);
const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64url');

/** 대신 받을 수 있는 주소인가 — http(s) 절대 주소, 길이 상한, 공백 · 따옴표 · 꺾쇠 없음 */
export const mediaAllowed = (url: string): boolean => url.length <= MAX_MEDIA_URL && /^https?:\/\/[^\s"'<>\\]+$/i.test(url);

/**
 * 화면이 부를 대신 받기 경로. 두 화면(챗봇 · 관리자)은 /runtime/v1/* 를 실행 서비스의 /v1/* 로 넘긴다(next.config.ts 의 rewrites) —
 * 관리자 화면은 이 경로 하나만 실행 서비스로 넘긴다(관리자 화면이 실행 서비스에 직접 닿는 유일한 길)
 */
export const MEDIA_BASE = '/runtime/v1/media';

/** 원래 주소를 대신 받기 주소로 바꾼다(예: /runtime/v1/media?u=…&s=…). 받을 수 없는 주소면 빈 값 */
export function mediaPath(url: string): string {
  if (!mediaKey || !mediaAllowed(url)) return '';
  return `${MEDIA_BASE}?u=${b64(url)}&s=${sign(url)}`;
}

/** 대신 받기 주소의 u · s 를 읽어 원래 주소를 돌려준다. 서명이 맞지 않으면 null */
export function mediaTarget(u: unknown, s: unknown): string | null {
  if (!mediaKey || typeof u !== 'string' || typeof s !== 'string' || !/^[0-9a-f]{32}$/.test(s) || u.length > MAX_MEDIA_URL * 2) return null;
  let url: string;
  try { url = Buffer.from(u, 'base64url').toString('utf8'); } catch { return null; }
  if (!mediaAllowed(url)) return null;
  const want = Buffer.from(sign(url)), given = Buffer.from(s);
  return want.length === given.length && timingSafeEqual(want, given) ? url : null;
}

/** 이미지를 가져와 흘려보낸다(공인 주소 어디든 · 사설은 FETCH_PRIVATE_HOSTS 만 · 5초 · 3MB · 이미지 종류만) */
export const openMedia = (url: string): Promise<FetchedStream> => openSafe(url, MEDIA_POLICY);
