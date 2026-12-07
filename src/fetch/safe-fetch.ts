// 바깥 주소 가져오기 — 등록 API 도구 호출, 이미지 대신 받기, 웹 콘텐츠가 함께 쓴다(보호 장치를 한 곳에만 둔다).
//
// 지키는 것
//   - http(s) 만. 주소에 사용자 정보(user:pass@)가 있으면 받지 않는다.
//   - 이름을 푼 주소가 모두 공인 주소여야 한다(사설 · 루프백 · 링크로컬 · CGNAT · 예약 · 멀티캐스트 · IPv6 ULA, IPv4 를 품은 IPv6 까지).
//     연결은 검사한 그 주소로만 한다(http.request 의 lookup 을 바꿔 끼운다) — 검사한 뒤 이름을 다시 풀어 다른 곳으로 가는 수법을 막는다.
//     사설 주소로 가도 되는 호스트는 운영자가 FETCH_PRIVATE_HOSTS 로만 연다(개발용 목업 등).
//   - 리다이렉트는 정한 횟수까지, 갈 때마다 처음부터 다시 검사한다(허용 호스트 · 사설 주소).
//   - 연결 시간 · 전체 시간 제한, 받는 크기는 읽으면서 세다가 넘으면 끊는다(압축을 푼 뒤의 크기로 센다).
//   - 받을 내용 종류를 확인한다. 쿠키 · 인증 머리말은 보내지 않는다.
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type ClientRequest, type IncomingMessage, type RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { pipeline, Readable, Transform } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

export type FetchFailure = 'bad_url' | 'host_not_allowed' | 'private_address' | 'dns' | 'timeout' | 'too_large' | 'bad_type' | 'too_many_redirects' | 'network';

/** 가져오지 못한 까닭. message 는 실행 기록 · 관리자 화면에 남길 문장이다(고객에게는 보이지 않는다) */
export class FetchError extends Error {
  readonly reason: FetchFailure;
  constructor(reason: FetchFailure, message: string) { super(message); this.reason = reason; }
}

export interface FetchPolicy {
  /** 'any' 는 공인 주소면 어디든, 목록이면 그 호스트(포트 빼고, 소문자)만. 사설 주소 검사는 둘 다 한다 */
  hosts: 'any' | string[];
  connectTimeoutMs: number;
  /** 리다이렉트까지 모두 합친 시간 */
  timeoutMs: number;
  /** 받는 본문의 최대 바이트(압축을 푼 뒤) */
  maxBytes: number;
  /** 받을 내용 종류인지(소문자 · 매개변수를 뗀 값). 2xx 응답에만 본다. 없으면 아무거나 */
  types?: (type: string) => boolean;
  method?: 'GET' | 'POST';
  body?: string;
  headers?: Record<string, string>;
  maxRedirects?: number;
  /** 사설 주소로 가도 되는 곳을 이 정책만 따로 정한다(없으면 FETCH_PRIVATE_HOSTS). AI 봇 만들기의 웹 받기는 빈 목록 — 내부 서비스에 닿지 않게 */
  privateHosts?: string[];
  /** false 면 리다이렉트를 따라가지 않고 그 응답(status · location)을 돌려준다 — 한 걸음마다 판단하는 쪽(AI 봇 만들기의 웹 받기)이 쓴다 */
  followRedirects?: boolean;
}

export interface FetchedStream {
  status: number;
  /** 리다이렉트를 따라간 마지막 주소 */
  url: string;
  /** 내용 종류(소문자, 매개변수를 뗀 값)와 charset */
  type: string;
  charset: string;
  /** 크기를 세며 흘려보내는 본문. 상한을 넘으면 FetchError('too_large') 로 끊긴다 */
  body: Readable;
  /** followRedirects: false 일 때 리다이렉트 응답의 다음 주소(절대 주소) */
  location?: string;
}

export interface Fetched extends Omit<FetchedStream, 'body'> { bytes: Buffer }

/* ── 설정 — 서버가 뜰 때 한 번 정한다 ── */
let privateHosts: string[] = [];
/**
 * 사설 주소로 가도 되는 곳(FETCH_PRIVATE_HOSTS). 「호스트」 면 그 호스트의 모든 포트, 「호스트:포트」 면 그 포트만 연다
 * (예: host.docker.internal:8411 — 같은 컴퓨터의 다른 포트에 떠 있는 서비스 · DB 에는 닿지 않게). IP 를 그대로 적어도 된다(127.0.0.1 — 테스트)
 */
