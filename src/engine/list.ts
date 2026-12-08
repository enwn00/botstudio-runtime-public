// 목록 노드의 설정 — 옛 설정(source · title · columns · saveTo)과 새 설정을 한 모양(ListSpec)으로 읽고, 값 가공(코드 값 · 금액 형식)과 검사 규칙을 둔다.
// 대화 실행 서비스(엔진 · 그리기)와 관리자 편집기(검사 · 설정 창)가 같이 쓴다 — botstudio-admin/src/lib/list.ts 에 같은 사본이 있다(check-shared-code.sh).
// 설계 서비스(GraphValidator · ListRules.php)가 같은 상한 · 거부 규칙으로 저장을 막는다.
import type { Cfg } from './types.ts';

export type ListLayout = 'vertical' | 'carousel' | 'grid';
/** 누르면: next = 그 항목을 고르고 「고름」 출구로(한 번만), link = 항목의 링크를 새 창으로(여러 번), none = 보여 주기만 */
export type ListPick = 'next' | 'none' | 'link';
export type FieldType = 'text' | 'number' | 'image' | 'link';
/** 항목 값 하나. key 는 틀의 {key} 자리이자 누른 값 변수({접두어}_{key})의 이름. from 은 원본 항목의 칸 이름(도구 정의의 columns key) — 비우면 key */
export interface ListField { key: string; label: string; type: FieldType; from?: string }
/**
 * 코드 값 바꾸기 — 항목 값 하나를 고객에게 보일 글자로 바꿔 {칸_label} 에 넣는다(원래 칸은 그대로).
 * table: 코드 → 글자 표(표에 없는 코드는 missing 대로: keep 코드 그대로 · empty 빈칸), amount: 세 자리마다 쉼표 + 뒤에 붙일 글자(숫자가 아니면 missing 대로).
 * 값이 없으면(칸 없음 · 빈 글자 · 공백만) emptyLabel.
 */
export interface CodeMap { field: string; how: 'table' | 'amount'; codes: { code: string; label: string }[]; missing: 'keep' | 'empty'; emptyLabel: string; suffix: string }

export interface ListSpec {
  /** 틀(html)이 없는 옛 설정 — 옛 모양(앞 두 칸 굵게 · 나머지 작게)과 옛 동작으로 돈다 */
  legacy: boolean;
  from: 'var' | 'manual';
  source: string;
  fields: ListField[];
  rows: Record<string, string>[];
  maps: CodeMap[];
  layout: ListLayout;
  cols: number;
  /** 보여 줄 개수(0 = 전부, 최대 20) */
  max: number;
  html: string;
  css: string;
  title: string;
  emptyText: string;
  failText: string;
  /** 목록 변수가 배열이 아닐 때 「불러오지 못함」 출구로 간다. 거짓이면 옛 동작처럼 「0건」 */
  failExit: boolean;
  /** 목록에 이은 엔터티의 다른 값(목록에 없는 값)을 말하면 「그 외」 출구로 간다. 고르는 목록에서만 */
  elseExit: boolean;
  /** 고르기를 기다리다 그만두는 말을 하면 「그만둠」 출구로 간다. 거짓이면 옛 동작처럼 하던 단계를 멈추고 안내. 고르는 목록에서만 */
  leaveExit: boolean;
  pick: ListPick;
  saveTo: string;
  /** 누른 항목의 값을 {as}_{칸} 변수로 넘긴다. 비어 있으면 넘기지 않는다(옛 설정) */
  as: string;
  map: { field: string; to: string }[];
  linkField: string;
  /** 누른 뒤 고객 말풍선을 남길지와 거기에 쓸 칸 */
  echo: boolean;
  echoField: string;
}

export const LIST_LIMITS = {
  fields: 10, rows: 20, items: 20, maps: 10, codes: 100, code: 50, label: 100, suffix: 10, fieldLabel: 40,
  text: 500, html: 4000, css: 8000, value: 200, url: 1000, map: 10, cfgBytes: 60 * 1024,
} as const;
export const LIST_LAYOUTS: ListLayout[] = ['vertical', 'carousel', 'grid'];
export const LAYOUT_LABELS: Record<ListLayout, string> = { vertical: '세로 목록', carousel: '가로로 넘기기', grid: '바둑판' };
export const FIELD_TYPE_LABELS: Record<FieldType, string> = { text: '글자', number: '숫자', image: '이미지(주소)', link: '링크(주소)' };
/** 고정 접기 — 세로 목록은 처음 5개 + 5개씩, 바둑판은 처음 3줄 + 3줄씩, 가로로 넘기기는 접지 않는다 */
export const foldOf = (layout: ListLayout, cols: number): number => (layout === 'vertical' ? 5 : layout === 'grid' ? cols * 3 : 0);

