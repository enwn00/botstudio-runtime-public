// 정리된 나무(Rich) — 목록 카드 · 웹 콘텐츠 본문을 화면에 넘기는 모양. HTML 문자열을 넘기지 않는다.
// 화면(botstudio-chat · botstudio-admin)은 이 나무를 React 요소로만 그리고 innerHTML 을 쓰지 않는다. 화면도 같은 태그 · 속성 목록으로 한 번 더 거른다.
// 이미지 주소는 대화 상태에 원래 주소로 두고, 화면에 줄 때(view) 대신 받기 주소로 서명한다 — 열쇠가 바뀌어도 대화 기록은 다시 보인다.
import { mediaPath } from '../fetch/media.ts';

/** 글자이거나 요소. t 는 태그, a 는 속성, c 는 자식. 유튜브는 { t: 'yt', a: { id, thumb } } */
export type Rich = string | { t: string; a?: Record<string, string>; c?: Rich[] };

/** 나무의 JSON 크기(바이트) */
export const richBytes = (v: unknown): number => Buffer.byteLength(JSON.stringify(v));

/**
 * 화면에 줄 모양으로 — img 의 src(원래 주소)를 대신 받기 주소로 바꾼다. offline 이면(읽기 전용 데모의 미리보기) 서명하지 않고 src 를 뺀다.
 * 유튜브 섬네일(thumb)도 같다.
 */
export function signRich(nodes: Rich[], offline: boolean): Rich[] {
  return nodes.map((n) => {
    if (typeof n === 'string') return n;
    const a = n.a ? { ...n.a } : undefined;
    if (a && (n.t === 'img' || n.t === 'yt')) {
      for (const k of ['src', 'thumb']) {
        if (a[k] === undefined) continue;
        const signed = offline ? '' : mediaPath(a[k]);
        if (signed) a[k] = signed; else delete a[k];
      }
    }
    return { t: n.t, ...(a ? { a } : {}), ...(n.c ? { c: signRich(n.c, offline) } : {}) };
  });
}

/** CSS 안의 url(https://…) 을 대신 받기 주소로. offline 이면 none 으로 */
export const signCss = (css: string, offline: boolean): string =>
  css.replace(/url\s*\(\s*(['"]?)(https:\/\/[^\s"'()<>]+)\1\s*\)/gi, (_m, _q, url: string) => {
    const signed = offline ? '' : mediaPath(url);
    return signed ? `url("${signed}")` : 'none';
  });