export const setPrivateHosts = (hosts: string[]) => { privateHosts = hosts.map((h) => h.trim().toLowerCase()).filter(Boolean); };
const defaultPort = (u: URL) => u.port || (u.protocol === 'https:' ? '443' : '80');
/** 이 주소가 사설 주소로 가도 되는 곳인가 — 호스트만 적은 항목은 모든 포트, 호스트:포트 항목은 그 포트만 */
const privateAllowed = (u: URL, policy: FetchPolicy): boolean => {
  const host = hostOf(u), port = defaultPort(u);
  const shown = host.includes(':') ? `[${host}]` : host;
  return (policy.privateHosts?.map((h) => h.trim().toLowerCase()) ?? privateHosts).some((entry) => entry === host || entry === shown || entry === `${shown}:${port}`);
};

/* ── 공인 주소인지 ── */
const blocked4 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked4.addSubnet(net, prefix, 'ipv4');

/** IPv6 를 여덟 칸(16비트씩)으로 편다. 끝이 IPv4 꼴(::ffff:1.2.3.4)이어도 읽는다 */
function hextets(ip: string): number[] | null {
  let text = ip.toLowerCase().split('%')[0];
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (v4) {
    const p = v4[1].split('.').map(Number);
    text = text.slice(0, -v4[1].length) + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16);
  }
  const [head, tail] = text.includes('::') ? text.split('::') : [text, undefined];
  const a = head ? head.split(':') : [];
  const b = tail === undefined ? [] : tail ? tail.split(':') : [];
  const fill = tail === undefined ? 0 : 8 - a.length - b.length;
  const parts = [...a, ...Array<string>(Math.max(0, fill)).fill('0'), ...b].map((x) => Number.parseInt(x, 16));
  return parts.length === 8 && parts.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffff) ? parts : null;
}

const v4of = (h: number[], at: number) => `${h[at] >> 8}.${h[at] & 0xff}.${h[at + 1] >> 8}.${h[at + 1] & 0xff}`;

/** 공인 주소인가 — 아니면 그 까닭(사설 · 루프백 …)을 짧게 */
export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return !blocked4.check(ip, 'ipv4');
  if (kind !== 6) return false;
  const h = hextets(ip);
  if (!h) return false;
  // IPv4 를 품은 IPv6 — 품은 IPv4 로 다시 본다: ::ffff:a.b.c.d(사상), ::a.b.c.d(호환), 64:ff9b::/96(NAT64)
  if (h.slice(0, 5).every((x) => x === 0) && (h[5] === 0xffff || h[5] === 0)) return h[5] === 0 && h[6] === 0 && h[7] <= 1 ? false : isPublicAddress(v4of(h, 6));
  if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every((x) => x === 0)) return isPublicAddress(v4of(h, 6));
  // 전역 유니캐스트(2000::/3)만 받는다 — 그 안에서도 6to4 · Teredo · 문서용 · ORCHID 는 막는다
  if ((h[0] & 0xe000) !== 0x2000) return false;
  if (h[0] === 0x2002) return false; // 6to4 — 안에 IPv4 를 품는다
  if (h[0] === 0x2001 && (h[1] === 0 || h[1] === 0xdb8 || (h[1] & 0xfff0) === 0x10 || (h[1] & 0xfff0) === 0x20)) return false;
  return true;
}

const hostOf = (u: URL) => u.hostname.toLowerCase().replace(/^\[|\]$/g, '');

/** 주소를 받을 수 있는지 본다(스킴 · 사용자 정보 · 허용 호스트 · IP 를 그대로 적은 주소의 사설 여부). 이름은 연결할 때 푼다 */
function checkUrl(raw: string, policy: FetchPolicy): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new FetchError('bad_url', '주소를 읽을 수 없습니다.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new FetchError('bad_url', 'http · https 주소만 가져옵니다.');
  if (u.username || u.password) throw new FetchError('bad_url', '주소에 사용자 정보를 넣을 수 없습니다.');
  const host = hostOf(u);
  if (policy.hosts !== 'any' && !policy.hosts.map((h) => h.toLowerCase()).includes(host)) throw new FetchError('host_not_allowed', `허용하지 않은 호스트입니다(${host}).`);
  if (isIP(host) && !privateAllowed(u, policy) && !isPublicAddress(host)) throw new FetchError('private_address', `사설 · 내부 주소는 가져오지 않습니다(${host}:${defaultPort(u)}).`);
  return u;
}

