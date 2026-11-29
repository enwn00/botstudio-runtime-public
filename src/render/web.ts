// 웹 콘텐츠 정리 — 가져온 페이지(또는 붙여 넣은 HTML)에서 보여 줄 영역을 찾고, 영역 안의 글 · 이미지 · 유튜브를 정리 규칙 하나로 정리된 나무(Rich)로 만든다.
// 종류를 고르지 않는다 — 무엇이 들어 있든 같은 규칙. 원문 HTML 은 어디로도 내보내지 않는다(남길 태그 · 속성만으로 나무를 새로 만든다).
//
// 정리 규칙
//   통째로 지움   script style noscript iframe(유튜브 빼고) object embed svg canvas form input button select textarea nav header footer aside template link meta video audio
//   남기는 태그   p br h1~h4 ul ol li strong b em i u a img table thead tbody tr th td blockquote pre code hr — 그 밖(div span section …)은 태그만 벗기고 내용은 남긴다
//   남기는 속성   a[href](http(s) · 화면이 새 창 · noopener 로 연다) · img[src alt](http(s) — 실행 서비스가 대신 받는다). 그 밖은 모두 지운다
//   노드 CSS      노드에 CSS 를 적었으면(classes) 남기는 태그의 class(이름 꼴만 · 10개까지)도 남기고, class 가 있는 틀(div · section · article · main · figure · dl · dt · dd → div,
//                span · small → span)은 벗기지 않는다 — 노드의 CSS 로 꾸밀 수 있게. 잡음 · 지우는 태그 규칙은 같다
//   주소         상대 주소는 원문 주소 기준으로 절대 주소로. 쓸 수 없는 주소의 링크는 글자만 남기고, 글자 없는 링크(아이콘 버튼)는 통째로 지운다
//   잡음         div section ul aside 의 class · id 에 공유 · 광고 · 댓글 같은 낱말이 있으면 통째로 지운다(낱말 경계 기준)
//   유튜브       embed 틀은 영상 ID 만 뽑아 섬네일(누르면 재생)로
//   빈 것        내용 없는 요소 · 주석은 지우고, 연이은 공백은 하나로(pre 안은 그대로)
//   제목         본문 첫 제목이 카드 제목과 같으면 지운다
//   길이         글자 12,000자 · 나무 40KB 까지 — 넘으면 블록 경계에서 자르고 「일부만 표시」
import { parse, parseFragment } from 'parse5';
import { safeLink } from '../engine/list.ts';
import { richBytes, type Rich } from './rich.ts';

interface P5 { nodeName: string; tagName?: string; value?: string; attrs?: { name: string; value: string }[]; childNodes?: P5[]; parentNode?: P5 | null; content?: P5 }

const DROP = new Set(['script', 'style', 'noscript', 'iframe', 'object', 'embed', 'svg', 'canvas', 'form', 'input', 'button', 'select', 'textarea', 'nav', 'header', 'footer', 'aside', 'template', 'link', 'meta', 'video', 'audio', 'head', 'title', 'math', 'frame', 'frameset', 'dialog']);
const KEEP = new Set(['p', 'br', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'u', 'a', 'img', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'blockquote', 'pre', 'code', 'hr']);
const VOID = new Set(['br', 'img', 'hr']);
const INLINE = new Set(['strong', 'b', 'em', 'i', 'u', 'a', 'code', 'br', 'img']);
const BLOCK = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'table', 'blockquote', 'pre', 'hr', 'div', 'section', 'article', 'main', 'figure', 'tr', 'dl', 'dd', 'dt']);
const NOISE_HOLDERS = new Set(['div', 'section', 'ul', 'aside']);
/** 노드 CSS 가 있을 때 class 가 있으면 벗기지 않는 틀 → 남길 태그 */
const FRAME: Record<string, 'div' | 'span'> = { div: 'div', section: 'div', article: 'div', main: 'div', figure: 'div', figcaption: 'div', dl: 'div', dt: 'div', dd: 'div', span: 'span', small: 'span' };
/** class — 이름 꼴(영문 · 숫자 · _ · -)만, 10개까지(목록 틀 · 화면의 classOf 와 같은 규칙) */
const classOf = (v: string | undefined): string => (v ?? '').split(/\s+/).filter((x) => /^[A-Za-z_][A-Za-z0-9_-]{0,40}$/.test(x)).slice(0, 10).join(' ');
const NOISE = /(^|[^a-z0-9])(share|sns|social|bookmark|advert|ads?|banner|breadcrumb|pagination|paging|related|comments?|reply|replies|copyright)([^a-z0-9]|$)/i;

