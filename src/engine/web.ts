// 웹 콘텐츠 노드의 설정 — 가져오는 곳 둘(페이지 링크 / 붙여 넣은 HTML) + 보여 줄 영역(CSS 선택자) + 카드 표시 + 이 노드만의 CSS.
// 대화 실행 서비스(엔진)와 관리자 편집기(검사 · 설정 창)가 같이 쓴다 — botstudio-admin/src/lib/web.ts 에 같은 사본이 있다(check-shared-code.sh).
// 설계 서비스(WebRules.php)가 같은 상한 · 거부 규칙으로 저장을 막는다. 가져오기 · 정리는 대화 실행 서비스(render/web.ts)에서만 한다.
import { cssErrors } from './list.ts';
import type { Cfg } from './types.ts';

export interface WebSpec {
  from: 'url' | 'html';
  /** 페이지 주소. {변수}는 경로 · 질의에만(스킴 · 호스트에는 못 넣음) */
  url: string;
  /** 붙여 넣은 HTML */
  html: string;
  /** 보여 줄 영역(CSS 선택자). 비우면 main → article → [role=main] → body */
  selector: string;
  title: string;
  desc: string;
  /** 출처(호스트)와 [원문 보기] 링크 */
  showSource: boolean;
  /** 긴 글을 접고 [더보기](대화창 카드일 때) */
  fold: boolean;
  /** 영역의 이미지도 함께 */
  images: boolean;
  /** 대화창 카드 / 전체 화면 시트 */
  display: 'card' | 'sheet';
  /** 시트를 버튼을 눌러서 / 도착하면 자동으로 */
  open: 'button' | 'auto';
  failText: string;
  /**
   * 이 노드의 카드 · 시트에만 적용하는 CSS(목록 노드의 CSS 와 같은 검사 · 범위 묶기). 비우면 기본 모양.
   * 채우면 영역 안의 class 를 남기고, class 가 있는 div · section · span 같은 틀도 벗기지 않는다 — 그 class 로 꾸밀 수 있게.
   * .web 은 카드 · 시트 상자 자신, 그 밖의 선택자는 상자 안(.web-x · .web-btn · .web-sheet-title 같은 틀 부분 포함)
   */
  css: string;
}

export const WEB_LIMITS = { url: 1000, html: 20_000, selector: 200, title: 100, desc: 200, failText: 200, css: 8000, cfgBytes: 60 * 1024 } as const;
export const DEFAULT_FAIL_TEXT = '내용을 불러오지 못했어요.';

const str = (v: unknown): string => (v === null || v === undefined || typeof v === 'object' ? '' : String(v));

export function webSpec(c: Cfg): WebSpec {
  return {
    from: c.from === 'html' ? 'html' : 'url',
    url: str(c.url).trim(),
    html: str(c.html),
    selector: str(c.selector).trim(),
    title: str(c.title),
    desc: str(c.desc),
    showSource: c.showSource !== false,
    fold: c.fold !== false,
    images: c.images !== false,
    display: c.display === 'sheet' ? 'sheet' : 'card',
    open: c.open === 'auto' ? 'auto' : 'button',
    failText: str(c.failText),
    css: str(c.css),
  };
}

/** 주소에서 {변수}를 뺀 모양이 http(s) 절대 주소이고, 스킴 · 호스트(포트 포함)에는 {변수}가 없는가 — 고객이 말한 값이 가져올 사이트를 바꾸지 못하게 */
export function webUrlError(url: string): string | null {
  if (!url) return '페이지 주소를 넣어 주세요';
  if (url.length > WEB_LIMITS.url) return `페이지 주소는 ${WEB_LIMITS.url.toLocaleString()}자까지입니다`;
  const head = /^(https?:\/\/)([^/?#]*)/i.exec(url);
  if (!head) return '페이지 주소는 http:// · https:// 로 시작해야 합니다';
  if (/[{}]/.test(head[2])) return '{변수}는 주소의 경로 · 질의에만 넣을 수 있습니다(호스트에는 못 넣음)';
  if (!head[2] || /[\s"'<>\\`@]/.test(head[2])) return '페이지 주소의 호스트를 읽을 수 없습니다';
  if (/[\s"'<>\\`]/.test(url.replace(/\{[a-z_][a-z0-9_]*\}/g, ''))) return '페이지 주소에 공백 · 따옴표 · 꺾쇠는 쓸 수 없습니다';
  return null;
}

/** 지원하는 선택자 — 태그 · #id · .class · [속성] · [속성="값"] 을 붙여 쓴 덩어리를 공백(자손) · > (자식)으로 잇고, 쉼표로 여럿 */
export const SELECTOR_RE = /^\s*[A-Za-z0-9_#.\-[\]="' >,]+\s*$/;
export function selectorError(selector: string): string | null {
  if (!selector) return null;
  if (selector.length > WEB_LIMITS.selector) return `보여 줄 부분(선택자)은 ${WEB_LIMITS.selector}자까지입니다`;
  if (!SELECTOR_RE.test(selector) || /[+~(]/.test(selector)) return '보여 줄 부분은 태그 · #id · .class · [속성] 과 공백 · > · 쉼표로만 적어 주세요(예: main#product, div.contents_area)';
  return null;
}

/** 웹 콘텐츠 노드 설정의 오류(노드 이름 T 를 앞에 붙인 문장) */
export function webCfgErrors(c: Cfg, T: string): string[] {
  const out: string[] = [];
  const L = WEB_LIMITS;
  if (c.from !== undefined && c.from !== 'url' && c.from !== 'html') out.push(`${T}: 가져올 곳은 「주소로 가져오기」 · 「직접 입력」 중 하나여야 합니다`);
  const spec = webSpec(c);
  if (spec.from === 'url') {
    const e = webUrlError(spec.url);
    if (e) out.push(`${T}: ${e}`);
  } else {
    if (!spec.html.trim()) out.push(`${T}: 붙여 넣은 HTML 이 비어 있습니다`);
    if (spec.html.length > L.html) out.push(`${T}: 붙여 넣은 HTML 은 ${L.html.toLocaleString()}자까지입니다`);
  }
  const se = selectorError(spec.selector);
  if (se) out.push(`${T}: ${se}`);
  if (spec.title.length > L.title) out.push(`${T}: 카드 제목은 ${L.title}자까지입니다`);
  if (spec.desc.length > L.desc) out.push(`${T}: 설명은 ${L.desc}자까지입니다`);
  if (spec.failText.length > L.failText) out.push(`${T}: 불러오지 못했을 때 문구는 ${L.failText}자까지입니다`);
  if (c.display !== undefined && c.display !== 'card' && c.display !== 'sheet') out.push(`${T}: 표시 방식은 「대화창 카드」 · 「전체 화면 시트」 중 하나여야 합니다`);
  if (c.open !== undefined && c.open !== 'button' && c.open !== 'auto') out.push(`${T}: 열리는 방식은 「버튼을 눌러서」 · 「도착하면 자동으로」 중 하나여야 합니다`);
  // 상한(8,000자)은 목록 CSS 와 같다 — cssErrors 가 길이도 본다
  out.push(...cssErrors(spec.css, 'web').map((e) => `${T}: ${e}`));
  if (new TextEncoder().encode(JSON.stringify(c)).length > L.cfgBytes) out.push(`${T}: 웹 콘텐츠 설정이 ${L.cfgBytes / 1024}KB 를 넘습니다`);
  return out;
}
