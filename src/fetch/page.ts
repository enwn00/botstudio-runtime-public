// 웹 콘텐츠의 페이지 가져오기 — 안전한 가져오기(safe-fetch)의 웹 정책: 공인 주소면 어디든(운영자가 WEB_ALLOWED_HOSTS 로 좁힐 수 있음),
// 사설 주소는 FETCH_PRIVATE_HOSTS 의 곳만, 연결 3초 · 전체 8초 · 2MB, 내용 종류는 HTML(또는 이미지 — 링크 자체가 이미지면 이미지 카드).
// 캐시 없이 노드가 실행될 때 한 번 가져온다. 헤드리스 브라우저는 쓰지 않는다(본문을 나중에 불러오는 페이지는 「직접 입력」으로 붙여 넣는다).
import { FetchError, openSafe } from './safe-fetch.ts';

let webHosts: string[] = [];
/** 웹 콘텐츠가 가져올 수 있는 호스트(WEB_ALLOWED_HOSTS). 비어 있으면 공인 주소 어디든 */
export const setWebHosts = (hosts: string[]) => { webHosts = hosts.map((h) => h.trim().toLowerCase()).filter(Boolean); };

const HTML = ['text/html', 'application/xhtml+xml'];
const POLICY = { connectTimeoutMs: 3000, timeoutMs: 8000, maxBytes: 2 * 1024 * 1024, headers: { accept: 'text/html,application/xhtml+xml;q=0.9,image/*;q=0.5' } };

export type Page = { kind: 'html'; html: string; url: string } | { kind: 'image'; url: string };
export type DocPage = Page | { kind: 'pdf'; bytes: Buffer; url: string };
const PDF = 'application/pdf';

/** 바이트를 글자로 — 응답의 charset, 없으면 문서 앞의 <meta charset>, 그것도 없으면 UTF-8 */
export function decodeHtml(bytes: Buffer, charset: string): string {
  const head = bytes.subarray(0, 2048).toString('latin1');
  const declared = charset || /<meta[^>]+charset\s*=\s*["']?([A-Za-z0-9_-]+)/i.exec(head)?.[1] || 'utf-8';
  try { return new TextDecoder(declared.toLowerCase()).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}

/** 페이지를 가져온다. 실패는 FetchError(까닭 문장) */
export const fetchPage = (url: string): Promise<Page> => fetchAny(url, 0) as Promise<Page>;

/** 지식 문서 넣기 — 페이지와 함께 PDF 파일도 받는다(pdfMaxBytes 까지). HTML 은 여전히 2MB 까지다 */
export const fetchDocument = (url: string, pdfMaxBytes: number): Promise<DocPage> => fetchAny(url, pdfMaxBytes);

async function fetchAny(url: string, pdfMaxBytes: number): Promise<DocPage> {
  const hosts = webHosts.length ? webHosts : 'any' as const;
  const pdf = pdfMaxBytes > 0;
  const policy = pdf
    ? { ...POLICY, timeoutMs: 20_000, maxBytes: Math.max(POLICY.maxBytes, pdfMaxBytes), headers: { accept: `${POLICY.headers.accept},${PDF};q=0.8` } }
    : POLICY;
  // 먼저 열어 내용 종류를 본다 — 이미지면 본문을 받지 않고 닫는다(이미지는 화면이 대신 받기로 받는다)
  const opened = await openSafe(url, { ...policy, hosts, types: (t) => HTML.includes(t) || t.startsWith('image/') || (pdf && t === PDF) });
  if (opened.status < 200 || opened.status >= 300) { opened.body.destroy(); throw new FetchError('network', `페이지가 ${opened.status} 로 답했습니다.`); }
  if (opened.type.startsWith('image/')) { opened.body.destroy(); return { kind: 'image', url: opened.url }; }
  const chunks: Buffer[] = [];
  try {
    for await (const chunk of opened.body) chunks.push(chunk as Buffer);
  } catch (error) {
    throw error instanceof FetchError ? error : new FetchError('network', '페이지를 끝까지 받지 못했습니다.');
  }
  const bytes = Buffer.concat(chunks);
  if (opened.type === PDF) return { kind: 'pdf', bytes, url: opened.url };
  if (bytes.length > POLICY.maxBytes) throw new FetchError('too_large', `응답이 ${Math.round(POLICY.maxBytes / 1024)}KB 를 넘습니다.`);
  return { kind: 'html', html: decodeHtml(bytes, opened.charset), url: opened.url };
}