/** 이름을 풀고, 나온 주소가 모두 공인 주소일 때만 그 주소로 잇는다 */
function guardedLookup(allowPrivate: boolean): NonNullable<RequestOptions['lookup']> {
  return ((hostname: string, options: { all?: boolean }, callback: (error: Error | null, address: string | LookupAddress[], family?: number) => void) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
      if (error || !addresses.length) return callback(new FetchError('dns', `이름을 풀 수 없습니다(${hostname}).`), '');
      if (!allowPrivate) {
        const bad = addresses.find((a) => !isPublicAddress(a.address));
        if (bad) return callback(new FetchError('private_address', `사설 · 내부 주소로 풀리는 이름은 가져오지 않습니다(${hostname}).`), '');
      }
      if (options.all) callback(null, addresses);
      else callback(null, addresses[0].address, addresses[0].family);
    });
  }) as unknown as NonNullable<RequestOptions['lookup']>;
}

/** 크기를 세며 흘려보낸다 */
function counter(maxBytes: number): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _enc, done) {
      seen += chunk.length;
      if (seen > maxBytes) done(new FetchError('too_large', `응답이 ${Math.round(maxBytes / 1024)}KB 를 넘습니다.`));
      else done(null, chunk);
    },
  });
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * 한 번 부른다(리다이렉트는 부르는 쪽이 따라간다). headers 는 이번 호출에 실을 머리말 — 리다이렉트로 호스트가 바뀌면 부르는 쪽이 accept 만 남긴다
 * (나중에 도구에 인증 머리말이 생겨도 다른 호스트로 넘어가지 않게)
 */
function once(u: URL, policy: FetchPolicy, method: 'GET' | 'POST', body: string | undefined, signal: AbortSignal, headers: Record<string, string>): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const options: RequestOptions = {
      method,
      agent: false,
      lookup: guardedLookup(privateAllowed(u, policy)),
      headers: {
        'user-agent': 'botstudio-fetch/1',
        'accept-encoding': 'identity',
        ...headers,
        ...(body !== undefined ? { 'content-length': String(Buffer.byteLength(body)) } : {}),
      },
      signal,
    };
    const req: ClientRequest = (u.protocol === 'https:' ? httpsRequest : httpRequest)(u, options);
    const connectTimer = setTimeout(() => req.destroy(new FetchError('timeout', `${policy.connectTimeoutMs / 1000}초 안에 연결하지 못했습니다.`)), policy.connectTimeoutMs);
    req.once('socket', (socket) => {
      if (!socket.connecting) clearTimeout(connectTimer);
      else socket.once('connect', () => clearTimeout(connectTimer));
    });
    req.once('response', (res) => { clearTimeout(connectTimer); resolve(res); });
    req.once('error', (error) => { clearTimeout(connectTimer); reject(error); });
    req.end(body);
  });
}

/** 다른 오류를 FetchError 로 맞춘다 */
function asFetchError(error: unknown, timedOut: boolean, policy: FetchPolicy): FetchError {
  if (error instanceof FetchError) return error;
  const cause = (error as { cause?: unknown })?.cause;
  if (cause instanceof FetchError) return cause;
  if (timedOut) return new FetchError('timeout', `${policy.timeoutMs / 1000}초 안에 받지 못했습니다.`);
  return new FetchError('network', `연결하지 못했습니다(${(error as { code?: string })?.code ?? (error instanceof Error ? error.message : 'network')}).`);
}

/**
 * 정책대로 가져와 본문을 흘려보낸다. 2xx 가 아닌 응답도 돌려준다(본문 크기 제한은 같다) — 404 를 「대상 없음」으로 보는 등 판단은 부르는 쪽이 한다.
 * 본문을 다 읽거나 버리기(resume) 전까지 전체 시간 제한이 걸려 있다.
 */
