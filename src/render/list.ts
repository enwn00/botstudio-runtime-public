// 목록 그리기 — 관리자가 쓴 항목 틀(HTML)과 CSS 를 정리해, 항목마다 정리된 나무(Rich)와 범위를 묶은 CSS 를 만든다.
// 틀은 parse5 로 읽어 남길 태그 · 속성만으로 나무를 새로 만든다(원문 HTML 을 내보내지 않는다). 값은 글자로만 들어간다 — 화면이 글자로 그려 이스케이프된다.
// CSS 는 걷어 낸 주석 · 덩어리를 검사한 뒤 읽은 결과로 다시 쓴다(원문을 내보내지 않는다) — 선택자마다 목록 상자 [data-lst="범위"] 안으로 묶는다.
import { parseFragment } from 'parse5';
import { cssErrors, parseCss, safeLink, stripCssComments, type CssBlock, type ListSpec } from '../engine/list.ts';
import { richBytes, type Rich } from './rich.ts';

/** 항목 틀에 남길 태그. 그 밖의 태그는 벗기고 내용만 남긴다 */
export const LIST_TAGS = new Set(['div', 'span', 'p', 'br', 'b', 'strong', 'em', 'i', 'u', 'small', 'img', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr']);
/** 내용째 지우는 태그 */
const DROP_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'select', 'textarea', 'svg', 'math', 'template', 'noscript', 'link', 'meta', 'base', 'video', 'audio', 'canvas', 'frame', 'frameset', 'title', 'head']);
const VOID = new Set(['br', 'img', 'hr']);

type TNode = { kind: 'text'; text: string } | { kind: 'el'; tag: string; attrs: Record<string, string>; children: TNode[] };
interface P5Node { nodeName: string; tagName?: string; value?: string; attrs?: { name: string; value: string }[]; childNodes?: P5Node[]; content?: P5Node }

/** 틀을 남길 것만으로 읽는다(같은 틀은 한 번만 읽는다) */
const parsed = new Map<string, TNode[]>();
export function parseTemplate(html: string): TNode[] {
  const hit = parsed.get(html);
  if (hit) return hit;
  const walk = (nodes: P5Node[] = []): TNode[] => nodes.flatMap((n): TNode[] => {
    if (n.nodeName === '#text') return [{ kind: 'text', text: n.value ?? '' }];
    if (!n.tagName) return []; // 주석 · 문서 형식
    const tag = n.tagName.toLowerCase();
    if (DROP_TAGS.has(tag)) return [];
    if (!LIST_TAGS.has(tag)) return walk(n.childNodes);
    const attrs: Record<string, string> = {};
    for (const a of n.attrs ?? []) {
      const name = a.name.toLowerCase();
      if (name === 'class' || (tag === 'img' && (name === 'src' || name === 'alt'))) attrs[name] = a.value;
    }
    return [{ kind: 'el', tag, attrs, children: VOID.has(tag) ? [] : walk(n.childNodes) }];
  });
  const tree = walk((parseFragment(html) as unknown as P5Node).childNodes);
  if (parsed.size >= 200) parsed.delete(parsed.keys().next().value!);
  parsed.set(html, tree);
  return tree;
}

const TOKEN = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const globalText = (v: unknown): string => (v === null || v === undefined || typeof v === 'object' ? '' : String(v));

/**
 * 틀에 값을 넣어 나무로. 글자 · alt · class 의 {자리}는 항목 값 → 전역 변수 → 빈 값 순서로 찾는다.
 * img src 의 {자리}는 항목 값만 받는다(고객이 말한 값이 서버가 받아 올 주소가 되지 않게) — 자리 하나가 통째로 주소면 그 값, 주소의 일부면 encodeURIComponent.
 * 값을 넣은 src 가 http(s) 주소가 아니면 src 를 뺀다(틀은 그대로 — 이미지 자리는 CSS 대로 빈 칸으로 남는다).
 */
