// 지식 문서 넣기 — 설계 서비스가 PDF 파일이나 URL 을 문서 초안으로 바꿀 때 부른다(내부 API).
// URL: 웹 콘텐츠와 같은 안전한 가져오기(주소가 PDF 파일이면 10MB · 20초까지 받아 PDF 처럼 읽는다)(fetch/page.ts — 사설 · 내부 주소는 FETCH_PRIVATE_HOSTS 에 둔 곳만, 3초 · 8초 · 2MB)로 받고,
//      본문(main · article · body)만 골라 마크다운으로 바꾼다. 제목은 og:title → <title>.
// PDF: 쪽마다 글을 뽑아 「## N쪽」 머리 아래 둔다 — 지식 조각이 머리말을 근거로 달아 「문서 › 3쪽」으로 보인다. 그림만 있는 쪽은 빈 쪽으로 둔다.
import { extractText, getDocumentProxy, getMeta } from 'unpdf';
import { FetchError } from '../fetch/safe-fetch.ts';
import { fetchDocument } from '../fetch/page.ts';
import { runRenderPage } from '../render/web-run.ts';
import type { Rich } from '../render/rich.ts';

export const IMPORT_LIMITS = { pdfBytes: 10 * 1024 * 1024, pdfPages: 200, bodyChars: 100_000, title: 80 } as const;

export class ImportError extends Error {}

export interface Imported { title: string; body: string; pages?: number; url?: string; truncated: boolean }

/** 글 나무 → 마크다운 — 머리말(h1~h4)은 #, 목록은 -, 문단 · 줄바꿈은 빈 줄. 링크는 글만 남긴다 */
export function richToMarkdown(nodes: Rich[]): string {
  const out: string[] = [];
  const inline = (ns: Rich[]): string => ns.map((n) => (typeof n === 'string' ? n : n.t === 'br' ? '\n' : n.t === 'img' ? '' : inline(n.c ?? []))).join('').replace(/[ \t]+/g, ' ');
  const walk = (ns: Rich[], depth = 0) => {
    for (const n of ns) {
      if (typeof n === 'string') { if (n.trim()) out.push(n.trim()); continue; }
      const head = /^h([1-6])$/.exec(n.t);
      if (head) { const t = inline(n.c ?? []).trim(); if (t) out.push(`${'#'.repeat(Math.min(Number(head[1]) + 1, 4))} ${t}`); continue; }
      if (n.t === 'ul' || n.t === 'ol') {
        (n.c ?? []).forEach((li, i) => { if (typeof li !== 'string') { const t = inline(li.c ?? []).trim(); if (t) out.push(`${'  '.repeat(depth)}${n.t === 'ol' ? `${i + 1}.` : '-'} ${t}`); } });
        continue;
      }
      if (['p', 'blockquote', 'pre', 'td', 'th', 'dt', 'dd', 'figcaption'].includes(n.t)) { const t = inline(n.c ?? []).trim(); if (t) out.push(t); continue; }
      if (n.t === 'br' || n.t === 'img' || n.t === 'hr') continue;
      walk(n.c ?? [], depth + 1);
    }
  };
  walk(nodes);
  return out.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

const cut = (body: string): { body: string; truncated: boolean } => (body.length > IMPORT_LIMITS.bodyChars ? { body: body.slice(0, IMPORT_LIMITS.bodyChars), truncated: true } : { body, truncated: false });
const titleOf = (t: string, fallback: string) => (t.replace(/\s+/g, ' ').trim() || fallback).slice(0, IMPORT_LIMITS.title);

const decodeURIComponentSafe = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/** URL 의 본문을 문서로 — 웹 페이지면 본문, PDF 파일이면 쪽마다 글 */
export async function importUrl(url: string): Promise<Imported> {
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new ImportError('주소의 모양이 맞지 않습니다. https:// 로 시작하는 주소를 넣어 주세요.'); }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new ImportError('http · https 주소만 가져올 수 있습니다.');
  let page;
  try { page = await fetchDocument(parsed.toString(), IMPORT_LIMITS.pdfBytes); } catch (e) {
    throw new ImportError(e instanceof FetchError ? `페이지를 가져오지 못했습니다: ${e.message}` : '페이지를 가져오지 못했습니다.');
  }
  // 주소가 PDF 파일이면 PDF 넣기와 같게 쪽마다 글로 — 파일 이름은 주소의 마지막 조각
  if (page.kind === 'pdf') {
    const last = decodeURIComponentSafe(new URL(page.url).pathname.split('/').filter(Boolean).pop() ?? '') || parsed.hostname;
    const got = await importPdf(new Uint8Array(page.bytes), last);
    return { ...got, url: page.url };
  }
  if (page.kind !== 'html') throw new ImportError('이 주소는 웹 페이지가 아니라 그림이라 글을 뽑을 수 없습니다.');
  const shown = await runRenderPage({ html: page.html, selector: '', base: page.url, images: false, title: '' });
  const markdown = shown.found ? richToMarkdown(shown.body) : '';
  if (!markdown) throw new ImportError('페이지에서 본문 글을 찾지 못했습니다. 글을 나중에 불러오는 페이지면 본문을 복사해 붙여 넣어 주세요.');
  return { title: titleOf(shown.title, parsed.hostname), url: page.url, ...cut(markdown) };
}

/** PDF 를 쪽마다 글로 */
export async function importPdf(bytes: Uint8Array, fileName: string): Promise<Imported> {
  if (bytes.length > IMPORT_LIMITS.pdfBytes) throw new ImportError(`PDF 는 ${IMPORT_LIMITS.pdfBytes / 1024 / 1024}MB 까지 올릴 수 있습니다.`);
  if (Buffer.from(bytes.subarray(0, 5)).toString('latin1') !== '%PDF-') throw new ImportError('PDF 파일이 아닙니다.');
  let pdf;
  try { pdf = await getDocumentProxy(bytes); } catch (e) {
    throw new ImportError(/password/i.test(String(e)) ? '암호가 걸린 PDF 는 읽을 수 없습니다. 암호를 풀고 올려 주세요.' : 'PDF 를 읽지 못했습니다. 손상된 파일일 수 있습니다.');
  }
  if (pdf.numPages > IMPORT_LIMITS.pdfPages) throw new ImportError(`PDF 는 ${IMPORT_LIMITS.pdfPages}쪽까지 올릴 수 있습니다(이 파일은 ${pdf.numPages}쪽). 나눠서 올려 주세요.`);
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = (text as string[]).map((t) => t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim());
  if (!pages.some(Boolean)) throw new ImportError('PDF 에서 글을 찾지 못했습니다. 스캔한 그림 PDF 는 글자를 읽을 수 없습니다.');
  const meta = await getMeta(pdf).catch(() => ({ info: {} as Record<string, unknown> }));
  const metaTitle = typeof (meta.info as Record<string, unknown>)?.Title === 'string' ? String((meta.info as Record<string, unknown>).Title) : '';
  const body = pages.map((t, i) => `## ${i + 1}쪽\n\n${t || '(글 없음)'}`).join('\n\n');
  return { title: titleOf(metaTitle, fileName.replace(/\.pdf$/i, '')), pages: pages.length, ...cut(body) };
}
