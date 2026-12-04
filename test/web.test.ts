// 웹 콘텐츠 노드 — 정리 규칙(지울 것 · 남길 것 · 주소 · 잡음 · 유튜브 · 제목 · 길이), 선택자 · 대체 영역, 설정 검사,
// 가져오기(로컬 서버만: 사설 주소 차단 · HTML 아님 · 너무 큼 · 이미지 링크 · charset), 주소 토큰 규칙 · 가린 값, 읽기 전용 미리보기, 대화 상태에 남는 모양.
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fixture, SECRET, serve, talk } from './helpers.ts';
import { cleanRegion, MAX_NESTING, nestingDepth, parseSelector, readPage, richTextOf, WEB_TEXT_LIMIT, youtubeIdOf } from '../src/render/web.ts';
import { clearRenderCache, readRenderMessage, renderStats, runRenderPage, setRenderLimit } from '../src/render/web-run.ts';
import { selectorError, webCfgErrors, webUrlError } from '../src/engine/web.ts';
import { defaultCfg, portsOf } from '../src/engine/catalog.ts';
import { compactRich, newSession, SESSION_RICH_BUDGET, type Session } from '../src/engine/engine.ts';
import { joinRich, splitRich } from '../src/store/store.ts';
import { setPrivateHosts } from '../src/fetch/safe-fetch.ts';
import { decodeHtml } from '../src/fetch/page.ts';
import { snapshotErrors, type Snapshot } from '../src/snapshot.ts';
import type { Rich } from '../src/render/rich.ts';
import type { ViewMessage } from '../src/conversation.ts';

type WebView = Extract<ViewMessage, { type: 'web' }>;
const find = (nodes: Rich[], t: string): Extract<Rich, object>[] => nodes.flatMap((n) => (typeof n === 'string' ? [] : [...(n.t === t ? [n] : []), ...find(n.c ?? [], t)]));
const clean = (html: string, o: { base?: string; images?: boolean; title?: string; selector?: string } = {}) => {
  const page = readPage(html, o.selector ?? '', o.base);
  return cleanRegion(page.region!, { base: o.base, images: o.images ?? true, title: o.title });
};

/* ── 정리 규칙 ── */