export const WEB_TEXT_LIMIT = 12_000;
/**
 * 겹침 깊이의 상한. parse5 는 깊게 겹친 문서에서 깊이의 제곱으로 느려지므로(2,000겹 33ms · 50,000겹 13초) 읽기 전에 재서 넘으면 읽지 않는다.
 * 보통 페이지는 수십 겹이다. 걷기는 이 깊이를 넘는 곳의 글을 평평하게 모은다
 */
export const MAX_NESTING = 1_500;
export const MAX_WALK_DEPTH = 400;
export const WEB_TREE_BYTES = 40 * 1024;

const attr = (n: P5, name: string) => n.attrs?.find((a) => a.name === name)?.value;
const tagOf = (n: P5) => (n.tagName ?? '').toLowerCase();

/* ── 선택자(태그 · #id · .class · [속성] · [속성="값"] / 자손 · > / 쉼표) ── */
interface Compound { tag?: string; id?: string; classes: string[]; attrs: { name: string; value?: string }[] }
type Step = { combinator: ' ' | '>'; compound: Compound };

function parseCompound(text: string): Compound | null {
  const c: Compound = { classes: [], attrs: [] };
  const re = /^([A-Za-z][A-Za-z0-9-]*)|#([A-Za-z0-9_-]+)|\.([A-Za-z0-9_-]+)|\[([A-Za-z0-9_-]+)(?:=["']?([^"'\]]*)["']?)?\]/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index !== at) return null;
    at = m.index + m[0].length;
    if (m[1]) c.tag = m[1].toLowerCase();
    else if (m[2]) c.id = m[2];
    else if (m[3]) c.classes.push(m[3]);
    else c.attrs.push({ name: m[4].toLowerCase(), value: m[5] });
  }
  return at === text.length && at > 0 ? c : null;
}

/** 선택자 하나를 단계로. 읽지 못하면 null */
export function parseSelector(selector: string): Step[][] | null {
  const groups = selector.split(',').map((g) => g.trim()).filter(Boolean);
  const out: Step[][] = [];
  for (const g of groups) {
    const tokens = g.replace(/\s*>\s*/g, ' > ').split(/\s+/);
    const steps: Step[] = [];
    let comb: ' ' | '>' = ' ';
    for (const t of tokens) {
      if (t === '>') { if (comb === '>' || !steps.length) return null; comb = '>'; continue; }
      const compound = parseCompound(t);
      if (!compound) return null;
      steps.push({ combinator: comb, compound });
      comb = ' ';
    }
    if (!steps.length || comb === '>') return null;
    out.push(steps);
  }
  return out.length ? out : null;
}

const matchCompound = (n: P5, c: Compound): boolean => {
  if (!n.tagName) return false;
  if (c.tag && tagOf(n) !== c.tag) return false;
  if (c.id && attr(n, 'id') !== c.id) return false;
  const cls = (attr(n, 'class') ?? '').split(/\s+/);
  if (c.classes.some((x) => !cls.includes(x))) return false;
  return c.attrs.every((a) => { const v = attr(n, a.name); return v !== undefined && (a.value === undefined || v === a.value); });
};

/** 끝 단계가 n 에 맞고, 앞 단계들이 조상(자손 · 자식 관계대로)에 맞는가 */
function matchSteps(n: P5, steps: Step[], i = steps.length - 1): boolean {
  if (!matchCompound(n, steps[i].compound)) return false;
  if (i === 0) return true;
  let p = n.parentNode;
  if (steps[i].combinator === '>') return !!p && matchSteps(p, steps, i - 1);
  // 조상은 정해 둔 깊이까지만 본다(겹침이 깊은 문서에서 단계마다 끝까지 오르지 않게)
  for (let up = 0; p && up < MAX_WALK_DEPTH; p = p.parentNode, up++) if (matchSteps(p, steps, i - 1)) return true;
  return false;
}