const FIELD_KEY = /^[a-z][a-z0-9_]{0,29}$/;
const VAR_KEY = /^[a-z][a-z0-9_]{0,40}$/;
const AS_KEY = /^[a-z][a-z0-9_]{0,19}$/;
const str = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? '' : String(v));
const int = (v: unknown, lo: number, hi: number, fallback: number) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : fallback);

/** 원본 칸 이름(예: price.amount · goodsNo)을 틀 · 변수에 쓸 이름(price_amount · goodsno)으로 */
export function fieldKeyOf(raw: string): string {
  let key = String(raw).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (!/^[a-z]/.test(key)) key = 'f_' + key;
  return key.slice(0, 30);
}

/** 주소 값으로 받을 수 있는가 — http(s) 절대 주소, 1,000자까지, 공백 · 따옴표 · 꺾쇠 · 역슬래시 없음. 메시지 링크 버튼 · 목록 링크 · 웹 콘텐츠 원문 보기가 같은 규칙을 쓴다 */
export const safeLink = (url: string): boolean => url.length <= LIST_LIMITS.url && /^https?:\/\/[^\s"'<>\\`]+$/i.test(url);

/** 옛 모양 — 앞 두 칸을 「 · 」로 이어 굵게, 나머지는 「이름 값」을 이어 작게(지금까지 고객 화면이 그리던 모양) */
export function legacyTemplate(fields: ListField[]): string {
  const head = fields.slice(0, 2).map((f) => `{${f.key}}`).join(' · ');
  const rest = fields.slice(2).map((f) => `${f.label} {${f.key}}`).join(' · ');
  return `<div class="it-row"><b class="it-head">${head || '{no}'}</b>${rest ? `<small class="it-rest">${rest}</small>` : ''}</div>`;
}
export const LEGACY_CSS = '.it-row { display: grid; gap: 2px; padding: 12px 14px; border: 1px solid #e4e7ec; border-radius: 10px; background: #fff; color: #101828; }\n.it-head { font-weight: 600; }\n.it-rest { color: #667085; font-size: 13px; }';

/**
 * 지금 칸으로 만든 기본 틀(표시 방식마다) — 설정 창이 처음 채워 주고, [기본 틀 넣기]로 다시 채운다.
 * 클래스 이름은 it- 로 시작한다 — 화면(채팅창 · 관리자)의 다른 모양(.card · .title 등)과 겹치지 않게
 */
export function defaultTemplate(layout: ListLayout, fields: ListField[]): { html: string; css: string } {
  const image = fields.find((f) => f.type === 'image');
  const texts = fields.filter((f) => f.type === 'text' || f.type === 'number');
  const [title, ...rest] = texts;
  const titleHtml = title ? `<b class="it-title">{${title.key}}</b>` : '';
  const metaHtml = rest.slice(0, 3).map((f) => `<span class="it-meta">{${f.key}}</span>`).join('');
  const img = image ? `<img class="it-thumb" src="{${image.key}}" alt="">` : '';
  if (layout === 'carousel') {
    return {
      html: `<div class="it-card">${img}<div class="it-body">${titleHtml}${metaHtml}</div></div>`,
      css: '.it-card { display: grid; gap: 8px; height: 100%; padding: 10px; border: 1px solid #e4e7ec; border-radius: 12px; background: #fff; color: #101828; box-sizing: border-box; }\n.it-thumb { width: 100%; aspect-ratio: 1 / 1; object-fit: cover; border-radius: 8px; background: #f2f4f7; }\n.it-body { display: grid; gap: 4px; }\n.it-title { font-size: 15px; line-height: 1.35; }\n.it-meta { color: #667085; font-size: 13px; }',
    };
  }
  if (layout === 'grid') {
    return {
      html: `<div class="it-cell">${img}${titleHtml}${metaHtml}</div>`,
      css: '.it-cell { display: grid; gap: 4px; height: 100%; padding: 8px; border: 1px solid #e4e7ec; border-radius: 10px; background: #fff; color: #101828; box-sizing: border-box; }\n.it-thumb { width: 100%; aspect-ratio: 1 / 1; object-fit: cover; border-radius: 6px; background: #f2f4f7; }\n.it-title { font-size: 14px; line-height: 1.35; }\n.it-meta { color: #667085; font-size: 12px; }',
    };
  }
  return {
    html: `<div class="it-item">${img}<div class="it-body">${titleHtml}${metaHtml}</div></div>`,
    css: `.it-item { display: flex; gap: 12px; align-items: center; padding: 12px 14px; border: 1px solid #e4e7ec; border-radius: 10px; background: #fff; color: #101828; }\n.it-thumb { width: 56px; height: 56px; flex: none; object-fit: cover; border-radius: 6px; background: #f2f4f7; }\n.it-body { display: grid; gap: 2px; min-width: 0; }\n.it-title { font-size: 15px; }\n.it-meta { color: #667085; font-size: 13px; }`,
  };
}

const asField = (f: unknown): ListField | null => {
  if (!f || typeof f !== 'object') return null;
  const o = f as Record<string, unknown>;
  const key = str(o.key);
  if (!key) return null;
  const type = (['text', 'number', 'image', 'link'] as FieldType[]).includes(o.type as FieldType) ? (o.type as FieldType) : 'text';
  return { key, label: str(o.label) || key, type, ...(str(o.from) ? { from: str(o.from) } : {}) };
};

/**
 * 노드 설정을 ListSpec 으로 읽는다. columnsOf 는 목록 변수의 칸(도구 정의의 [칸, 이름]).
 * 옛 설정: 틀이 없으면 고른 칸(columns)으로 옛 모양을 만들고, 누르면 고름 · 「배열이 아니어도 0건」 · 고른 번호만 saveTo 에 · 말풍선 남김.
 */
export function listSpec(c: Cfg, columnsOf: (source: string) => [string, string][]): ListSpec {
  const legacy = typeof c.html !== 'string';
  const from = c.from === 'manual' ? 'manual' : 'var';
  const source = str(c.source);
  const given = Array.isArray(c.fields) ? c.fields.map(asField).filter((f: ListField | null): f is ListField => !!f) : [];
  const columns = from === 'var' ? columnsOf(source) : [];
  const fromColumns: ListField[] = columns.map(([key, label]) => ({ key: fieldKeyOf(key), label, type: 'text', from: key }));
  let fields: ListField[] = given.length ? given : fromColumns;
  if (legacy && !given.length) {
    // 옛 설정은 고른 칸(columns)의 차례로 그린다. 고른 칸이 원본에 없으면 그 이름 그대로 둔다
    const picked: string[] = Array.isArray(c.columns) ? c.columns.map(String) : [];
    const seen = picked.map((k) => fromColumns.find((f) => f.from === k) ?? { key: fieldKeyOf(k), label: k, type: 'text' as const, from: k });
    fields = [...seen, ...fromColumns.filter((f) => !seen.some((x) => x.key === f.key))];
    const html = legacyTemplate(seen);
    return {
      legacy, from, source, fields, rows: [], maps: [], layout: 'vertical', cols: 2, max: 0, html, css: LEGACY_CSS,
      title: str(c.title), emptyText: '', failText: '', failExit: false, elseExit: false, leaveExit: false, pick: 'next', saveTo: str(c.saveTo), as: '', map: [], linkField: '',
      echo: true, echoField: seen[0]?.key ?? '',
    };
  }
  const rows: Record<string, string>[] = from === 'manual' && Array.isArray(c.rows)
    ? c.rows.filter((r: unknown) => r && typeof r === 'object').map((r: Record<string, unknown>) => Object.fromEntries(fields.map((f) => [f.key, str(r[f.key])])))
    : [];
  const maps: CodeMap[] = (Array.isArray(c.maps) ? c.maps : []).filter((m: unknown) => m && typeof m === 'object').map((m: Record<string, unknown>) => ({
    field: str(m.field),
    how: m.how === 'amount' ? 'amount' : 'table',
    codes: (Array.isArray(m.codes) ? m.codes : []).filter((x: unknown) => x && typeof x === 'object').map((x: Record<string, unknown>) => ({ code: str(x.code), label: str(x.label) })),
    missing: m.missing === 'empty' ? 'empty' : 'keep',
    emptyLabel: str(m.emptyLabel),
    suffix: str(m.suffix),
  }));
  const layout: ListLayout = LIST_LAYOUTS.includes(c.layout) ? c.layout : 'vertical';
  const pick: ListPick = (['next', 'none', 'link'] as ListPick[]).includes(c.pick) ? c.pick : 'next';
  return {
    legacy, from, source, fields, rows, maps, layout,
    cols: int(c.cols, 2, 4, 2),
    max: int(c.max, 0, LIST_LIMITS.items, 0),
    html: String(c.html ?? ''),
    css: str(c.css),
    title: str(c.title), emptyText: str(c.emptyText), failText: str(c.failText), failExit: c.failExit === true,
    elseExit: pick === 'next' && c.elseExit === true,
    leaveExit: pick === 'next' && c.leaveExit === true,
    pick, saveTo: str(c.saveTo), as: str(c.as),
    map: (Array.isArray(c.map) ? c.map : []).filter((m: unknown) => m && typeof m === 'object').map((m: Record<string, unknown>) => ({ field: str(m.field), to: str(m.to) })),
    linkField: str(c.linkField),
    echo: c.echo !== false,
    echoField: str(c.echoField) || fields[0]?.key || '',
  };
}

/**
 * 노드의 출구 — 고르면 「고름」, 보여 주기만 하면 「다음」. 비었으면 「0건」, 원본이 배열이 아니면(failExit 일 때) 「불러오지 못함」,
 * 목록에 없는 값을 말하면(elseExit 일 때, 고르는 목록만) 「그 외」, 고르기를 기다리다 그만두는 말을 하면(leaveExit 일 때, 고르는 목록만) 「그만둠」
 */
export function listPorts(c: Cfg): string[] {
  const pick = typeof c.html === 'string' && (c.pick === 'none' || c.pick === 'link') ? '다음' : '고름';
  const picks = typeof c.html === 'string' && pick === '고름';
  const other = [...(picks && c.elseExit === true ? ['그 외'] : []), ...(picks && c.leaveExit === true ? ['그만둠'] : [])];
  // 직접 입력은 항목이 늘 1~20개라(저장 규칙) 비거나 불러오지 못할 수 없다 — 그 출구를 두지 않는다
  if (typeof c.html === 'string' && c.from === 'manual') return [pick, ...other];
  return [pick, '0건', ...(typeof c.html === 'string' && c.failExit === true ? ['불러오지 못함'] : []), ...other];
}

/* ── 값 가공 ── */

const NUMBER = /^[+-]?\d+(\.\d+)?$/;
/** 세 자리마다 쉼표. 부호 - 와 소수부는 그대로, + 는 뗀다, 정수부 앞 0 은 뗀다(이미 있는 쉼표는 지우고 다시 찍는다). 숫자가 아니면 null */
export function amountText(raw: string): string | null {
  const text = raw.trim().replace(/,/g, '');
  if (!NUMBER.test(text)) return null;
  const minus = text.startsWith('-');
  const [whole, fraction] = text.replace(/^[+-]/, '').split('.');
  const digits = whole.replace(/^0+(?=\d)/, '');
  return `${minus ? '-' : ''}${digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${fraction !== undefined ? '.' + fraction : ''}`;
}

/** 코드 값 바꾸기 하나 — 바꾼 글자 */
export function mapValue(m: CodeMap, raw: string): string {
  if (!raw.trim()) return m.emptyLabel;
  if (m.how === 'amount') {
    const done = amountText(raw);
    return done === null ? (m.missing === 'keep' ? raw : '') : done + m.suffix;
  }
  const hit = m.codes.find((x) => x.code.trim() === raw.trim());
  return hit ? hit.label : m.missing === 'keep' ? raw : '';
}

/**
 * 받은 항목을 그릴 행으로 — 칸 값(글자), 순번(_no 는 1부터), 고른 값(_id: 원본의 _id, 없으면 옛 항목의 no, 없으면 순번), 바꾼 글자({칸}_label).
 * 칸에 no 가 없으면 no 에도 고른 값을 둔다(옛 틀의 {no} 자리). 칸 no 가 있으면 그 칸 값이 그대로 보인다.
 * 보여 줄 개수(max, 0 이면 전부)와 20개 상한에서 자른다.
 */
export function listRows(spec: ListSpec, data: unknown[]): Record<string, string>[] {
  const limit = spec.max > 0 ? Math.min(spec.max, LIST_LIMITS.items) : LIST_LIMITS.items;
  return data.slice(0, limit).map((item, i) => {
    const it = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const row: Record<string, string> = {};
    for (const f of spec.fields) row[f.key] = str(it[f.from ?? f.key] ?? it[f.key]);
    row._id = str(it._id) || str(it.no) || String(i + 1);
    if (!spec.fields.some((f) => f.key === 'no')) row.no = row._id;
    row._no = String(i + 1);
    for (const m of spec.maps) row[`${m.field}_label`] = mapValue(m, row[m.field] ?? '');
    return row;
  });
}

/** 이 목록이 만드는 변수 — 고른 번호(saveTo), 누른 항목의 값 전부({as}_{칸} · {as}_{칸}_label · {as}_no), 값 → 변수 매핑 */
export function listVars(spec: ListSpec): { key: string; label: string; type: 'text' | 'number' }[] {
  const out: { key: string; label: string; type: 'text' | 'number' }[] = [];
  if (spec.pick !== 'next') return out;
  if (spec.saveTo) out.push({ key: spec.saveTo, label: '고른 항목', type: 'text' });
  if (spec.as) {
    // 칸에 no 가 있으면 {as}_no 는 그 칸 값이다(아래 칸 줄이 만든다)
    if (!spec.fields.some((f) => f.key === 'no')) out.push({ key: `${spec.as}_no`, label: '고른 항목 · 번호', type: 'text' });
    for (const f of spec.fields) out.push({ key: `${spec.as}_${f.key}`, label: `고른 항목 · ${f.label}`, type: f.type === 'number' ? 'number' : 'text' });
    for (const m of spec.maps) out.push({ key: `${spec.as}_${m.field}_label`, label: `고른 항목 · ${spec.fields.find((f) => f.key === m.field)?.label ?? m.field}(바꾼 글자)`, type: 'text' });
  }
  for (const m of spec.map) if (m.to) out.push({ key: m.to, label: `고른 항목 · ${m.field}`, type: 'text' });
  return out.filter((v, i, all) => all.findIndex((x) => x.key === v.key) === i);
}

/** 누른 항목의 값을 변수로 — 다시 고르면 모든 칸을 다시 쓴다(없는 값은 빈 값). 앞에서 고른 항목의 값이 남지 않는다 */
export function pickValues(spec: ListSpec, row: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  const id = row._id ?? row.no ?? '';
  if (spec.saveTo) out[spec.saveTo] = id;
  if (spec.as) {
    out[`${spec.as}_no`] = id;
    for (const f of spec.fields) out[`${spec.as}_${f.key}`] = row[f.key] ?? '';
    for (const m of spec.maps) out[`${spec.as}_${m.field}_label`] = row[`${m.field}_label`] ?? '';
  }
  for (const m of spec.map) if (m.to) out[m.to] = row[m.field] ?? '';
  return out;
}

/** 틀에 쓴 {자리}들 */
export const templateTokens = (html: string): string[] => [...new Set([...html.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((m) => m[1]))];

/* ── 검사 — 저장 · 공개를 막는 규칙(설계 서비스의 ListRules.php 와 같다) ── */

const DROP_TAGS = ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'select', 'textarea', 'svg', 'math', 'template', 'noscript', 'link', 'meta', 'base', 'video', 'audio', 'canvas', 'frame', 'frameset'];

/** 항목 틀(HTML)의 오류 */
export function templateErrors(html: string): string[] {
  const out: string[] = [];
  if (html.length > LIST_LIMITS.html) out.push(`항목 HTML 은 ${LIST_LIMITS.html.toLocaleString()}자까지 쓸 수 있습니다`);
  const tag = new RegExp(`<\\s*/?\\s*(${DROP_TAGS.join('|')})\\b`, 'i').exec(html);
  if (tag) out.push(`항목 HTML 에 <${tag[1].toLowerCase()}> 태그는 쓸 수 없습니다`);
  if (/<[^>]*\son[a-z]+\s*=/i.test(html)) out.push('항목 HTML 에 on… 이벤트 속성은 쓸 수 없습니다');
  if (/<[^>]*\sstyle\s*=/i.test(html)) out.push('항목 HTML 에 style 속성은 쓸 수 없습니다 — 모양은 CSS 칸에 적어 주세요');
  if (/(java|vb)script\s*:/i.test(html)) out.push('항목 HTML 에 javascript: 주소는 쓸 수 없습니다');
  if (/<\s*\/?\s*\{/.test(html) || /<[^>]*\s[^\s=>"']*\{[^}]*\}[^\s=>"']*\s*=/.test(html)) out.push('{자리}는 태그 이름 · 속성 이름에 쓸 수 없습니다');
  for (const m of html.matchAll(/<[^>]*?\s([a-z][a-z0-9-]*)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi)) {
    if (/\{[^}]*\}/.test(m[2]) && !['class', 'src', 'alt'].includes(m[1].toLowerCase())) { out.push('{자리}는 글자 자리와 src · alt · class 값 안에서만 쓸 수 있습니다'); break; }
  }
  return out;
}

/** CSS 의 덩어리 — 선택자 덩어리이거나 @media · @supports 덩어리 */
export type CssBlock = { kind: 'rule'; selectors: string[]; body: string } | { kind: 'group'; prelude: string; rules: CssBlock[] };

/** 주석을 걷어 낸다. 닫히지 않은 주석이면 null */
export function stripCssComments(css: string): string | null {
  let out = '', i = 0;
  while (i < css.length) {
    const open = css.indexOf('/*', i);
    if (open < 0) { out += css.slice(i); break; }
    const close = css.indexOf('*/', open + 2);
    if (close < 0) return null;
    out += css.slice(i, open) + ' ';
    i = close + 2;
  }
  return out;
}

/** 쉼표로 선택자를 나눈다(괄호 · 대괄호 안의 쉼표는 나누지 않는다) */
function splitSelectors(prelude: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = '';
  for (const ch of prelude) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** 주석을 걷어 낸 CSS 를 덩어리로 읽는다. 모양이 틀리면 그 까닭(string) */
export function parseCss(css: string, depth = 0): CssBlock[] | string {
  const blocks: CssBlock[] = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    const rest = css.slice(i, open < 0 ? undefined : open);
    if (open < 0) { if (rest.trim()) return 'CSS 끝에 덩어리({ … })가 아닌 글이 남아 있습니다'; break; }
    if (rest.includes('}')) return '여는 { 없이 닫는 } 가 있습니다';
    if (rest.includes(';')) return '덩어리 밖에 ; 로 끝나는 문장이 있습니다';
    const prelude = rest.trim();
    // 짝이 맞는 } 를 찾는다
    let level = 1, j = open + 1;
    for (; j < css.length && level > 0; j++) { if (css[j] === '{') level++; else if (css[j] === '}') level--; }
    if (level !== 0) return '{ 와 } 의 짝이 맞지 않습니다';
    const inner = css.slice(open + 1, j - 1);
    if (!prelude) return '선택자가 없는 덩어리가 있습니다';
    if (prelude.startsWith('@')) {
      const name = /^@([a-z-]+)/i.exec(prelude)?.[1].toLowerCase() ?? '';
      if (name !== 'media' && name !== 'supports') return `@${name} 는 쓸 수 없습니다(@media · @supports 만)`;
      if (depth > 0) return '@media · @supports 는 겹쳐 쓸 수 없습니다';
      const rules = parseCss(inner, depth + 1);
      if (typeof rules === 'string') return rules;
      blocks.push({ kind: 'group', prelude, rules });
    } else {
      if (inner.includes('{') || inner.includes('}')) return '덩어리 안에 다른 덩어리를 넣을 수 없습니다(CSS 중첩)';
      blocks.push({ kind: 'rule', selectors: splitSelectors(prelude), body: inner });
    }
    i = j;
  }
  return blocks;
}

/** CSS 를 묶는 상자 — 'lst' 목록 상자(.lst), 'web' 웹 콘텐츠 카드 · 시트(.web) */
export type CssBox = 'lst' | 'web';

/**
 * 상자 선택자(.lst · .web 로 시작)에서 상자 자신을 가리키는 첫 덩어리가 끝난 뒤의 결합자. 괄호 · 대괄호의 깊이를 세어
 * :not(.a .b) · :is(.x, .y) 처럼 가짜 클래스 인자 안의 공백 · 쉼표 · 결합자를 덩어리의 끝으로 보지 않는다
 */
export function boxCombinator(sel: string, box: CssBox = 'lst'): string | null {
  if (!new RegExp(`^\\.${box}(?![A-Za-z0-9_-])`).test(sel)) return null;
  let depth = 0, i = box.length + 1;
  for (; i < sel.length; i++) {
    const ch = sel[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    else if (depth === 0 && (/\s/.test(ch) || ch === '>' || ch === '+' || ch === '~')) break;
  }
  const rest = sel.slice(i).trimStart();
  return rest ? rest[0] : null;
}

/** 선택자 하나의 오류 — 상자 밖을 가리키는 선택자(+ · ~ 로 상자의 이웃, 앞에 붙은 결합자)는 받지 않는다 */
function selectorError(sel: string, box: CssBox): string | null {
  if (!sel) return '빈 선택자가 있습니다';
  if (/^[>+~]/.test(sel)) return `선택자 「${sel}」 앞에 결합자(> + ~)를 쓸 수 없습니다`;
  const next = boxCombinator(sel, box);
  if (next === '+' || next === '~') return `선택자 「${sel}」는 ${box === 'lst' ? '목록' : '웹 콘텐츠'} 상자 밖(이웃)을 가리킵니다`;
  return null;
}

/** 관리자 CSS 의 오류 — 주석을 걷어 낸 뒤 본다. 대소문자 · 공백 · 줄바꿈 변형도 막는다 */
export function cssErrors(css: string, box: CssBox = 'lst'): string[] {
  const out: string[] = [];
  if (css.length > LIST_LIMITS.css) out.push(`CSS 는 ${LIST_LIMITS.css.toLocaleString()}자까지 쓸 수 있습니다`);
  const text = stripCssComments(css);
  if (text === null) return [...out, 'CSS 에 닫히지 않은 주석(/* …)이 있습니다'];
  if (/[<\\]/.test(text)) out.push('CSS 에 < 와 역슬래시(\\)는 쓸 수 없습니다');
  if (/expression\s*\(|(java|vb)script\s*:|behavior\s*:|-moz-binding/i.test(text)) out.push('CSS 에 expression · javascript: · behavior · -moz-binding 은 쓸 수 없습니다');
  if (/(?:-webkit-)?image-set\s*\(|cross-fade\s*\(|\belement\s*\(|\bimage\s*\(|\bsrc\s*\(|\bpaint\s*\(/i.test(text)) out.push('CSS 에서 바깥 자원을 부르는 함수(image-set · cross-fade · element · image · src · paint)는 쓸 수 없습니다 — 이미지는 url(https://…) 로');
  if (/@(import|font-face|charset|namespace|page|layer|property|container|keyframes|counter-style|font-feature-values|scope|starting-style)\b/i.test(text)) out.push('CSS 에는 @media · @supports 밖의 @규칙을 쓸 수 없습니다');
  for (const m of text.matchAll(/url\s*\(/gi)) {
    const close = text.indexOf(')', m.index! + m[0].length);
    const arg = close < 0 ? '' : text.slice(m.index! + m[0].length, close).trim().replace(/^(['"])(.*)\1$/, '$2').trim();
    if (!/^https:\/\/[^\s"'()<>]+$/i.test(arg) || arg.length > LIST_LIMITS.url) { out.push('CSS 의 url() 에는 https:// 주소만 넣을 수 있습니다'); break; }
  }
  if (out.length) return out;
  const blocks = parseCss(text);
  if (typeof blocks === 'string') return [blocks];
  const walk = (list: CssBlock[]) => list.forEach((b) => {
    if (b.kind === 'group') walk(b.rules);
    else b.selectors.forEach((sel) => { const e = selectorError(sel, box); if (e) out.push(e); });
  });
  walk(blocks);
  return [...new Set(out)];
}

/** 목록 노드 설정의 오류(노드 이름 T 를 앞에 붙인 문장). 옛 설정은 지금까지의 규칙(rules.ts)만 본다 */
export function listCfgErrors(c: Cfg, T: string): string[] {
  if (typeof c.html !== 'string') return [];
  const out: string[] = [];
  const L = LIST_LIMITS;
  const fields: unknown[] = Array.isArray(c.fields) ? c.fields : [];
  const keys = fields.map((f) => str((f as Record<string, unknown>)?.key));
  if (c.from !== undefined && c.from !== 'var' && c.from !== 'manual') out.push(`${T}: 목록 데이터는 「변수」 · 「직접 입력」 중 하나여야 합니다`);
  if (fields.length > L.fields) out.push(`${T}: 항목 값은 ${L.fields}개까지입니다`);
  if (c.from === 'manual' && !fields.length) out.push(`${T}: 직접 입력에는 항목 값(필드 틀)이 하나 이상 있어야 합니다`);
  fields.forEach((f, i) => {
    const o = (f ?? {}) as Record<string, unknown>;
    const key = keys[i];
    if (!FIELD_KEY.test(key)) out.push(`${T}: 항목 값 이름 「${key}」는 영문 소문자로 시작하고 영문 소문자 · 숫자 · 밑줄 30자까지입니다`);
    else if (key.startsWith('sys_') || key.endsWith('_label')) out.push(`${T}: 항목 값 이름 「${key}」는 쓸 수 없습니다(sys_ 로 시작하거나 _label 로 끝나는 이름은 예약)`);
    if (keys.indexOf(key) !== i) out.push(`${T}: 항목 값 이름 「${key}」가 겹칩니다`);
    if (str(o.label).length > L.fieldLabel) out.push(`${T}: 항목 값 「${key}」의 보이는 이름은 ${L.fieldLabel}자까지입니다`);
    if (o.type !== undefined && !['text', 'number', 'image', 'link'].includes(o.type as string)) out.push(`${T}: 항목 값 「${key}」의 유형이 맞지 않습니다`);
  });
  if (c.from === 'manual') {
    const rows: unknown[] = Array.isArray(c.rows) ? c.rows : [];
    if (rows.length < 1 || rows.length > L.rows) out.push(`${T}: 직접 입력 항목은 1~${L.rows}개여야 합니다`);
    rows.forEach((r, n) => {
      const row = (r ?? {}) as Record<string, unknown>;
      if (!keys.some((k) => str(row[k]).trim())) out.push(`${T}: ${n + 1}번째 항목에 값이 하나도 없습니다`);
      fields.forEach((f, i) => {
        const v = str(row[keys[i]]);
        if (!v) return;
        const type = (f as Record<string, unknown>)?.type;
        if (type === 'number' && !NUMBER.test(v.trim())) out.push(`${T}: ${n + 1}번째 항목의 「${keys[i]}」는 숫자여야 합니다(쉼표 없이)`);
        else if ((type === 'image' || type === 'link') && !safeLink(v)) out.push(`${T}: ${n + 1}번째 항목의 「${keys[i]}」는 http(s) 주소여야 합니다(공백 · 따옴표 없이 ${L.url.toLocaleString()}자까지)`);
        else if (type !== 'image' && type !== 'link' && v.length > L.value) out.push(`${T}: ${n + 1}번째 항목의 「${keys[i]}」는 ${L.value}자까지입니다`);
      });
    });
  }
  if (c.layout !== undefined && !LIST_LAYOUTS.includes(c.layout)) out.push(`${T}: 표시 방식이 맞지 않습니다`);
  if (c.cols !== undefined && !(Number.isInteger(c.cols) && c.cols >= 2 && c.cols <= 4)) out.push(`${T}: 바둑판 한 줄 칸 수는 2~4 입니다`);
  if (c.max !== undefined && !(Number.isInteger(c.max) && c.max >= 0 && c.max <= L.items)) out.push(`${T}: 보여 줄 개수는 0(전부) 또는 1~${L.items} 입니다`);
  for (const [k, name] of [['title', '목록 위 안내 문구'], ['emptyText', '목록이 비었을 때 문구'], ['failText', '불러오지 못했을 때 문구']] as const) {
    if (str(c[k]).length > L.text) out.push(`${T}: ${name}는 ${L.text}자까지입니다`);
  }
  out.push(...templateErrors(String(c.html)).map((e) => `${T}: ${e}`));
  out.push(...cssErrors(str(c.css)).map((e) => `${T}: ${e}`));
  const maps: unknown[] = Array.isArray(c.maps) ? c.maps : [];
  if (maps.length > L.maps) out.push(`${T}: 코드 값 바꾸기는 ${L.maps}개까지입니다`);
  const mapFields = maps.map((m) => str((m as Record<string, unknown>)?.field));
  maps.forEach((m, i) => {
    const o = (m ?? {}) as Record<string, unknown>;
    const field = mapFields[i];
    if (keys.length && !keys.includes(field)) out.push(`${T}: 코드 값 바꾸기의 항목 값 「${field}」가 항목 값에 없습니다`);
    if (mapFields.indexOf(field) !== i) out.push(`${T}: 코드 값 바꾸기에 「${field}」를 두 번 골랐습니다`);
    if (o.how !== undefined && o.how !== 'table' && o.how !== 'amount') out.push(`${T}: 코드 값 바꾸기의 방법이 맞지 않습니다`);
    const codes: unknown[] = Array.isArray(o.codes) ? o.codes : [];
    if (codes.length > L.codes) out.push(`${T}: 「${field}」의 코드는 ${L.codes}개까지입니다`);
    const seen = new Set<string>();
    codes.forEach((x) => {
      const code = str((x as Record<string, unknown>)?.code).trim(), label = str((x as Record<string, unknown>)?.label);
      if (!code) out.push(`${T}: 「${field}」에 빈 코드 줄이 있습니다`);
      else if (seen.has(code)) out.push(`${T}: 「${field}」에 코드 「${code}」가 두 번 있습니다`);
      seen.add(code);
      if (code.length > L.code || label.length > L.label) out.push(`${T}: 「${field}」의 코드는 ${L.code}자 · 글자는 ${L.label}자까지입니다`);
    });
    if (str(o.emptyLabel).length > L.label) out.push(`${T}: 「${field}」의 값이 없을 때 글자는 ${L.label}자까지입니다`);
    if (str(o.suffix).length > L.suffix) out.push(`${T}: 「${field}」의 뒤에 붙일 글자는 ${L.suffix}자까지입니다`);
  });
  if (c.pick !== undefined && !['next', 'none', 'link'].includes(c.pick)) out.push(`${T}: 누르면 할 일이 맞지 않습니다`);
  if (c.pick === 'link' && !keys.includes(str(c.linkField))) out.push(`${T}: 링크 열기에 쓸 항목 값(링크)을 고르세요`);
  if (str(c.saveTo) && !VAR_KEY.test(str(c.saveTo))) out.push(`${T}: 고른 번호를 넣을 변수 이름은 영문 소문자로 시작해야 합니다`);
  if (str(c.as) && !AS_KEY.test(str(c.as))) out.push(`${T}: 누른 값 변수의 접두어는 영문 소문자로 시작하고 20자까지입니다`);
  const map: unknown[] = Array.isArray(c.map) ? c.map : [];
  if (map.length > L.map) out.push(`${T}: 값 → 변수 매핑은 ${L.map}줄까지입니다`);
  map.forEach((m) => {
    const o = (m ?? {}) as Record<string, unknown>;
    const field = str(o.field), to = str(o.to);
    if (!VAR_KEY.test(to)) out.push(`${T}: 매핑의 변수 이름 「${to}」는 영문 소문자로 시작해야 합니다`);
    if (keys.length && !keys.includes(field) && !mapFields.some((f) => `${f}_label` === field) && field !== 'no' && field !== '_id') out.push(`${T}: 매핑의 항목 값 「${field}」가 없습니다`);
  });
  if (str(c.echoField) && keys.length && !keys.includes(str(c.echoField)) && !mapFields.some((f) => `${f}_label` === str(c.echoField))) out.push(`${T}: 말풍선에 쓸 항목 값 「${str(c.echoField)}」가 없습니다`);
  if (new TextEncoder().encode(JSON.stringify(c)).length > L.cfgBytes) out.push(`${T}: 목록 설정이 ${L.cfgBytes / 1024}KB 를 넘습니다`);
  return [...new Set(out)];
}