test('정리 — 스크립트 · 메뉴 · 폼 · 스타일은 통째로 지우고, 남길 태그만 남기며 속성은 href · src · alt 만', () => {
  const { body, text } = clean(`<html><head><title>t</title><style>p{color:red}</style></head><body>
    <nav><a href="/menu">메뉴</a></nav><header>머리</header>
    <main><div class="wrap" style="color:red" onclick="x()"><h2 id="h">지점 안내</h2><p class="lead">강남점은 <strong>역에서 3분</strong> 거리입니다.</p>
    <script>alert(1)</script><form><input name="q"><button>찾기</button></form>
    <ul><li>주차 <b>2시간</b> 무료</li><li>회의실 4개</li></ul>
    <table><tr><th>요일</th><td>평일</td></tr></table></div></main>
    <footer>바닥</footer></body></html>`);
  assert.ok(text.includes('강남점은 역에서 3분 거리입니다.'), text);
  for (const gone of ['메뉴', '머리', '바닥', 'alert', '찾기', 'color']) assert.ok(!JSON.stringify(body).includes(gone), gone);
  assert.deepEqual(find(body, 'h2').length, 1);
  assert.equal(find(body, 'li').length, 2);
  assert.equal(find(body, 'td').length, 1);
  const attrs = JSON.stringify(body).match(/"a":\{[^}]*\}/g) ?? [];
  assert.ok(attrs.every((a) => /^"a":\{("(href|src|alt|id|thumb)":"[^"]*",?)*\}$/.test(a)), attrs.join(' '));
  assert.ok(!JSON.stringify(body).includes('class'), '클래스 · 스타일 · 이벤트 속성은 남기지 않는다');
});

test('정리 — 상대 주소는 원문 기준 절대 주소로, 쓸 수 없는 링크는 글자만, 글자 없는 아이콘 링크는 통째로', () => {
  const { body } = clean(`<main><p><a href="/b/1">상세</a> · <a href="javascript:alert(1)">위험</a> · <a href="/share"><img src="/i/share.png"></a></p>
    <p><img src="../img/a.png" alt="사진"><img data-src="//cdn.example.test/b.png"><img src="data:image/png;base64,AAAA"></p></main>`, { base: 'https://example.test/branch/list' });
  const links = find(body, 'a');
  assert.deepEqual(links.map((a) => a.a!.href), ['https://example.test/b/1', 'https://example.test/share']);
  assert.ok(richTextOf(body).includes('위험'), '쓸 수 없는 링크는 글자만 남는다');
  const imgs = find(body, 'img').map((i) => i.a!.src);
  assert.deepEqual(imgs, ['https://example.test/i/share.png', 'https://example.test/img/a.png', 'https://cdn.example.test/b.png'], 'data: 주소는 버린다');
  const icon = clean('<main><p>글 <a href="javascript:x"><img src="/x.png"></a></p></main>', { base: 'https://example.test/' }).body;
  assert.equal(find(icon, 'img').length, 0, '쓸 수 없는 주소의 아이콘 링크는 통째로 지운다');
});

test('정리 — 공유 · 광고 · 댓글 묶음은 지우고(낱말 경계), 비슷한 낱말은 남긴다', () => {
  const { text } = clean(`<main><p>본문</p><div class="sns-share">공유하기</div><section id="comments">댓글 3</section>
    <div class="ad_banner">광고</div><ul class="related">관련 글</ul><div class="address">주소: 서울</div><div class="shared-office">공유 오피스 안내</div></main>`);
  assert.ok(text.includes('본문') && text.includes('주소: 서울'), text);
  for (const gone of ['공유하기', '댓글 3', '광고', '관련 글']) assert.ok(!text.includes(gone), gone);
  assert.ok(text.includes('공유 오피스 안내'), 'shared 는 share 와 낱말이 다르다');
});

test('정리 — 인라인 요소 사이의 띄어쓰기는 남고, 블록 사이 공백 · 빈 요소 · 주석은 지운다', () => {
  const { body, text } = clean('<main><p><b>월</b> <i>화</i> 수</p>\n\n<!-- 주석 -->  <p></p><div> </div><p>다음</p></main>');
  assert.equal(text, '월 화 수 다음');
  assert.equal(find(body, 'p').length, 2);
  assert.ok(!body.some((n) => typeof n === 'string'), '블록 사이의 공백 글자는 남기지 않는다');
});

test('정리 — 유튜브 틀은 영상 ID 섬네일로, 다른 iframe 은 지운다', () => {
  const { body } = clean('<main><p>영상</p><iframe src="https://www.youtube.com/embed/abcdefghijk?rel=0"></iframe><iframe src="https://evil.test/x"></iframe></main>');
  const yt = find(body, 'yt');
  assert.equal(yt.length, 1);
  assert.deepEqual(yt[0].a, { id: 'abcdefghijk', thumb: 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg' });
  assert.ok(!JSON.stringify(body).includes('evil'));
  assert.equal(youtubeIdOf('https://youtu.be/abcdefghijk'), 'abcdefghijk');
  assert.equal(youtubeIdOf('https://m.youtube.com/watch?v=abcdefghijk&t=3'), 'abcdefghijk');
  assert.equal(youtubeIdOf('https://www.youtube-nocookie.com/embed/abcdefghijk'), 'abcdefghijk');
  assert.equal(youtubeIdOf('https://youtube.com.evil.test/watch?v=abcdefghijk'), null);
  assert.equal(youtubeIdOf('https://www.youtube.com/watch?v=short'), null);
});

test('정리 — 본문 첫 제목이 카드 제목과 같으면 지우고, 다르면 남긴다 · 이미지 끄기', () => {
  assert.equal(find(clean('<main><h1>강남점</h1><p>글</p><img src="https://x.test/a.png"></main>', { title: '강남점', images: false }).body, 'h1').length, 0);
  assert.equal(find(clean('<main><h1>강남점</h1><p>글</p></main>', { title: '판교점' }).body, 'h1').length, 1);
  assert.equal(find(clean('<main><p>글</p><img src="https://x.test/a.png"></main>', { images: false }).body, 'img').length, 0);
});

test('정리 — 글자 상한을 넘으면 블록 경계에서 자르고 「일부만」', () => {
  const para = `<p>${'가'.repeat(1000)}</p>`;
  const { body, truncated, text } = clean(`<main>${para.repeat(20)}</main>`);
  assert.equal(truncated, true);
  assert.equal(body.length, 12);
  assert.ok(text.length <= WEB_TEXT_LIMIT + 20);
  const one = clean(`<main><p>${'나'.repeat(WEB_TEXT_LIMIT + 500)}</p></main>`);
  assert.equal(one.truncated, true);
  assert.equal(richTextOf(one.body).length, WEB_TEXT_LIMIT, '블록 하나가 넘치면 글자로 자른다');
});

/* ── 선택자 · 대체 영역 ── */

test('선택자 — 태그 · #id · .class · [속성] · 자손 · > · 쉼표, 없으면 main → article → body 로', () => {
  const html = `<html><head><title> 문서 제목 </title><meta property="og:image" content="/og.png"></head><body><p>몸</p>
    <article><p>글</p></article><main id="product" data-kind="branch"><section class="info"><div class="contents_area"><p>찾은 곳</p></div></section></main></body></html>`;
  for (const sel of ['div.contents_area', 'main#product > section.info > div', 'main[data-kind="branch"] .contents_area', '[data-kind=branch] div', 'nope, div.contents_area']) {
    const page = readPage(html, sel, 'https://example.test/x');
    assert.equal(richTextOf(cleanRegion(page.region!, { images: true }).body), '찾은 곳', sel);
    assert.equal(page.usedFallback, false, sel);
  }
  const fallback = readPage(html, 'div.none', 'https://example.test/x');
  assert.equal(fallback.usedFallback, true);
  assert.equal(fallback.region?.tagName, 'main');
  assert.equal(fallback.title, '문서 제목');
  assert.equal(fallback.image, 'https://example.test/og.png');
  assert.equal(readPage('<body><article><p>a</p></article></body>', '').region?.tagName, 'article');
  assert.equal(readPage('<p>조각만</p>', '').region?.tagName, 'body');
  assert.equal(parseSelector('main > > p'), null);
  assert.equal(parseSelector('a:hover'), null);
});

/* ── 설정 검사 ── */

test('설정 검사 — 주소의 호스트에는 {변수}를 못 넣고, 선택자는 지원하는 꼴만, 붙여 넣기는 비면 안 된다', () => {
  assert.equal(webUrlError('https://example.test/b/{branch_id}?q={q}'), null);
  assert.match(webUrlError('https://{host}/b')!, /호스트/);
  assert.match(webUrlError('https://example.test.{tld}/b')!, /호스트/);
  assert.match(webUrlError('{base}/b')!, /http/);
  assert.match(webUrlError('ftp://example.test/')!, /http/);
  assert.match(webUrlError('https://example.test/a b')!, /공백/);
  assert.match(webUrlError('https://user@example.test/')!, /호스트/);
  assert.equal(selectorError('main#product > div.contents_area, article'), null);
  for (const bad of ['a:hover', 'div + p', 'p ~ p', 'div:has(p)', '*{}']) assert.ok(selectorError(bad), bad);
  const T = '「웹」';
  assert.deepEqual(webCfgErrors({ ...defaultCfg('web'), url: 'https://example.test/' }, T), []);
  assert.ok(webCfgErrors({ ...defaultCfg('web'), from: 'html', html: '   ' }, T).some((e) => e.includes('비어')));
  assert.ok(webCfgErrors({ ...defaultCfg('web'), from: 'html', html: 'x'.repeat(20_001) }, T).some((e) => e.includes('20,000')));
  assert.ok(webCfgErrors({ ...defaultCfg('web'), url: 'https://example.test/', display: 'popup' }, T).length);
  assert.deepEqual(portsOf({ type: 'web', cfg: defaultCfg('web') } as never), ['성공', '가져오지 못함']);
});

test('설정 검사 — 실행 서비스의 스냅샷 검사가 웹 설정의 모양 · 크기를 본다', () => {
  const snap = webSnap({ ...defaultCfg('web'), url: 123 as unknown as string });
  assert.ok(snapshotErrors(snap).some((e) => e.includes('url')), snapshotErrors(snap).join(' / '));
  assert.ok(snapshotErrors(webSnap({ ...defaultCfg('web'), from: 'html', html: 'x'.repeat(70_000) })).some((e) => e.includes('64KB')));
});

/* ── 대화에서 가져오기(로컬 서버) ── */

let server: Server;
let port = 0;
const EUC_KR = Buffer.from('<html><head><meta charset="euc-kr"></head><body><main><p>', 'latin1');
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname.startsWith('/b/')) {
      const id = decodeURIComponent(url.pathname.slice(3));
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<html><head><title>${id} 안내 | 사이트</title><meta property="og:title" content="${id} 안내"></head>
        <body><nav>메뉴</nav><div id="content"><h1>${id} 안내</h1><p>${id}은 역에서 가깝습니다.</p><img src="/img/${encodeURIComponent(id)}.png" alt="${id}"></div><footer>바닥</footer></body></html>`);
      return;
    }
    switch (url.pathname) {
      case '/euc': res.writeHead(200, { 'content-type': 'text/html' }).end(Buffer.concat([EUC_KR, Buffer.from('bec8b3e7c7cfbcbcbfe420c1f6c1a1', 'hex'), Buffer.from('</p></main></body></html>')])); return;
      case '/json': res.writeHead(200, { 'content-type': 'application/json' }).end('{"a":1}'); return;
      case '/huge': res.writeHead(200, { 'content-type': 'text/html' }).end(`<main><p>${'x'.repeat(2.2 * 1024 * 1024)}</p></main>`); return;
      case '/photo.png': res.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from('89504e470d0a1a0a', 'hex')); return;
      case '/gone': res.writeHead(404, { 'content-type': 'text/html' }).end('<p>없음</p>'); return;
      case '/deep': res.writeHead(200, { 'content-type': 'text/html' }).end(`<main>${'<div>'.repeat(Number(url.searchParams.get('n')))}깊은 글</main>`); return;
      case '/many': res.writeHead(200, { 'content-type': 'text/html' }).end(`<main>${'<p>문단 하나에 글이 조금 있습니다.</p>'.repeat(40_000)}</main>`); return;
      default: res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
after(() => new Promise<void>((r) => server.close(() => r())));
afterEach(() => setPrivateHosts([]));

const e = (id: string, from: string, p: string, to: string) => ({ id, from, port: p, to });
/** 시작 인사 → 웹 흐름(값 설정 → 웹 콘텐츠 → 성공 / 가져오지 못함 안내 → 끝) */
function webSnap(webCfg: Record<string, unknown>, value = '강남점'): Snapshot {
  const snap = fixture();
  const welcome = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: { nodes: [{ id: 'w1', type: 'start', title: '대화 시작', cfg: {} }, { id: 'w2', type: 'jump', title: '웹으로', cfg: { flow: 'f_web' } }], edges: [e('we1', 'w1', '다음', 'w2')] },
  };
  const web = {
    id: 'f_web', name: '지점 상세', kind: '일반', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'a1', type: 'start', title: '시작', cfg: { intent: '' } },
        { id: 'a2', type: 'set', title: '지점', cfg: { key: 'branch', value } },
        { id: 'a3', type: 'web', title: '지점 상세', cfg: webCfg },
        { id: 'a4', type: 'message', title: '성공 뒤', cfg: { text: '더 궁금한 점이 있나요?' } },
        { id: 'a5', type: 'message', title: '실패 뒤', cfg: { text: '지금은 보여 드릴 수 없어요(가져오지 못함 출구)' } },
        { id: 'a6', type: 'end', title: '끝', cfg: { text: '' } },
      ],
      edges: [e('ae1', 'a1', '다음', 'a2'), e('ae2', 'a2', '다음', 'a3'), e('ae3', 'a3', '성공', 'a4'), e('ae4', 'a3', '가져오지 못함', 'a5'), e('ae5', 'a4', '다음', 'a6'), e('ae6', 'a5', '다음', 'a6')],
    },
  };
  return { ...fixture(), intro: { ...snap.intro, use: false }, flows: [welcome, web] } as unknown as Snapshot;
}
/** 대화 상태의 실행 기록 중 「웹」 줄 */
const webNotes = async (store: Awaited<ReturnType<typeof serve>>['store'], id: string) => ((await store.session(id))!.state.trace as { kind: string; text: string }[]).filter((x) => x.kind === '웹').map((x) => x.text);
const webOf = (view: { messages: ViewMessage[] }) => view.messages.find((m) => m.type === 'web') as WebView | undefined;
const base = () => `http://127.0.0.1:${port}`;
/** 앱을 띄운 뒤(앱이 FETCH_PRIVATE_HOSTS 를 다시 정한다) 시험 서버의 「호스트:포트」만 사설 주소로 허용한다 */
const serveAt = async (snap: Snapshot, allow = true) => { const r = await serve(snap); setPrivateHosts(allow ? [`127.0.0.1:${port}`] : []); return r; };

test('주소로 가져오기 — {변수}를 인코딩해 넣고, 영역 · 제목 · 이미지(대신 받기) · 출처를 담아 「성공」으로', async () => {
  const { app, store } = await serveAt(webSnap({ ...defaultCfg('web'), url: `${base()}/b/{branch}`, selector: '#content', desc: '{branch} 상세' }));
  const t = await talk(app);
  const w = webOf(t.view())!;
  assert.ok(w, t.raw());
  assert.equal(w.ok, true);
  assert.equal(w.title, '강남점 안내', 'og:title');
  assert.equal(w.desc, '강남점 상세');
  assert.equal(w.site, '127.0.0.1');
  assert.equal(w.url, `${base()}/b/${encodeURIComponent('강남점')}`);
  assert.equal(find(w.body, 'h1').length, 0, '카드 제목과 같은 첫 제목은 지운다');
  assert.ok(richTextOf(w.body).includes('강남점은 역에서 가깝습니다.'));
  assert.ok(!t.raw().includes('메뉴') && !t.raw().includes('바닥'));
  assert.match(find(w.body, 'img')[0].a!.src!, /^\/runtime\/v1\/media\?u=/);
  assert.match(w.cover!, /^\/runtime\/v1\/media\?u=/);
  assert.equal(w.lead, '강남점은 역에서 가깝습니다.');
  assert.equal(w.display, 'card');
  assert.equal(t.botTexts().at(-1), '더 궁금한 점이 있나요?');
  assert.ok((await webNotes(store, t.id)).some((x) => x.startsWith('가져옴')));
});

test('주소로 가져오기 — 출처 끄기 · 전체 화면 시트 · 자동 열기는 그대로 담긴다', async () => {
  const { app } = await serveAt(webSnap({ ...defaultCfg('web'), url: `${base()}/b/{branch}`, showSource: false, display: 'sheet', open: 'auto', title: '{branch}' }));
  const w = webOf((await talk(app)).view())!;
  assert.equal(w.title, '강남점');
  assert.equal(w.site, undefined);
  assert.equal(w.url, undefined);
  assert.deepEqual([w.display, w.open], ['sheet', 'auto']);
});

test('가져오지 못함 — 허용하지 않은 사설 주소 · HTML 아님 · 너무 큼 · 404 는 실패 카드와 「가져오지 못함」 출구로', async () => {
  const cases: [string, RegExp, boolean][] = [
    ['/b/x', /사설|허용/, false],
    ['/json', /종류|HTML|html/, true],
    ['/huge', /넘습니다/, true],
    ['/gone', /404/, true],
  ];
  for (const [path, why, allow] of cases) {
    const { app, store } = await serveAt(webSnap({ ...defaultCfg('web'), url: `${base()}${path}`, failText: '지점 정보를 불러오지 못했어요.' }), allow);
    const t = await talk(app);
    const w = webOf(t.view())!;
    assert.equal(w.ok, false, path);
    assert.equal(w.failText, '지점 정보를 불러오지 못했어요.');
    assert.deepEqual(w.body, []);
    assert.equal(t.botTexts().at(-1), '지금은 보여 드릴 수 없어요(가져오지 못함 출구)', path);
    const note = (await webNotes(store, t.id))[0];
    assert.match(note, why, `${path}: ${note}`);
    assert.ok(!t.view().messages.some((m) => m.type === 'notice' && /오류/.test(JSON.stringify(m))), '실패는 조용히(시스템 오류 알림 없이) 출구로');
  }
});

test('링크 자체가 이미지면 이미지 카드 · charset(EUC-KR)을 읽는다', async () => {
  const img = webOf((await talk((await serveAt(webSnap({ ...defaultCfg('web'), url: `${base()}/photo.png`, title: '평면도' }))).app)).view())!;
  assert.equal(img.ok, true);
  assert.equal(find(img.body, 'img').length, 1);
  assert.match(find(img.body, 'img')[0].a!.src!, /^\/runtime\/v1\/media/);
  const euc = webOf((await talk((await serveAt(webSnap({ ...defaultCfg('web'), url: `${base()}/euc` }))).app)).view())!;
  assert.equal(richTextOf(euc.body), '안녕하세요 지점');
  assert.equal(decodeHtml(Buffer.from('<p>가</p>'), 'utf-8'), '<p>가</p>');
  assert.equal(decodeHtml(Buffer.from('<p>가</p>'), 'no-such-charset'), '<p>가</p>', '모르는 charset 은 UTF-8 로');
});

test('주소 토큰 — 가려 둔 개인정보 값 · 휴대폰 번호는 주소에 넣지 않는다', async () => {
  for (const value of ['010-****-5678', '01012345678']) {
    const { app, store } = await serveAt(webSnap({ ...defaultCfg('web'), url: `${base()}/b/{branch}` }, value));
    const t = await talk(app);
    assert.equal(webOf(t.view())!.ok, false, value);
    assert.match((await webNotes(store, t.id))[0], /개인정보/);
  }
});

test('유튜브 주소는 가져오지 않고 영상 카드로 · 붙여 넣은 HTML 은 가져오기 없이', async () => {
  const yt = webOf((await talk((await serve(webSnap({ ...defaultCfg('web'), url: 'https://www.youtube.com/watch?v=abcdefghijk' }))).app)).view())!;
  assert.equal(yt.ok, true);
  assert.equal(find(yt.body, 'yt')[0].a!.id, 'abcdefghijk');
  assert.match(String(find(yt.body, 'yt')[0].a!.thumb), /^\/runtime\/v1\/media/);
  const pasted = webOf((await talk((await serve(webSnap({ ...defaultCfg('web'), from: 'html', html: '<h2>이용 안내</h2><p>평일 9시부터 <a href="https://example.test/guide">자세히</a></p><script>x()</script>', title: '이용 안내' }))).app)).view())!;
  assert.equal(pasted.ok, true);
  assert.equal(find(pasted.body, 'h2').length, 0);
  assert.equal(find(pasted.body, 'a')[0].a!.href, 'https://example.test/guide');
  assert.equal(pasted.site, undefined, '붙여 넣은 HTML 은 출처가 없다');
});

test('노드 CSS — 있으면 class 와 class 달린 틀(div · section · span)을 남기고, 없으면 예전처럼 벗긴다', () => {
  const html = `<main><section class="pd-size bad!name"><h2 class="pd-h">사이즈</h2><table class="pd-table"><tr><th>S</th><td class="v">57</td></tr></table></section>
    <div class="pd-mat"><span class="k">Main</span><span class="v">모 100</span></div><div class="empty"></div><div class="share-box">공유</div>
    <p style="color:red" class="lead" onclick="x()">설명</p><img class="pd-photo" src="https://example.test/a.jpg" alt="사진"></main>`;
  const page = readPage(html, '', 'https://example.test/');
  const plain = cleanRegion(page.region!, { images: true, base: 'https://example.test/' }).body;
  assert.ok(!JSON.stringify(plain).includes('class'), 'CSS 가 없으면 class 를 남기지 않는다');
  const styled = cleanRegion(page.region!, { images: true, base: 'https://example.test/', classes: true }).body;
  const json = JSON.stringify(styled);
  for (const cls of ['pd-size', 'pd-h', 'pd-table', 'pd-mat', 'lead', 'pd-photo']) assert.ok(json.includes(`"class":"${cls}`) || json.includes(` ${cls}`), cls);
  assert.ok(!json.includes('bad!name'), '이름 꼴이 아닌 class 는 버린다');
  assert.ok(find(styled, 'span').some((n) => n.a?.class === 'v'), 'class 달린 span 은 span 으로');
  assert.ok(find(styled, 'div').some((n) => n.a?.class === 'pd-size'), 'class 달린 section 은 div 로');
  assert.ok(!json.includes('empty'), '내용 없는 틀은 지운다');
  assert.ok(!json.includes('공유'), '잡음 규칙은 그대로');
  assert.ok(!/style|onclick|color:red/.test(json), 'style · 이벤트 속성은 여전히 지운다');
});

test('노드 CSS — 범위를 묶어 메시지에 싣고(.web 은 상자 자신), 검사에 걸리는 CSS 는 공개 검사에서 막는다', async () => {
  const css = '.web { font-family: Futura, sans-serif; }\n.pd-h { font-size: 14px; }\n.web-btn.pri { background: #000; border-radius: 0; }\n.pd-photo { background: url(https://example.test/bg.png); }';
  const html = '<h2 class="pd-h">소재</h2><p class="v">모 100</p><img class="pd-photo" src="https://example.test/a.jpg" alt="">';
  const m = webOf((await talk((await serve(webSnap({ ...defaultCfg('web'), from: 'html', html, title: '상품', css }))).app)).view())!;
  assert.equal(m.ok, true);
  assert.match(String(m.scope), /^w\d+$/);
  const box = `[data-web="${m.scope}"]`;
  assert.ok(m.css!.includes(`${box} { font-family`), m.css ?? "");
  assert.ok(m.css!.includes(`${box} .pd-h { font-size: calc(14px * var(--lst-fs, 1))`), m.css ?? "");
  assert.ok(m.css!.includes(`${box} .web-btn.pri`), '틀 부분(닫기 버튼)도 꾸밀 수 있다');
  assert.ok(m.css!.includes('url("/runtime/v1/media?u='), 'CSS 의 바깥 이미지는 대신 받기 주소로');
  assert.equal(find(m.body, 'h2')[0].a?.class, 'pd-h');
  const none = webOf((await talk((await serve(webSnap({ ...defaultCfg('web'), from: 'html', html, title: '상품' }))).app)).view())!;
  assert.equal(none.css, undefined);
  assert.equal(none.scope, undefined);
  assert.ok(!JSON.stringify(none.body).includes('class'));
  const T = '「웹」';
  assert.deepEqual(webCfgErrors({ ...defaultCfg('web'), url: 'https://example.test/', css }, T), []);
  for (const bad of ['@import url(https://x.test/a.css);', 'p { background: url(http://x.test/a.png) }', 'p { color: red } </style>', '.web + p { color: red }', '.web ~ div { color: red }', 'x'.repeat(8001)]) {
    assert.ok(webCfgErrors({ ...defaultCfg('web'), url: 'https://example.test/', css: bad }, T).length, bad.slice(0, 40));
  }
});

test('읽기 전용 미리보기(fetch:false)는 바깥 페이지를 가져오지 않고, 붙여 넣은 HTML 의 이미지도 서명하지 않는다', async () => {
  const { app } = await serve(null);
  const call = (cfg: Record<string, unknown>, fetch?: boolean) => app.inject({
    method: 'POST', url: '/internal/preview/node', headers: { 'x-internal-secret': SECRET },
    payload: { snapshot: { ...webSnap(cfg), release: undefined }, node: { id: 'p', type: 'web', title: '미리보기', cfg }, vars: {}, ...(fetch === undefined ? {} : { fetch }) },
  });
  const offline = await call({ ...defaultCfg('web'), url: 'https://example.test/x' }, false);
  assert.equal(offline.statusCode, 200, offline.body);
  assert.equal(offline.json().port, '가져오지 못함');
  const pasted = await call({ ...defaultCfg('web'), from: 'html', html: '<p>글</p><img src="https://img.example.test/a.png">' }, false);
  const w = (pasted.json().messages as ViewMessage[]).find((m) => m.type === 'web') as WebView;
  assert.equal(w.ok, true);
  assert.equal(find(w.body, 'img')[0].a!.src, undefined);
  assert.equal(w.cover, undefined);
  const online = await call({ ...defaultCfg('web'), from: 'html', html: '<p>글</p><img src="https://img.example.test/a.png">' });
  const shown = (online.json().messages as ViewMessage[]).find((m) => m.type === 'web') as WebView;
  assert.match(find(shown.body, 'img')[0].a!.src!, /^\/runtime\/v1\/media/);
});

/* ── 대화 상태 ── */

test('대화 상태 — 웹 본문은 rich 칸으로 나눠 저장했다 합치고, 쌓이면 오래된 본문부터 입구만 남긴다', () => {
  const s = newSession('test', 'live', {}) as Session;
  const body: Rich[] = [{ t: 'p', c: ['가'.repeat(30_000)] }];
  for (let i = 0; i < 4; i++) s.msgs.push({ who: 'web', flow: 'f', node: 'n', web: { ok: true, title: `웹 ${i}`, desc: '', site: '', url: '', body, truncated: false, fold: true, display: 'card', open: 'button', cover: '', lead: '가', failText: '' } });
  const { light, rich } = splitRich(s);
  assert.ok(light.msgs.every((m) => !m.web));
  assert.deepEqual(joinRich(light, rich).msgs.map((m) => m.web?.title), ['웹 0', '웹 1', '웹 2', '웹 3']);
  compactRich(s);
  const sizes = s.msgs.map((m) => JSON.stringify(m.web?.body ?? []).length);
  assert.ok(sizes.reduce((a, b) => a + b, 0) <= SESSION_RICH_BUDGET);
  assert.equal(s.msgs[0].web!.compacted, true);
  assert.equal(s.msgs[3].web!.compacted, undefined, '방금 그린 것은 줄이지 않는다');
  assert.equal(s.msgs[0].web!.title, '웹 0', '입구(제목)는 남는다');
});


/* ── 깊게 겹친 문서 · 무거운 문서 ── */

test('겹침 깊이 재기 — 저절로 닫히는 태그(p · li · td)는 세지 않고, 닫는 태그는 깊이를 줄인다', () => {
  assert.equal(nestingDepth('<main><div><section><p>가<p>나<ul><li>다<li>라</ul></section></div></main>'), 4);
  assert.equal(nestingDepth('<div></div>'.repeat(5000)), 1);
  assert.equal(nestingDepth('<div>'.repeat(8000)), 8000);
});

test('깊게 겹친 페이지(8,000 · 50,000 · 200,000겹)는 읽지 않고 바로 「가져오지 못함」으로 — 그 턴이 오류로 끝나지 않는다', async () => {
  for (const n of [8_000, 50_000, 200_000]) {
    const { app, store } = await serveAt(webSnap({ ...defaultCfg('web'), url: `${base()}/deep?n=${n}` }));
    const started = Date.now();
    const t = await talk(app);
    const spent = Date.now() - started;
    assert.equal(webOf(t.view())!.ok, false, `${n}겹`);
    assert.equal(t.botTexts().at(-1), '지금은 보여 드릴 수 없어요(가져오지 못함 출구)');
    assert.match((await webNotes(store, t.id))[0], /깊게 겹쳐/);
    assert.ok(spent < 1_500, `${n}겹: ${spent}ms`);
  }
});

test('깊이 상한 안이어도 걷기는 되부르지 않는다 — 1,500겹 문서도 글을 평평하게 모아 정리한다', () => {
  const html = `<main>${'<div><span>'.repeat(MAX_NESTING / 2)}끝 글자</main>`;
  const page = readPage(html, 'div span', undefined);
  const { text } = cleanRegion(page.region!, { images: true });
  assert.ok(text.includes('끝 글자'), text.slice(0, 80));
});

test('같은 웹 콘텐츠 노드를 여러 대화가 지나도 정리 스레드는 한 번만 띄운다 — 2-4 장애(턴마다 스레드를 새로 띄워 20명이면 초 단위)가 돌아오면 깨진다', async () => {
  const html = `<h2>지점 안내</h2><p>강남점은 역삼역 3번 출구에서 3분 (${Date.now()})</p><img src="https://example.test/a.png" alt="입구">`;
  const { app } = await serve(webSnap({ ...defaultCfg('web'), from: 'html', html, title: '지점 안내' }));
  const before = renderStats().workersStarted;
  const bodies: string[] = [];
  for (let i = 0; i < 5; i++) {
    const w = webOf((await talk(app)).view())!;
    assert.equal(w.ok, true);
    bodies.push(JSON.stringify(w.body));
  }
  assert.equal(renderStats().workersStarted - before, 1, '다섯 대화에 정리 스레드 한 번');
  assert.equal(new Set(bodies).size, 1, '기억해 둔 결과로 그린 본문도 처음과 같다');
});

test('기억해 둔 정리 결과 — 입력이 하나라도 다르면 새로 정리하고, 돌려받은 결과를 고쳐도 기억은 그대로', async () => {
  clearRenderCache();
  const input = { html: '<main><p>하나</p><p>둘</p></main>', selector: '', images: true, title: '' };
  const before = renderStats().workersStarted;
  const first = await runRenderPage(input);
  first.body.length = 0; // 부르는 쪽이 대화 상태에 담아 줄이거나 고쳐도
  const again = await runRenderPage(input);
  assert.ok(again.body.length > 0, '기억은 고쳐지지 않는다');
  assert.equal(renderStats().workersStarted - before, 1);
  await runRenderPage({ ...input, selector: 'p' });
  await runRenderPage({ ...input, images: false });
  assert.equal(renderStats().workersStarted - before, 3, '선택자 · 설정이 다르면 따로 정리');
  assert.equal(renderStats().cached, 3);
});

test('정리가 시간 제한을 넘으면 정리 스레드를 끝내고 「가져오지 못함」 — 그동안 다른 요청은 바로 답한다', async () => {
  clearRenderCache(); // 앞에서 같은 문서를 정리해 기억해 두었으면 시간 제한까지 가지 않는다
  setRenderLimit(40);
  try {
    const { app, store } = await serveAt(webSnap({ ...defaultCfg('web'), url: `${base()}/many` }));
    const started = Date.now();
    const turn = talk(app).then((t) => ({ t, at: Date.now() - started }));
    // 대화가 문서를 정리하는 동안 다른 요청을 보낸다 — 정리는 작업 스레드에서 돌므로 바로 답해야 한다
    await new Promise((r) => setTimeout(r, 20));
    const ping = await app.inject({ method: 'GET', url: '/health' });
    const pingAt = Date.now() - started;
    const { t, at } = await turn;
    assert.equal(ping.statusCode, 200);
    assert.equal(webOf(t.view())!.ok, false);
    assert.match((await webNotes(store, t.id))[0], /너무 복잡해/);
    assert.ok(pingAt <= at, `다른 요청(${pingAt}ms)이 정리가 끝나기(${at}ms) 전에 답했다`);
  } finally {
    setRenderLimit(3_000);
  }
  // 제한 안이면 같은 문서도 정리된다(4만 문단 → 12,000자에서 자름)
  const { app } = await serveAt(webSnap({ ...defaultCfg('web'), url: `${base()}/many` }));
  const w = webOf((await talk(app)).view())!;
  assert.equal(w.ok, true);
  assert.equal(w.truncated, true);
});

test('정리 스레드의 메시지는 표식이 있는 것만 받는다 — 개발용 watch 의 모듈 보고 같은 다른 메시지로 실행 서비스가 죽지 않게', () => {
  for (const other of [undefined, null, 'x', 1, { 'watch:import': ['file:///app/src/render/web.ts'] }, { ok: false }]) assert.equal(readRenderMessage(other), null);
  assert.deepEqual(readRenderMessage({ tag: 'botstudio-render', ok: false }), { error: '까닭 모름' });
  assert.ok('page' in readRenderMessage({ tag: 'botstudio-render', ok: true, page: { body: [] } })!);
});