export function fillTemplate(tree: TNode[], row: Record<string, string>, vars: Record<string, unknown>): Rich[] {
  const text = (t: string) => t.replace(TOKEN, (_m, k: string) => (k in row ? row[k] : globalText(vars[k])));
  const build = (nodes: TNode[]): Rich[] => nodes.flatMap((n): Rich[] => {
    if (n.kind === 'text') { const v = text(n.text); return v ? [v] : []; }
    const a: Record<string, string> = {};
    if (n.attrs.class !== undefined) {
      const cls = text(n.attrs.class).split(/\s+/).filter((x) => /^[A-Za-z_][A-Za-z0-9_-]{0,40}$/.test(x)).slice(0, 10).join(' ');
      if (cls) a.class = cls;
    }
    if (n.tag === 'img') {
      const raw = n.attrs.src ?? '';
      const whole = /^\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(raw.trim());
      const src = whole ? (row[whole[1]] ?? '') : raw.replace(TOKEN, (_m, k: string) => encodeURIComponent(row[k] ?? ''));
      // 이미지가 없는 항목은 src 와 함께 alt 도 비운다 — 깨진 이미지 표시와 대체 글이 자리 위에 뜨지 않고, 틀(CSS 의 크기 · 바탕)은 그대로 남는다
      if (safeLink(src)) { a.src = src; a.alt = text(n.attrs.alt ?? '').slice(0, 200); } else a.alt = '';
    }
    const c = build(n.children);
    return [{ t: n.tag, ...(Object.keys(a).length ? { a } : {}), ...(c.length ? { c } : {}) }];
  });
  return build(tree);
}

/**
 * 범위를 묶은 CSS. 검사에 걸리면 null(그 목록 · 웹 콘텐츠는 기본 모양으로만 그린다).
 * kind 'lst' 는 목록 상자 [data-lst="범위"](.lst 는 상자 자신), 'web' 은 웹 콘텐츠 카드 · 시트 [data-web="범위"](.web 은 상자 자신)
 */
export function scopeCss(css: string, scope: string, kind: 'lst' | 'web' = 'lst'): string | null {
  if (!css.trim()) return '';
  if (cssErrors(css, kind).length) return null;
  const blocks = parseCss(stripCssComments(css)!) as CssBlock[];
  const box = `[data-${kind}="${scope}"]`;
  const self = new RegExp(`^\\.${kind}(?![A-Za-z0-9_-])`);
  const one = (sel: string) => (self.test(sel) ? box + sel.slice(kind.length + 1) : `${box} ${sel}`);
  // 채팅창 글자 크기(스킨)를 따라 커지게 — px 로 적은 글자 크기에 배율을 곱한다(이미지 · 여백은 그대로)
  const body = (b: string) => b.trim().replace(/font-size\s*:\s*([0-9]*\.?[0-9]+)px/gi, 'font-size: calc($1px * var(--lst-fs, 1))');
  const write = (list: CssBlock[]): string => list.map((b) => (b.kind === 'group'
    ? `${b.prelude.replace(/\s+/g, ' ')} {\n${write(b.rules)}\n}`
    : `${b.selectors.map(one).join(', ')} { ${body(b.body)} }`)).join('\n');
  return write(blocks);
}

/** 목록 메시지 하나에 담는 것 — 그린 카드, 범위를 묶은 CSS, 항목마다 읽히는 이름 · 링크, 누를 때 쓸 행 */
export interface RenderedList { cards: Rich[][]; css: string; names: string[]; links: string[]; rows: Record<string, string>[]; cssDropped: boolean }

/** 그린 카드 · 보관할 행의 크기 상한 — 넘치면 뒤 항목부터 덜어 낸다(그리지 못한 항목은 누를 수 없다) */
export const LIST_CARD_BYTES = 24 * 1024;
export const LIST_ROW_BYTES = 16 * 1024;

export function renderList(spec: ListSpec, rows: Record<string, string>[], vars: Record<string, unknown>, scope: string): RenderedList {
  const tree = parseTemplate(spec.html);
  const out: RenderedList = { cards: [], css: '', names: [], links: [], rows: [], cssDropped: false };
  let cardBytes = 0, rowBytes = 0;
  for (const row of rows) {
    const card = fillTemplate(tree, row, vars);
    cardBytes += richBytes(card);
    rowBytes += richBytes(row);
    if (cardBytes > LIST_CARD_BYTES || rowBytes > LIST_ROW_BYTES) break;
    out.cards.push(card);
    out.rows.push(row);
    out.names.push((row[spec.echoField] || row[spec.fields[0]?.key ?? ''] || row._id || row.no || '').slice(0, 120));
    const link = spec.pick === 'link' ? row[spec.linkField] ?? '' : '';
    out.links.push(safeLink(link) ? link : '');
  }
  const css = scopeCss(spec.css, scope);
  out.css = css ?? '';
  out.cssDropped = css === null;
  return out;
}