export async function openSafe(raw: string, policy: FetchPolicy): Promise<FetchedStream> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(new FetchError('timeout', `${policy.timeoutMs / 1000}초 안에 받지 못했습니다.`)); }, policy.timeoutMs);
  let method = policy.method ?? 'GET';
  let body = policy.body;
  let u = checkUrl(raw, policy);
  let headers = policy.headers ?? {};
  try {
    for (let hop = 0; ; hop++) {
      const res = await once(u, policy, method, body, controller.signal, headers);
      const status = res.statusCode ?? 0;
      const location = res.headers.location;
      // 받지 않을 응답은 본문을 읽어 버리지 않고 연결째 닫는다(큰 본문을 끝까지 받지 않게)
      if (REDIRECTS.has(status) && location && policy.followRedirects === false) {
        res.destroy();
        clearTimeout(timer);
        let next: string;
        try { next = new URL(location, u).toString(); } catch { throw new FetchError('bad_url', '리다이렉트 주소를 읽을 수 없습니다.'); }
        return { status, url: u.toString(), type: '', charset: '', body: Readable.from([]), location: next };
      }
      if (REDIRECTS.has(status) && location) {
        res.destroy();
        if (hop >= (policy.maxRedirects ?? 3)) throw new FetchError('too_many_redirects', `리다이렉트가 ${policy.maxRedirects ?? 3}번을 넘었습니다.`);
        let next: URL;
        try { next = new URL(location, u); } catch { throw new FetchError('bad_url', '리다이렉트 주소를 읽을 수 없습니다.'); }
        // 호스트가 바뀌면 받을 내용 종류(accept)만 넘긴다 — 인증 같은 머리말을 다른 호스트에 보내지 않게
        if (next.host !== u.host) headers = Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() === 'accept'));
        u = checkUrl(next.toString(), policy);
        if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) {
          method = 'GET'; body = undefined;
          headers = Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() !== 'content-type'));
        }
        continue;
      }
      const [type = '', ...params] = String(res.headers['content-type'] ?? '').toLowerCase().split(';').map((x) => x.trim());
      const charset = params.find((p) => p.startsWith('charset='))?.slice(8).replace(/"/g, '') ?? '';
      if (status >= 200 && status < 300 && policy.types && !policy.types(type)) {
        res.destroy();
        throw new FetchError('bad_type', `받지 않는 내용 종류입니다(${type || '없음'}).`);
      }
      const length = Number(res.headers['content-length']);
      if (Number.isFinite(length) && length > policy.maxBytes) {
        res.destroy();
        throw new FetchError('too_large', `응답이 ${Math.round(policy.maxBytes / 1024)}KB 를 넘습니다.`);
      }
      const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase();
      const unzip = encoding === 'gzip' ? createGunzip() : encoding === 'deflate' ? createInflate() : encoding === 'br' ? createBrotliDecompress() : null;
      const out = counter(policy.maxBytes);
      // pipeline 은 어느 쪽이 끝나든(다 받음 · 상한 초과 · 시간 초과 · 받는 쪽이 도중에 닫음) 나머지 흐름을 모두 닫는다 — 상대 서버와의 연결이 남지 않는다
      const streams: (Readable | Transform)[] = unzip ? [res, unzip, out] : [res, out];
      pipeline(streams, () => { clearTimeout(timer); });
      controller.signal.addEventListener('abort', () => { out.destroy(asFetchError(controller.signal.reason, true, policy)); }, { once: true });
      return { status, url: u.toString(), type, charset, body: out };
    }
  } catch (error) {
    clearTimeout(timer);
    throw asFetchError(error, timedOut, policy);
  }
}

/** 정책대로 가져와 본문을 다 읽는다 */
export async function fetchSafe(raw: string, policy: FetchPolicy): Promise<Fetched> {
  const { body, ...rest } = await openSafe(raw, policy);
  const chunks: Buffer[] = [];
  try {
    for await (const chunk of body) chunks.push(chunk as Buffer);
  } catch (error) {
    throw error instanceof FetchError ? error : new FetchError('network', '응답을 끝까지 받지 못했습니다.');
  }
  return { ...rest, bytes: Buffer.concat(chunks) };
}