/** 문서 차례로 처음 맞는 요소 — 되부르지 않고 쌓아 두며 걷는다(깊게 겹친 문서에서 스택이 넘치지 않게) */
function findFirst(root: P5, test: (n: P5) => boolean): P5 | null {
  const stack: P5[] = [...(root.childNodes ?? [])].reverse();
  while (stack.length) {
    const c = stack.pop()!;
    if (test(c)) return c;
    const kids = (c.nodeName === 'template' && c.content ? c.content : c).childNodes ?? [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return null;
}

/* ── 유튜브 ── */
export function youtubeIdOf(url: string): string | null {
  let u: URL;
  try { u = new URL(url, 'https://www.youtube.com'); } catch { return null; }
  const host = u.hostname.replace(/^www\.|^m\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const embed = /^\/(embed|shorts|v)\/([^/?#]+)/.exec(u.pathname);
    id = embed ? embed[2] : u.pathname === '/watch' ? u.searchParams.get('v') : null;
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}
const ytNode = (id: string): Rich => ({ t: 'yt', a: { id, thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } });

/* ── 정리 ── */
export interface CleanOptions { base?: string; images: boolean; title?: string; /** 노드 CSS 가 있어 class 와 class 달린 틀을 남긴다 */ classes?: boolean }
export interface Cleaned { body: Rich[]; text: string; truncated: boolean }

const absolute = (raw: string | undefined, base?: string): string | null => {
  if (!raw) return null;
  try { const u = new URL(raw.trim(), base); return safeLink(u.toString()) ? u.toString() : null; } catch { return null; }
};

/** 나무의 글자(띄어 쓰기로 이음) */
export const richTextOf = (nodes: Rich[]): string => nodes.map((n) => (typeof n === 'string' ? n : n.t === 'br' ? '\n' : richTextOf(n.c ?? []))).join(' ').replace(/\s+/g, ' ').trim();

/** 깊이 상한을 넘은 곳 — 태그는 버리고 글만 이어 붙인다(되부르지 않음) */
function flatText(nodes: P5[]): string {
  const parts: string[] = [];
  const stack = [...nodes].reverse();
  while (stack.length) {
    const n = stack.pop()!;
    if (n.nodeName === '#text') { parts.push(n.value ?? ''); continue; }
    if (DROP.has(tagOf(n))) continue;
    const kids = n.childNodes ?? [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function cleanNodes(nodes: P5[], o: CleanOptions, inPre: boolean, depth = 0): Rich[] {
  const out: Rich[] = [];
  if (depth > MAX_WALK_DEPTH) { const t = flatText(nodes); return t ? [t] : []; }
  for (const n of nodes) {
    if (n.nodeName === '#text') {
      const v = inPre ? n.value ?? '' : (n.value ?? '').replace(/\s+/g, ' ');
      // 공백뿐인 글자는 앞이 글자 · 인라인 요소일 때만 남긴다(<b>가</b> <i>나</i> 가 붙지 않게, 블록 사이 공백은 버린다)
      const prev = out[out.length - 1];
      if (v && (inPre || v.trim() || (prev !== undefined && (typeof prev === 'string' || INLINE.has(prev.t))))) out.push(v);
      continue;
    }
    if (!n.tagName) continue; // 주석 · 문서 형식
    const tag = tagOf(n);
    if (tag === 'iframe') { const id = youtubeIdOf(attr(n, 'src') ?? ''); if (id) out.push(ytNode(id)); continue; }
    if (DROP.has(tag)) continue;
    if (NOISE_HOLDERS.has(tag) && NOISE.test(`${attr(n, 'class') ?? ''} ${attr(n, 'id') ?? ''}`)) continue;
    const kids = VOID.has(tag) ? [] : cleanNodes(n.childNodes ?? [], o, inPre || tag === 'pre', depth + 1);
    if (tag === 'img') {
      if (!o.images) continue;
      const src = absolute(attr(n, 'src') ?? attr(n, 'data-src'), o.base);
      const cls = o.classes ? classOf(attr(n, 'class')) : '';
      if (src) out.push({ t: 'img', a: { src, alt: (attr(n, 'alt') ?? '').slice(0, 200), ...(cls ? { class: cls } : {}) } });
      continue;
    }
    if (tag === 'a') {
      const href = absolute(attr(n, 'href'), o.base);
      const hasText = !!richTextOf(kids);
      if (!href) { if (hasText) out.push(...kids.filter((k) => typeof k === 'string' || k.t !== 'img')); continue; } // 쓸 수 없는 주소 — 글자만, 아이콘뿐이면 통째로 지움
      const cls = o.classes ? classOf(attr(n, 'class')) : '';
      if (kids.length) out.push({ t: 'a', a: { href, ...(cls ? { class: cls } : {}) }, c: kids });
      continue;
    }
    const cls = o.classes ? classOf(attr(n, 'class')) : '';
    if (!KEEP.has(tag) && cls && FRAME[tag]) {
      // 노드 CSS 로 꾸밀 틀 — 글 · 이미지가 있을 때만 남긴다
      if (richTextOf(kids) || kids.some((k) => typeof k !== 'string' && (k.t === 'img' || k.t === 'yt'))) out.push({ t: FRAME[tag], a: { class: cls }, c: kids });
      continue;
    }
    if (!KEEP.has(tag)) {
      // 벗긴다. 블록이던 것은 문단으로 감싸 글이 서로 붙지 않게 한다
      if (BLOCK.has(tag) && kids.some((k) => typeof k === 'string' ? k.trim() : true)) {
        const inline = kids.every((k) => typeof k === 'string' || INLINE.has(k.t));
        out.push(...(inline ? [{ t: 'p', c: kids } as Rich] : kids));
      } else out.push(...kids);
      continue;
    }
    if (VOID.has(tag)) { out.push(cls ? { t: tag, a: { class: cls } } : { t: tag }); continue; }
    // 내용이 없는 요소는 지운다(표의 칸은 남긴다)
    if (!kids.length && !['td', 'th'].includes(tag)) continue;
    if (!['td', 'th', 'tr', 'thead', 'tbody', 'table'].includes(tag) && !richTextOf(kids) && !kids.some((k) => typeof k !== 'string' && (k.t === 'img' || k.t === 'yt'))) continue;
    out.push(cls ? { t: tag, a: { class: cls }, c: kids } : { t: tag, c: kids });
  }
  return out;
}

/** 앞뒤의 빈 글자를 다듬는다 */
const trimEdges = (nodes: Rich[]): Rich[] => {
  const out = [...nodes];
  while (out.length && typeof out[0] === 'string' && !out[0].trim()) out.shift();
  while (out.length && typeof out[out.length - 1] === 'string' && !(out[out.length - 1] as string).trim()) out.pop();
  return out;
};

/** 길이 상한 — 블록(맨 위 요소) 단위로 쌓다가 글자 12,000자 · 나무 40KB 를 넘으면 거기서 자른다 */
function cap(nodes: Rich[]): { body: Rich[]; truncated: boolean } {
  const body: Rich[] = [];
  let chars = 0, bytes = 2;
  for (const n of nodes) {
    const len = richTextOf([n]).length, size = richBytes(n) + 1;
    if (body.length && (chars + len > WEB_TEXT_LIMIT || bytes + size > WEB_TREE_BYTES)) return { body, truncated: true };
    if (!body.length && (len > WEB_TEXT_LIMIT || size > WEB_TREE_BYTES)) return { body: [String(richTextOf([n])).slice(0, WEB_TEXT_LIMIT)], truncated: true };
    body.push(n); chars += len; bytes += size;
  }
  return { body, truncated: false };
}

/** 영역 하나를 정리한다(첫 제목이 카드 제목과 같으면 지운다) */
export function cleanRegion(region: P5, o: CleanOptions): Cleaned {
  let nodes = trimEdges(cleanNodes(region.childNodes ?? [], o, tagOf(region) === 'pre'));
  if (o.title) {
    const first = nodes.findIndex((n) => typeof n !== 'string');
    const node = nodes[first];
    if (node && typeof node !== 'string' && /^h[1-4]$/.test(node.t) && richTextOf([node]).trim() === o.title.trim()) nodes = trimEdges(nodes.filter((_n, i) => i !== first));
  }
  const { body, truncated } = cap(nodes);
  return { body, text: richTextOf(body), truncated };
}

export interface ReadPage { region: P5 | null; title: string; image: string; usedFallback: boolean }

/** 문서(또는 붙여 넣은 조각)를 읽어 보여 줄 영역 · 제목(og:title → title) · 대표 이미지(og:image)를 찾는다 */
export function readPage(html: string, selector: string, base?: string): ReadPage {
  const doc = parse(html) as unknown as P5;
  const meta = (prop: string) => attr(findFirst(doc, (n) => tagOf(n) === 'meta' && (attr(n, 'property') === prop || attr(n, 'name') === prop)) ?? { nodeName: 'x' }, 'content') ?? '';
  const titleEl = findFirst(doc, (n) => tagOf(n) === 'title');
  const title = (meta('og:title') || (titleEl?.childNodes ?? []).map((c) => c.value ?? '').join('')).replace(/\s+/g, ' ').trim().slice(0, 200);
  const image = absolute(meta('og:image'), base) ?? '';
  const groups = selector ? parseSelector(selector) : null;
  if (groups) {
    const hit = findFirst(doc, (n) => groups.some((steps) => matchSteps(n, steps)));
    if (hit) return { region: hit, title, image, usedFallback: false };
  }
  for (const test of [(n: P5) => tagOf(n) === 'main', (n: P5) => tagOf(n) === 'article', (n: P5) => attr(n, 'role') === 'main', (n: P5) => tagOf(n) === 'body']) {
    const hit = findFirst(doc, test);
    if (hit) return { region: hit, title, image, usedFallback: !!selector };
  }
  return { region: parseFragment(html) as unknown as P5, title, image, usedFallback: !!selector };
}

/**
 * 겹침 깊이를 읽지 않고 잰다(태그만 훑음, 문서 길이에 비례). 저절로 닫히는 태그(p · li · td 등)와 빈 태그는 세지 않는다 —
 * 닫지 않고 쓰는 옛 페이지가 깊게 잡히지 않게. 대략의 값이지만 「너무 깊다」를 가르는 데는 충분하다
 */
const SELF_CLOSING = new Set([...VOID, 'p', 'li', 'dt', 'dd', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'option', 'optgroup', 'colgroup', 'col', 'rp', 'rt', 'meta', 'link', 'input', 'source', 'wbr', 'area', 'base', 'embed', 'param', 'track', 'html', 'head', 'body']);
export function nestingDepth(html: string): number {
  let depth = 0, max = 0;
  for (const m of html.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)[^>]*?(\/?)>/g)) {
    const tag = m[2].toLowerCase();
    if (SELF_CLOSING.has(tag) || m[3]) continue;
    if (m[1]) depth = Math.max(0, depth - 1);
    else if (++depth > max) max = depth;
  }
  return max;
}

/** 읽고 정리한 결과 — 작업 스레드가 돌려준다(나무는 글자 · 객체뿐이라 그대로 넘어온다) */
export interface RenderedPage { found: boolean; title: string; image: string; usedFallback: boolean; body: Rich[]; text: string; truncated: boolean }

/** 페이지 하나를 읽고 보여 줄 부분을 정리한다(작업 스레드 안에서 돈다 — web-run.ts) */
export function renderPage({ html, selector, base, images, title, classes = false }: { html: string; selector: string; base?: string; images: boolean; title: string; classes?: boolean }): RenderedPage {
  const page = readPage(html, selector, base);
  if (!page.region) return { found: false, title: page.title, image: page.image, usedFallback: page.usedFallback, body: [], text: '', truncated: false };
  const cleaned = cleanRegion(page.region, { base, images, title: title || page.title, classes });
  return { found: true, title: page.title, image: page.image, usedFallback: page.usedFallback, ...cleaned };
}
