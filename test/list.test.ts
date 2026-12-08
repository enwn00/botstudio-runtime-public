// 목록 노드 — 옛 설정 호환, 직접 입력 · 목록 변수, 모양 3종 · 접기 · 보여 줄 개수, 코드 값 바꾸기 · 금액 형식, 누른 값 넘기기 · 링크 · 보여 주기만,
// 항목 틀 정리 · CSS 범위 · 우회 사례, 크기 상한, 옛 대화의 목록, 읽기 전용 미리보기의 이미지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardTexts, fixture, richText, SECRET, serve, talk, testKnowledge } from './helpers.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { FakeListAsker, ClaudeListAsker } from '../src/llm/listask.ts';
import { LEGACY_CSS, cssErrors, defaultTemplate, listCfgErrors, listPorts, listRows, listSpec, mapValue, amountText, pickValues, templateErrors } from '../src/engine/list.ts';
import { defaultCfg, listColumnsOf } from '../src/engine/catalog.ts';
import { fillTemplate, parseTemplate, renderList, scopeCss } from '../src/render/list.ts';
import { compactRich, newSession, SESSION_RICH_BUDGET, type Session } from '../src/engine/engine.ts';
import type { Rich } from '../src/render/rich.ts';
import type { Snapshot } from '../src/snapshot.ts';
import type { ViewMessage } from '../src/conversation.ts';

const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });

/** 시작 인사 → 목록 흐름(값 설정 → 예약 내역 조회 → 목록 → 고른 값 안내 → 끝). listCfg 가 목록 노드의 설정이다 */
function snapWith(listCfg: Record<string, unknown>, after = '{picked_name}'): Snapshot {
  const snap = fixture();
  const welcome = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: { nodes: [{ id: 'w1', type: 'start', title: '대화 시작', cfg: {} }, { id: 'w2', type: 'jump', title: '목록으로', cfg: { flow: 'f_list' } }], edges: [e('we1', 'w1', '다음', 'w2')] },
  };
  const list = {
    id: 'f_list', name: '목록 보기', kind: '일반', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'l1', type: 'start', title: '시작', cfg: { intent: '' } },
        { id: 'l2', type: 'set', title: '회원', cfg: { key: 'member_no', value: 'M-1' } },
        { id: 'l3', type: 'tool', title: '예약 조회', cfg: { part: 'reservation_list', inputs: { 회원번호: 'member_no' } } },
        { id: 'l4', type: 'list', title: '고르기', cfg: listCfg },
        { id: 'l5', type: 'message', title: '고른 뒤', cfg: { text: after } },
        { id: 'l6', type: 'message', title: '없음', cfg: { text: '없어요(0건 출구)' } },
        { id: 'l7', type: 'message', title: '실패', cfg: { text: '못 불러왔어요(불러오지 못함 출구)' } },
        { id: 'l8', type: 'end', title: '끝', cfg: { text: '' } },
      ],
      edges: [
        e('le1', 'l1', '다음', 'l2'), e('le2', 'l2', '다음', 'l3'), e('le3', 'l3', '성공', 'l4'),
        e('le4', 'l4', '고름', 'l5'), e('le4b', 'l4', '다음', 'l5'), e('le5', 'l4', '0건', 'l6'), e('le6', 'l4', '불러오지 못함', 'l7'),
        e('le7', 'l5', '다음', 'l8'), e('le8', 'l6', '다음', 'l8'), e('le9', 'l7', '다음', 'l8'),
      ],
    },
  };
  return { ...snap, intro: { ...snap.intro, use: false }, flows: [welcome, list] } as unknown as Snapshot;
}

const BRANCHES = {
  from: 'manual',
  fields: [
    { key: 'name', label: '지점', type: 'text' },
    { key: 'price', label: '월 이용료', type: 'number' },
    { key: 'state', label: '상태', type: 'text' },
    { key: 'img', label: '사진', type: 'image' },
    { key: 'url', label: '안내', type: 'link' },
  ],
  rows: [
    { name: '강남점', price: '1250000', state: '01', img: 'https://img.example.test/gangnam.png', url: 'https://example.test/b/1' },
    { name: '판교점', price: '890000', state: '02', img: '', url: 'javascript:alert(1)' },
    { name: '성수점', price: '', state: '', img: 'http://img.example.test/seongsu.png', url: 'https://example.test/b/3' },
    { name: '을지로점', price: '없음', state: '09', img: 'https://img.example.test/a.png', url: '' },
  ],
  maps: [
    { field: 'state', how: 'table', codes: [{ code: '01', label: '운영 중' }, { code: '02', label: '공사 중' }], missing: 'keep', emptyLabel: '확인 중', suffix: '' },
    { field: 'price', how: 'amount', codes: [], missing: 'empty', emptyLabel: '문의', suffix: '원' },
  ],
  layout: 'grid', cols: 3, max: 0,
  html: '<div class="cell s{state}"><img class="thumb" src="{img}" alt="{name} 사진"><b class="title">{name}</b><span class="badge">{state_label}</span><span class="price">{price_label}</span><i>{_no}</i></div>',
  css: '.lst { gap: 8px; }\n.cell { display: grid; }\n.title { font-size: 15px; }\n@media (min-width: 600px) { .cell { gap: 6px; } }\n.thumb { background: url("https://img.example.test/bg.png"); }',
  title: '지점을 골라 주세요({member_no})',
  emptyText: '', failText: '', failExit: true,
  pick: 'next', saveTo: 'selected_branch', as: 'picked', map: [{ field: 'state_label', to: 'branch_state' }], echo: true, echoField: 'name',
};

const listOf = (view: { messages: ViewMessage[] }) => view.messages.find((m) => m.type === 'list') as Extract<ViewMessage, { type: 'list' }> | undefined;
const find = (nodes: Rich[], t: string): Extract<Rich, object>[] => nodes.flatMap((n) => (typeof n === 'string' ? [] : [...(n.t === t ? [n] : []), ...find(n.c ?? [], t)]));

test('직접 입력 · 바둑판 — 코드 값 바꾸기 · 금액 형식 · 순번 · 전역 변수가 틀에 들어가고, 이미지는 대신 받기 주소로', async () => {
  const { app } = await serve(snapWith(BRANCHES));
  const t = await talk(app);
  const list = listOf(t.view())!;
  assert.equal(list.layout, 'grid');
  assert.equal(list.cols, 3);
  assert.equal(list.fold, 9, '바둑판은 처음 3줄(칸 수 × 3)');
  assert.equal(list.pick, 'next');
  assert.equal(list.title, '지점을 골라 주세요(M-1)', '안내 문구에는 전역 변수를 쓸 수 있다');
  assert.deepEqual(cardTexts(list), ['강남점운영 중1,250,000원1', '판교점공사 중890,000원2', '성수점확인 중문의3', '을지로점094']);
  assert.deepEqual(list.names, ['강남점', '판교점', '성수점', '을지로점']);
  assert.equal(t.view().wait?.type, 'list');
  const imgs = list.cards.map((c) => find(c, 'img')[0]);
  assert.match(imgs[0].a!.src, /^\/runtime\/v1\/media\?u=[A-Za-z0-9_-]+&s=[0-9a-f]{32}$/);
  assert.equal(imgs[0].a!.alt, '강남점 사진');
  assert.equal(imgs[1].a!.src, undefined, '빈 이미지 값이면 src 를 빼고 틀은 그대로');
  assert.equal(imgs[1].a!.alt, '', '이미지가 없으면 대체 글도 비운다(깨진 이미지 표시 위에 글이 뜨지 않게)');
  assert.match(imgs[2].a!.src, /^\/runtime\/v1\/media/, 'http 이미지도 대신 받는다(사설이 아니면)');
  assert.equal(find(list.cards[0], 'div')[0].a!.class, 'cell s01', 'class 의 {자리}');
  assert.ok(list.css.startsWith('[data-lst="' + list.scope + '"] { gap: 8px; }'), list.css);
  assert.ok(list.css.includes(`[data-lst="${list.scope}"] .title { font-size: calc(15px * var(--lst-fs, 1)); }`), '글자 크기는 스킨 배율을 따른다');
  assert.ok(list.css.includes(`@media (min-width: 600px) {\n[data-lst="${list.scope}"] .cell { gap: 6px; }\n}`), list.css);
  assert.match(list.css, /url\("\/runtime\/v1\/media\?u=[^"]+"\)/, 'CSS 의 url() 도 대신 받기 주소로');
  assert.ok(!JSON.stringify(list).includes('gangnam.png'), '원래 이미지 주소는 응답에 나가지 않는다');
});

test('누르면 — 고른 번호(saveTo) · 누른 값 전부(picked_*) · 매핑 · 말풍선(정한 칸)', async () => {
  const { app } = await serve(snapWith(BRANCHES, '{picked_name} · {picked_price} · {picked_price_label} · {picked_state_label} · {branch_state} · {picked_no} · {selected_branch} · {picked_img}'));
  const t = await talk(app);
  const after = await t.send({ type: 'pick', index: 0 });
  const mine = after.messages.filter((m) => m.type === 'user').at(-1);
  assert.ok(mine?.type === 'user' && mine.text === '강남점');
  assert.ok(t.botTexts().includes('강남점 · 1250000 · 1,250,000원 · 운영 중 · 운영 중 · 1 · 1 · https://img.example.test/gangnam.png'), t.raw());
  const list = listOf(after)!;
  assert.equal(list.chosen, 0);
  assert.equal(list.done, true);
  await assert.rejects(t.send({ type: 'pick', index: 1 }), /409/, '한 목록에서 한 번만 누른다');
});

test('목록을 기다리는 중에 다른 말을 하면 답하고, 목록은 그 자리에 둔 채(맨 아래로 옮기지 않고 「위 목록에서 이어서 골라 주세요」만 붙여) 계속 누를 수 있다', async () => {
  const { app } = await serve(snapWith(BRANCHES, '{picked_name}'));
  const t = await talk(app);
  const before = listOf(t.view())!.index;
  const after = await t.say('가가가가');
  assert.equal(after.wait?.type, 'list');
  assert.equal(listOf(after)!.index, before, '목록 메시지 자리가 그대로다');
  assert.equal(t.botTexts().at(-1), '위 목록에서 이어서 골라 주세요.', t.raw());
  assert.ok(after.messages.findIndex((m) => m.type === 'list') < after.messages.length - 1, '목록 뒤에 방금 한 말과 답이 온다');
  await t.send({ type: 'pick', index: 1 });
  assert.ok(t.botTexts().includes('판교점'), t.raw());
});

test('목록을 보며 그 내용을 물으면(물음꼴) 목록 줄만 근거로 답하고, 같은 목록에서 이어 고를 수 있다', async () => {
  const store = new MemoryStore();
  const asker = new FakeListAsker((q, rows) => (q.includes('을지로') ? `목록에 없어요. ${rows.length}건 중 을지로점은 4번째예요.` : null));
  const { app } = await serve(snapWith(BRANCHES, '{picked_name}'), store, testKnowledge(store, { listAsker: asker }));
  const t = await talk(app);
  const after = await t.say('여기 을지로 지점도 있어요?');
  assert.equal(after.wait?.type, 'list', t.raw());
  assert.equal(asker.calls.length, 1);
  assert.equal(asker.calls[0].rows.length, 4, '목록 줄 4개를 넘긴다');
  assert.ok(asker.calls[0].rows[0].includes('강남점'), asker.calls[0].rows[0]);
  assert.ok(t.botTexts().some((x) => x.includes('4번째')), t.raw());
  assert.equal(t.botTexts().at(-1), '위 목록에서 이어서 골라 주세요.');
  await t.send({ type: 'pick', index: 1 });
  assert.ok(t.botTexts().includes('판교점'), t.raw());
});

test('목록 질문 — 모델이 빈 답이면(목록 내용을 묻는 말이 아님) 지금처럼 넘기고, 물음꼴이 아니면 부르지 않는다', async () => {
  const store = new MemoryStore();
  const asker = new FakeListAsker(() => null);
  const { app } = await serve(snapWith(BRANCHES, '{picked_name}'), store, testKnowledge(store, { listAsker: asker }));
  const t = await talk(app);
  await t.say('가가가가');
  assert.equal(asker.calls.length, 0, '물음꼴이 아니면 부르지 않는다');
  const after = await t.say('오늘 날씨 어때요?');
  assert.equal(asker.calls.length, 1);
  assert.equal(after.wait?.type, 'list');
  assert.equal(t.botTexts().at(-1), '위 목록에서 이어서 골라 주세요.', t.raw());
});

test('목록 질문 요청 — 목록 줄에 번호를 붙여 보내고, 줄은 30개 · 줄마다 200자까지', () => {
  const asker = new ClaudeListAsker({ apiKey: 'x', model: 'claude-haiku-5-5', timeoutMs: 1000 });
  const req = asker.request('떡볶이 있어요?', Array.from({ length: 40 }, (_, i) => `주문 ${i + 1} ` + 'ㄱ'.repeat(300)), '최근 주문');
  const body = req.messages[0].content;
  assert.ok(body.startsWith('목록 「최근 주문」:\n1. 주문 1 '), body.slice(0, 40));
  assert.ok(body.includes('\n30. ') && !body.includes('\n31. '));
  assert.equal(req.output_config.effort, 'low');
});

test('다시 고르면 틀의 모든 칸을 다시 쓴다 — 앞에서 고른 항목의 값이 남지 않는다', () => {
  const spec = listSpec(BRANCHES, () => []);
  const [first, , third] = listRows(spec, spec.rows);
  const one = pickValues(spec, first), two = pickValues(spec, third);
  assert.equal(one.picked_price, '1250000');
  assert.equal(two.picked_price, '', '값이 없는 칸은 빈 값으로 덮어쓴다');
  assert.equal(two.picked_state_label, '확인 중');
  assert.deepEqual(Object.keys(one).sort(), Object.keys(two).sort());
});

test('도구 목록에 칸 no 가 있어도 카드에는 그 칸 값, 고르면 idPath 값(_id) — 옛 항목(no 에 고른 값)도 그대로 읽힌다', () => {
  const cfg = { from: 'var', source: 'orders', fields: [{ key: 'no', label: '주문번호', type: 'text' }, { key: 'name', label: '상품', type: 'text' }], html: '<b>{no}</b> {name}', saveTo: 'order_id', as: 'picked', pick: 'next' };
  const spec = listSpec(cfg, () => []);
  // 등록 도구가 만든 항목 — 칸 값 no 와 고른 값 _id 가 따로 있다(catalog.ts requestTool)
  const [row] = listRows(spec, [{ no: 'A-1001', name: '울 코트', _id: '9f2c' }]);
  assert.equal(row.no, 'A-1001', '카드의 {no} 는 칸 값');
  assert.deepEqual([pickValues(spec, row).order_id, pickValues(spec, row).picked_no, pickValues(spec, row).picked_name], ['9f2c', 'A-1001', '울 코트'], '칸 no 가 있으면 {as}_no 도 칸 값(카드에 보인 값)');
  // 칸에 no 가 없으면 옛 틀의 {no} 자리에 고른 값이 들어간다
  const plain = listSpec({ ...cfg, fields: [cfg.fields[1]], html: '{name} {no}' }, () => []);
  const [p] = listRows(plain, [{ name: '울 코트', _id: '9f2c' }]);
  assert.equal(p.no, '9f2c');
  // 옛 대화 상태의 항목 — 고른 값이 no 에만 있다
  const [old] = listRows(plain, [{ name: '울 코트', no: 'R-2411-0031' }]);
  assert.equal(pickValues(plain, old).order_id, 'R-2411-0031');
  assert.equal(pickValues(plain, { name: '울 코트', no: 'R-1' }).order_id, 'R-1', '그려 둔 옛 행(_id 없음)을 눌러도 no 를 쓴다');
});

test('보여 줄 개수와 고정 접기 — 세로 목록 처음 5개, 가로로 넘기기는 접지 않는다', async () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ name: `지점 ${i + 1}`, price: String(i), state: '01', img: '', url: '' }));
  const vertical = listOf((await talk((await serve(snapWith({ ...BRANCHES, rows, layout: 'vertical', max: 8 }))).app)).view())!;
  assert.equal(vertical.cards.length, 8, '보여 줄 개수 8개 — 「더보기」로도 그 이상은 없다');
  assert.equal(vertical.fold, 5);
  const carousel = listOf((await talk((await serve(snapWith({ ...BRANCHES, rows, layout: 'carousel', max: 0 }))).app)).view())!;
  assert.equal(carousel.cards.length, 20);
  assert.equal(carousel.fold, 0);
});

test('링크 열기 — 기다리지 않고 다음으로, 항목마다 http(s) 링크만(열 수 없으면 빈 값). 고르기 입력은 받지 않는다', async () => {
  const { app } = await serve(snapWith({ ...BRANCHES, pick: 'link', linkField: 'url' }, '링크를 눌러 보세요'));
  const t = await talk(app);
  const list = listOf(t.view())!;
  assert.equal(list.pick, 'link');
  assert.deepEqual(list.links, ['https://example.test/b/1', '', 'https://example.test/b/3', '']);
  assert.equal(t.view().wait, null);
  assert.ok(t.botTexts().includes('링크를 눌러 보세요'), '「다음」 출구로 이어진다');
  await assert.rejects(t.send({ type: 'pick', index: 0 }), /409/);
});

test('보여 주기만 · 말풍선 끄기', async () => {
  const none = await talk((await serve(snapWith({ ...BRANCHES, pick: 'none' }, '안내만 했어요'))).app);
  assert.equal(listOf(none.view())!.pick, 'none');
  assert.ok(none.botTexts().includes('안내만 했어요'));
  assert.equal(listOf(none.view())!.links, undefined);
  const quiet = await talk((await serve(snapWith({ ...BRANCHES, echo: false }))).app);
  const after = await quiet.send({ type: 'pick', index: 1 });
  assert.ok(!after.messages.some((m) => m.type === 'user'), '말풍선을 끄면 고객 말풍선이 남지 않는다(참고 대상과 같게)');
  assert.ok(quiet.botTexts().includes('판교점'));
});

test('비었을 때 · 불러오지 못했을 때 — 문구를 말하고 출구로. 출구가 비어 있어도 고객에게 「도와드리기 어려워요」를 띄우지 않는다', async () => {
  const empty = await talk((await serve(snapWith({ ...BRANCHES, rows: [], emptyText: '지점이 없어요' }))).app);
  assert.deepEqual(empty.botTexts(), ['지점이 없어요', '없어요(0건 출구)']);
  const failing = await talk((await serve(snapWith({ ...BRANCHES, from: 'var', source: 'nothing_here', failText: '불러오지 못했어요({member_no})' }))).app);
  assert.deepEqual(failing.botTexts(), ['불러오지 못했어요(M-1)', '못 불러왔어요(불러오지 못함 출구)']);
  const legacyWay = await talk((await serve(snapWith({ ...BRANCHES, from: 'var', source: 'nothing_here', failExit: false }))).app);
  assert.deepEqual(legacyWay.botTexts(), ['없어요(0건 출구)'], 'failExit 가 거짓이면 옛 동작처럼 「0건」');
  const snap = snapWith({ ...BRANCHES, rows: [], emptyText: '지점이 없어요' });
  (snap.flows[1].graph.edges as unknown[]).splice(5, 1); // 0건 출구를 비운다
  const open = await talk((await serve(snap)).app);
  assert.deepEqual(open.view().messages.map((m) => m.type), ['bot'], open.raw());
});

test('목록 변수(도구 결과) · 새 설정 — 도구 칸에서 항목 값을 채우고, 틀 · 누른 값이 그 이름을 쓴다', async () => {
  const cfg = { from: 'var', source: 'reservations', html: '<div class="r"><b>{branch} {room}</b><small>{when} · {no}</small></div>', css: '', layout: 'vertical', pick: 'next', as: 'picked', echo: true };
  const t = await talk((await serve(snapWith(cfg, '{picked_branch}/{picked_room}/{picked_no}/{picked_status}'))).app);
  const cards = cardTexts(listOf(t.view()));
  assert.equal(cards.length, 2);
  assert.match(cards[0], /^강남점 3번 회의실.+ · R-2411-0031$/);
  await t.send({ type: 'pick', index: 1 });
  assert.ok(t.botTexts().includes('판교점/라운지 B/R-2411-0057/예약 확정'), t.raw());
  const mine = t.view().messages.filter((m) => m.type === 'user').at(-1);
  assert.ok(mine?.type === 'user' && /10:00~11:00$/.test(mine.text), '말풍선은 기본으로 첫 칸(도구 정의의 첫 칸 — 이용일시)');
});

test('옛 설정 — 출구 · 모양 · 동작이 그대로다(고른 번호만 saveTo, 예약 목록 말풍선, 배열이 아니어도 0건)', async () => {
  const legacy = { source: 'reservations', title: '바꿀 예약을 골라 주세요', columns: ['when', 'branch', 'room', 'status'], saveTo: 'selected_reservation_no' };
  assert.deepEqual(listPorts(legacy), ['고름', '0건']);
  assert.deepEqual(listPorts(defaultCfg('list')), ['고름', '0건', '불러오지 못함'], '새 목록 노드는 「불러오지 못함」 출구가 있다');
  assert.deepEqual(listPorts({ ...defaultCfg('list'), from: 'manual' }), ['고름'], '직접 입력은 비거나 불러오지 못할 수 없어 그 출구가 없다');
  assert.deepEqual(listPorts({ ...defaultCfg('list'), from: 'manual', pick: 'link' }), ['다음']);
  const t = await talk((await serve(snapWith(legacy, '{selected_reservation_no}|{picked_no}'))).app);
  const list = listOf(t.view())!;
  assert.equal(list.title, '바꿀 예약을 골라 주세요');
  assert.equal(list.layout, 'vertical');
  assert.match(cardTexts(list)[0], /^\d+\/\d+\(.\) 14:00~16:00 · 강남점회의실 3번 회의실 · 상태 예약 확정$/);
  await t.send({ type: 'pick', index: 0 });
  const mine = t.view().messages.filter((m) => m.type === 'user').at(-1);
  assert.ok(mine?.type === 'user' && /^강남점 3번 회의실 · /.test(mine.text));
  assert.ok(t.botTexts().includes('R-2411-0031|(값 없음)'), '옛 설정은 누른 값 변수를 새로 만들지 않는다');
  const failing = await talk((await serve(snapWith({ ...legacy, source: 'nothing_here' }))).app);
  assert.deepEqual(failing.botTexts(), ['없어요(0건 출구)']);
});

test('옛 대화(그린 결과 없이 받은 항목만 저장된 목록)는 읽을 때 옛 모양으로 그리고, 이어서 고를 수 있다', async () => {
  const legacy = { source: 'reservations', title: '바꿀 예약', columns: ['when', 'branch'], saveTo: 'selected_reservation_no' };
  const { app, store } = await serve(snapWith(legacy, '고른 것: {selected_reservation_no}'));
  const t = await talk(app);
  const record = (await store.session(t.id))!;
  const msg = record.state.msgs.find((m) => m.who === 'list')!;
  // 이 기능 전의 저장 모양으로 되돌린다 — 그린 결과(list) 없이 받은 항목만
  delete msg.list;
  msg.items = (record.state.vars.reservations as Record<string, string>[]);
  await store.saveSession(record);
  const logged = await app.inject({ method: 'GET', url: `/internal/sessions/${t.id}`, headers: { 'x-internal-secret': SECRET } });
  const list = (logged.json().messages as ViewMessage[]).find((m) => m.type === 'list')!;
  assert.ok(list.type === 'list');
  assert.equal(list.title, '바꿀 예약');
  assert.match(cardTexts(list)[1], /^\d+\/\d+\(.\) 10:00~11:00 · 판교점$/);
  await t.send({ type: 'pick', index: 1 });
  assert.ok(t.botTexts().includes('고른 것: R-2411-0057'), t.raw());
});

test('그린 결과를 저장한다 — 나중에 그래프를 고쳐도 대화 기록은 그때 모습 그대로', async () => {
  const { app, put } = await serve(snapWith(BRANCHES));
  const t = await talk(app);
  const before = JSON.stringify(listOf(t.view())!.cards.map((c) => richText(c)));
  // 같은 릴리스를 다른 그래프로 덮어쓴다(대화는 시작할 때의 릴리스에 묶이므로, 그 릴리스 자체를 바꿔 본다)
  await put(snapWith({ ...BRANCHES, html: '<p>바뀐 틀 {name}</p>' }));
  const logged = await app.inject({ method: 'GET', url: `/internal/sessions/${t.id}`, headers: { 'x-internal-secret': SECRET } });
  const list = (logged.json().messages as ViewMessage[]).find((m) => m.type === 'list')!;
  assert.equal(JSON.stringify((list as Extract<ViewMessage, { type: 'list' }>).cards.map((c) => richText(c))), before);
});

test('항목 틀 정리 — 남길 태그 · 속성만, 위험한 태그는 내용째, src 의 {자리}는 항목 값만(전역 변수로 떨어지지 않는다)', () => {
  const tree = parseTemplate('<div class="a {kind}" onclick="x()" style="color:red" id="i"><script>alert(1)</script><a href="javascript:alert(1)">링크 {name}</a><iframe src="https://e.test"></iframe><img src="{pic}" onerror="alert(1)" alt="{name}"><img src="https://cdn.example.test/p/{code}.png"><img src="{evil}"><img src="javascript:alert(1)"><style>body{}</style><!-- 주석 --><b>{name}</b><svg><script>1</script></svg></div>');
  const out = fillTemplate(tree, { kind: 'big hot!', name: '<b>이름</b>', pic: 'https://img.example.test/a.png', code: 'a b/c' }, { evil: 'https://attacker.example.test/x.png', name: '전역' });
  assert.deepEqual(out, [{
    t: 'div', a: { class: 'a big' },
    c: [
      '링크 <b>이름</b>',
      { t: 'img', a: { src: 'https://img.example.test/a.png', alt: '<b>이름</b>' } },
      { t: 'img', a: { src: 'https://cdn.example.test/p/a%20b%2Fc.png', alt: '' } },
      { t: 'img', a: { alt: '' } },
      { t: 'img', a: { alt: '' } },
      { t: 'b', c: ['<b>이름</b>'] },
    ],
  }]);
  assert.deepEqual(fillTemplate(parseTemplate('<p>{nothing}{gv}</p>'), {}, { gv: '전역 값', arr: [1] }), [{ t: 'p', c: ['전역 값'] }], '글자 자리는 항목 값 → 전역 변수 → 빈 값');
});

test('항목 틀의 저장 검사', () => {
  assert.deepEqual(templateErrors('<div class="{a}"><img src="{b}" alt="{c}">{d}</div>'), []);
  const bad = ['<script>x</script>', '<div onclick="x">', '<p style="color:red">', '<img src="javascript:alert(1)">', '<{tag}>', '<div {name}="x">', '<div title="{t}">', '<IFRAME src=x>', '<a href="{u}">'];
  for (const html of bad) assert.ok(templateErrors(html).length > 0, html);
});

test('관리자 CSS 우회 사례 — 주석 사이 · 대소문자 · 공백 · 줄바꿈 · url( 변형 · 겹친 @media · } 로 범위 벗어나기 · < 를 막는다', () => {
  const cases: [string, string][] = [
    ['@im/**/port url(https://e.test/a.css);', '주석 사이에 끼운 @import'],
    ['@IMPORT "https://e.test/a.css";', '대문자 @import'],
    ['@font-face { src: url(https://e.test/f.woff) }', '@font-face'],
    ['.a { background: URL( javascript:alert(1) ) }', '대문자 · 공백 url(javascript:)'],
    ['.a { background: url(\n"http://e.test/x.png"\n) }', '줄바꿈 · http url()'],
    ['.a { background: url(data:image/png;base64,AAAA) }', 'data: url()'],
    ['.a { background: url(//e.test/x.png) }', '스킴 없는 url()'],
    ['.a { background-image: image-set("https://e.test/x.png" 1x) }', 'image-set'],
    ['.a { width: expression(alert(1)) }', 'expression'],
    ['.a { x: e\\78 pression(1) }', '역슬래시 이스케이프'],
    ['.a { color: red } </style><script>alert(1)</script>', '</style'],
    ['.a { content: "<" }', '< 글자'],
    ['.a { color: red } } body { display: none }', '} 로 범위 벗어나기'],
    ['.a { color: red; .b { color: blue } }', 'CSS 중첩'],
    ['@media screen { @media print { .a { color: red } } }', '겹친 @media'],
    ['.lst ~ div { display: none }', '상자의 이웃(~)'],
    ['.lst+p { color: red }', '상자의 이웃(+)'],
    ['+ .a { color: red }', '앞에 붙은 결합자'],
    ['.a { color: red } /* 닫히지 않은 주석', '닫히지 않은 주석'],
    ['body { color: red', '닫히지 않은 덩어리'],
    ['.a { behavior: url(https://e.test/x.htc) }', 'behavior'],
    ['color: red;', '덩어리 밖 문장'],
    ['.lst:not(.a .b) ~ * { display: none }', '가짜 클래스 인자 안의 공백 뒤 이웃(~)'],
    ['.lst:is(.lst, .x .y) + * { color: red }', '가짜 클래스 인자 안의 쉼표 · 공백 뒤 이웃(+)'],
    ['.lst[data-x="a b"]~p { color: red }', '대괄호 안의 공백 뒤 이웃'],
  ];
  for (const [css, why] of cases) assert.ok(cssErrors(css).length > 0, why);
  const fine = '/* 설명 */ .lst { gap: 4px }\n.lst > .item:hover, .item.on { color: #f00; background: url("https://img.example.test/bg.png") }\n@media (max-width: 400px) { .item { font-size: 12px } }\n.a ~ .b { margin: 0 }';
  assert.deepEqual(cssErrors(fine), []);
  // 주석 안에 감춘 덩어리 · 문자열 안의 주석은 걷어 낸 뒤 다시 쓰므로 원문이 그대로 나가지 않는다
  const sneaky = scopeCss('.a { content: "/*"; } body { color: red } .b { content: "*/"; }', 'l1');
  assert.ok(sneaky === null || !/(^|\})\s*body\b/.test(sneaky), String(sneaky));
  assert.equal(scopeCss(fine, 'l2'), '[data-lst="l2"] { gap: 4px }\n[data-lst="l2"] > .item:hover, [data-lst="l2"] .item.on { color: #f00; background: url("https://img.example.test/bg.png") }\n@media (max-width: 400px) {\n[data-lst="l2"] .item { font-size: calc(12px * var(--lst-fs, 1)) }\n}\n[data-lst="l2"] .a ~ .b { margin: 0 }');
  assert.equal(scopeCss('.a { width: expression(1) }', 'l3'), null, '검사에 걸리면 CSS 없이 그린다');
});

test('코드 값 바꾸기 · 금액 형식의 세부 규칙', () => {
  const table = { field: 's', how: 'table' as const, codes: [{ code: '01', label: '구독' }], missing: 'keep' as const, emptyLabel: '미처리', suffix: '' };
  assert.equal(mapValue(table, ' 01 '), '구독', '앞뒤 공백은 무시');
  assert.equal(mapValue(table, '1'), '1', '숫자 1 과 글자 01 은 다른 코드 — 표에 없으면 코드 그대로');
  assert.equal(mapValue({ ...table, missing: 'empty' }, '09'), '');
  assert.equal(mapValue(table, '   '), '미처리');
  assert.equal(amountText('1250000'), '1,250,000');
  assert.equal(amountText('-15000'), '-15,000');
  assert.equal(amountText('+00120'), '120');
  assert.equal(amountText('12000.5'), '12,000.5');
  assert.equal(amountText('1,234,5678'), '12,345,678', '이미 있는 쉼표는 지우고 다시 찍는다');
  assert.equal(amountText('1e6'), null);
  assert.equal(amountText('1000원'), null);
  const amount = { field: 'p', how: 'amount' as const, codes: [], missing: 'keep' as const, emptyLabel: '', suffix: '원' };
  assert.equal(mapValue(amount, '39900'), '39,900원');
  assert.equal(mapValue(amount, '청구 전'), '청구 전', '숫자가 아니면 뒤에 붙일 글자를 붙이지 않는다');
  assert.equal(mapValue(amount, ''), '');
});

test('설정 검사 — 상한 · 이름 규칙 · 링크 · 매핑', () => {
  const clean = { ...BRANCHES, rows: BRANCHES.rows.map((r) => ({ ...r, url: r.url.startsWith('https') ? r.url : '', price: /^\d+$/.test(r.price) ? r.price : '' })) };
  assert.deepEqual(listCfgErrors(clean, '「목록」'), []);
  assert.deepEqual(listCfgErrors({ source: 'x', columns: ['a'] }, '「옛 목록」'), [], '옛 설정은 지금까지의 규칙(rules.ts)만 본다');
  const bad = (patch: Record<string, unknown>) => listCfgErrors({ ...clean, ...patch }, '「목록」');
  assert.ok(bad({ fields: [...BRANCHES.fields, { key: 'Bad-Key', label: 'x', type: 'text' }] }).some((x) => x.includes('Bad-Key')));
  assert.ok(bad({ fields: [...BRANCHES.fields, { key: 'name', label: 'x', type: 'text' }] }).some((x) => x.includes('겹칩니다')));
  assert.ok(bad({ rows: [{ name: 'a', price: '1,000' }] }).some((x) => x.includes('숫자여야')));
  assert.ok(bad({ rows: [{ name: 'a', img: 'javascript:alert(1)' }] }).some((x) => x.includes('http(s) 주소')));
  assert.ok(bad({ rows: Array.from({ length: 21 }, () => ({ name: 'a' })) }).some((x) => x.includes('1~20')));
  assert.ok(bad({ cols: 5 }).length && bad({ max: 21 }).length && bad({ layout: 'circle' }).length);
  assert.ok(bad({ pick: 'link', linkField: '' }).some((x) => x.includes('링크')));
  assert.ok(bad({ as: '9x' }).length && bad({ map: [{ field: 'name', to: 'Bad' }] }).length);
  assert.ok(bad({ maps: [...BRANCHES.maps, { field: 'state', how: 'table', codes: [] }] }).some((x) => x.includes('두 번')));
  assert.ok(bad({ maps: [{ field: 'state', how: 'table', codes: [{ code: '1', label: 'a' }, { code: '1', label: 'b' }] }] }).some((x) => x.includes('두 번 있습니다')));
  assert.ok(bad({ html: '<div onclick="x">{name}</div>' }).length);
  assert.ok(bad({ css: '@import url(https://e.test/a.css);' }).length);
  assert.ok(bad({ title: 'x'.repeat(501) }).length);
});

test('크기 상한 — 그린 카드 24KB · 보관할 행 16KB 를 넘으면 뒤 항목부터 덜어 낸다(그리지 못한 항목은 누를 수 없다)', () => {
  const spec = listSpec({ ...BRANCHES, html: '<p>{name}</p>' }, () => []);
  const rows = listRows(spec, Array.from({ length: 20 }, (_, i) => ({ name: 'x'.repeat(190) + i, price: '1', state: '01', img: 'https://img.example.test/' + 'a'.repeat(1500), url: '' })));
  const drawn = renderList(spec, rows, {}, 'l1');
  assert.ok(drawn.rows.length < 20 && drawn.rows.length > 0, String(drawn.rows.length));
  assert.equal(drawn.cards.length, drawn.rows.length);
  assert.ok(JSON.stringify(drawn.rows).length <= 16 * 1024 + 2);
});

test('대화 하나에 쌓이는 그린 결과는 상한을 넘으면 오래된 목록부터 줄인다(기다리는 목록 · 방금 것은 그대로)', () => {
  const s: Session = newSession('phone', 'live', {});
  const big = { title: '', layout: 'vertical' as const, cols: 2, fold: 5, pick: 'next' as const, css: '', scope: 'l0', cards: [['x'.repeat(30_000)]], names: ['a'], links: [''] };
  for (let i = 0; i < 10; i++) s.msgs.push({ who: 'list', items: [{ no: '1' }], chosen: 0, done: true, list: { ...big, scope: `l${i}` } });
  s.wait = { type: 'list', flow: 'f', node: 'n', m: 9 };
  compactRich(s);
  const kept = s.msgs.filter((m) => !m.list?.compacted);
  assert.ok(JSON.stringify(s.msgs).length < SESSION_RICH_BUDGET + 40_000, String(JSON.stringify(s.msgs).length));
  assert.ok(s.msgs[0].list?.compacted && !s.msgs[9].list?.compacted, '오래된 것부터, 기다리는 목록은 그대로');
  assert.ok(kept.length >= 2);
});

test('미리보기 — 노드 하나를 저장 전 설정으로 그려 본다. 읽기 전용 데모(fetch: false)에서는 이미지 주소를 서명하지 않는다', async () => {
  const { app } = await serve(null);
  const node = { id: 'p', type: 'list', title: '미리보기', cfg: { ...BRANCHES, from: 'var', source: 'items', rows: undefined } };
  const call = (fetch?: boolean) => app.inject({
    method: 'POST', url: '/internal/preview/node', headers: { 'x-internal-secret': SECRET },
    payload: { snapshot: { ...snapWith(BRANCHES), release: undefined }, node, vars: { items: BRANCHES.rows }, ...(fetch === undefined ? {} : { fetch }) },
  });
  const online = await call();
  assert.equal(online.statusCode, 200, online.body);
  const list = (online.json().messages as ViewMessage[]).find((m) => m.type === 'list') as Extract<ViewMessage, { type: 'list' }>;
  assert.equal(list.cards.length, 4);
  assert.match(find(list.cards[0], 'img')[0].a!.src, /^\/runtime\/v1\/media/);
  const offline = await call(false);
  const shown = (offline.json().messages as ViewMessage[]).find((m) => m.type === 'list') as Extract<ViewMessage, { type: 'list' }>;
  assert.equal(find(shown.cards[0], 'img')[0].a!.src, undefined, '로그인하지 않은 방문자가 고른 주소를 서버가 가져오지 않게');
  assert.ok(!shown.css.includes('/runtime/v1/media'));
  assert.equal((await app.inject({ method: 'POST', url: '/internal/preview/node', headers: { 'x-internal-secret': SECRET }, payload: { snapshot: { ...snapWith(BRANCHES), release: undefined }, node: { type: 'message', cfg: {} } } })).statusCode, 422);
});

test('기본 틀 3종은 그 자체로 검사를 통과한다', () => {
  const fields = BRANCHES.fields as { key: string; label: string; type: 'text' | 'number' | 'image' | 'link' }[];
  for (const layout of ['vertical', 'carousel', 'grid'] as const) {
    const { html, css } = defaultTemplate(layout, fields);
    assert.deepEqual([...templateErrors(html), ...cssErrors(css)], [], layout);
    assert.ok(html.includes('{img}') && html.includes('{name}'), layout);
  }
});

test('옛 설정을 같은 모양의 새 설정으로 옮긴 것(관리자 설정 창이 여는 모양)은 검사를 통과한다 — 도구의 no 칸도 항목 값이 된다', () => {
  const legacy = { source: 'reservations', title: '바꿀 예약', columns: ['when', 'branch', 'room', 'status'], saveTo: 'selected_reservation_no' };
  const spec = listSpec(legacy, listColumnsOf);
  assert.ok(spec.fields.some((f) => f.key === 'no'), '예시 도구의 칸에 예약번호(no)가 있다');
  const migrated = { from: 'var', source: spec.source, title: spec.title, fields: spec.fields, layout: 'vertical', cols: 2, max: 0, html: spec.html, css: LEGACY_CSS, emptyText: '', failText: '', failExit: false, pick: 'next', saveTo: spec.saveTo, as: '', map: [], echo: true, echoField: spec.echoField };
  assert.deepEqual(listCfgErrors(migrated, '「예약 내역」'), []);
  assert.deepEqual(listCfgErrors({ ...migrated, fields: [...spec.fields, { key: 'x_label', label: 'x', type: 'text' }] }, '「예약 내역」').length, 1, '_label 로 끝나는 이름은 예약');
});

test('주소 상한은 1,000자 — 그보다 길면 링크 · 이미지로 쓰지 않는다', async () => {
  const { safeLink } = await import('../src/engine/list.ts');
  const base = 'https://a.test/';
  assert.equal(safeLink(base + 'a'.repeat(1000 - base.length)), true);
  assert.equal(safeLink(base + 'a'.repeat(1001 - base.length)), false);
});

test('CSS 의 url (공백) https 도 대신 받기 주소로 바꾼다(검사와 바꾸기가 같은 모양을 본다)', async () => {
  const { setMediaKey } = await import('../src/fetch/media.ts');
  const { signCss } = await import('../src/render/rich.ts');
  setMediaKey('media-key:test');
  assert.match(signCss('.a { background: url (https://img.example.test/a.png) }', false), /url\("\/runtime\/v1\/media\?u=/);
  assert.equal(signCss('.a { background: url(https://img.example.test/a.png) }', true), '.a { background: none }');
});

test('말로 고르기(4-8-a) — 항목 이름 · 순서 말이면 누른 것과 같은 값 · 출구, 말풍선은 다시 남기지 않는다', async () => {
  const after = '{picked_name} · {selected_branch}';
  const byName = await talk((await serve(snapWith(BRANCHES, after))).app);
  await byName.say('판교점이요');
  assert.equal(byName.botTexts().at(-1), '판교점 · 2', byName.raw());
  assert.equal(byName.view().messages.filter((m) => m.type === 'user').length, 1, '고객 말풍선은 친 말 하나뿐');
  assert.equal(listOf(byName.view())!.chosen, 1);
  const byOrder = await talk((await serve(snapWith(BRANCHES, after))).app);
  await byOrder.say('세 번째 거요');
  assert.equal(byOrder.botTexts().at(-1), '성수점 · 3');
  const last = await talk((await serve(snapWith(BRANCHES, after))).app);
  await last.say('마지막 거');
  assert.equal(last.botTexts().at(-1), '을지로점 · 4');
  const out = await talk((await serve(snapWith(BRANCHES, after))).app);
  const v = await out.say('7번');
  assert.equal(out.botTexts().at(-1), '1번부터 4번까지 있어요. 몇 번째를 고르실까요?');
  assert.equal(v.wait?.type, 'list', '그대로 기다린다');
  const many = await talk((await serve(snapWith(BRANCHES, after))).app);
  await many.say('점');
  assert.equal(many.view().wait?.type, 'list', '여러 항목이 맞으면 고르지 않는다');
});

test('말로 고르기 — 항목 값의 일부 낱말 · 다른 글자 칸으로도 맞는 항목이 하나면 고른다', async () => {
  const after = '{picked_name} · {selected_branch}';
  const ELDERS = { ...BRANCHES, fields: [...BRANCHES.fields, { key: 'owner', label: '받는 분', type: 'text' }, { key: 'item', label: '품목', type: 'text' }],
    rows: [
      { name: '주문 1', owner: '김영희 어르신', item: '욕창예방 방석', state: '01' },
      { name: '주문 2', owner: '박철수 어르신', item: '보행 보조기', state: '01' },
      { name: '주문 3', owner: '이순자 어르신', item: '목욕 의자', state: '02' },
    ] };
  const byOwner = await talk((await serve(snapWith(ELDERS, after))).app);
  await byOwner.say('박철수 어르신 거요');
  assert.equal(byOwner.botTexts().at(-1), '주문 2 · 2', byOwner.raw());
  const byItem = await talk((await serve(snapWith(ELDERS, after))).app);
  await byItem.say('방석 건요');
  assert.equal(byItem.botTexts().at(-1), '주문 1 · 1');
  const byLabel = await talk((await serve(snapWith(ELDERS, after))).app);
  await byLabel.say('공사 중인 거');
  assert.equal(byLabel.botTexts().at(-1), '주문 3 · 3', '코드 값을 바꾼 글자로도 견준다');
  const all = await talk((await serve(snapWith(ELDERS, after))).app);
  await all.say('어르신 거요');
  assert.equal(all.view().wait?.type, 'list', '모든 항목에 맞는 낱말로는 고르지 않는다');
  const ask = await talk((await serve(snapWith(ELDERS, after))).app);
  await ask.say('방석 언제 와요?');
  assert.equal(listOf(ask.view())!.chosen, null, '물음꼴은 고르지 않는다');
});

test('말로 고르기 — 이름의 일부(「통닭이요」) · 엔터티 동의어(「테헤란로점」)로도 맞는 항목이 하나면 고른다(시연 요청 17)', async () => {
  const after = '{picked_name} · {selected_branch}';
  const SHOPS = { ...BRANCHES, rows: [{ name: '바삭통닭', state: '01' }, { name: '양념치킨', state: '01' }, { name: '후라이드 세트', state: '01' }] };
  const part = await talk((await serve(snapWith(SHOPS, after))).app);
  await part.say('통닭이요');
  assert.equal(part.botTexts().at(-1), '바삭통닭 · 1', part.raw());
  const josa = await talk((await serve(snapWith(SHOPS, after))).app);
  await josa.say('통닭으로 할게요');
  assert.equal(josa.botTexts().at(-1), '바삭통닭 · 1', josa.raw());
  // 지점 엔터티의 동의어 「테헤란로점」 → 대표값 「강남점」 줄
  const syn = await talk((await serve(snapWith(BRANCHES, after))).app);
  await syn.say('테헤란로점이요');
  assert.equal(syn.botTexts().at(-1), '강남점 · 1', syn.raw());
});

test('말로 고르기 — 같은 이름이 여러 줄이면 까닭을 말하고 눌러 고르게 한다(QA T7)', async () => {
  const after = '{picked_name} · {selected_branch}';
  const TWINS = { ...BRANCHES, fields: [...BRANCHES.fields, { key: 'owner', label: '받는 분', type: 'text' }],
    rows: [
      { name: '주문 1', owner: '오순례 어르신', state: '01' },
      { name: '주문 2', owner: '박철수 어르신', state: '01' },
      { name: '주문 3', owner: '오순례 어르신', state: '02' },
    ] };
  const twins = await talk((await serve(snapWith(TWINS, after))).app);
  await twins.say('오순례 어르신 거요');
  assert.equal(twins.botTexts().at(-1), '말씀하신 「오순례」와 맞는 줄이 2건이에요. 위 목록에서 맞는 줄을 눌러 골라 주세요.', twins.raw());
  assert.equal(twins.view().wait?.type, 'list', '고르지 않고 기다린다');
  // 항목 이름 칸이 같은 두 줄
  const SAME = { ...BRANCHES, rows: [{ name: '판교점', state: '01' }, { name: '판교점', state: '02' }, { name: '성수점', state: '01' }] };
  const same = await talk((await serve(snapWith(SAME, after))).app);
  await same.say('판교점');
  assert.equal(same.botTexts().at(-1), '「판교점」이 목록에 2건 있어요. 위 목록에서 맞는 줄을 눌러 골라 주세요.', same.raw());
  // 목록과 상관없는 낱말이 섞인 말은 그대로 새 문의로 본다
  const other = await talk((await serve(snapWith(TWINS, after))).app);
  await other.say('오순례 환불 규정');
  assert.ok(!other.botTexts().some((x) => x.includes('맞는 줄이')), other.raw());
});

/** 인사 뒤 기다리고, 「지점 보기」 인텐트로 목록 흐름을 시작하는 봇 */
function byIntent(listCfg: Record<string, unknown>): Snapshot {
  const snap = snapWith(listCfg, '{picked_name} · {selected_branch}') as unknown as { flows: { id: string; graph: { nodes: { id: string; cfg: Record<string, unknown> }[]; edges: unknown[] } }[]; intents: unknown[]; intro: { use: boolean } };
  const w = snap.flows.find((f) => f.id === 'f_welcome')!.graph;
  w.nodes = w.nodes.filter((n) => n.id === 'w1'); w.edges = [];
  snap.flows.find((f) => f.id === 'f_list')!.graph.nodes.find((n) => n.id === 'l1')!.cfg.intent = '지점 보기';
  snap.intents = [{ name: '지점 보기', examples: ['지점 보여줘', '지점 목록 보여줘', '지점 알려줘'], slots: [], answer: '' }];
  return snap as unknown as Snapshot;
}

test('시작 말로 미리 고르기 — 시작 말에 든 항목 이름이 하나와 맞으면 묻지 않고 그 항목을 고른다', async () => {
  const pre = await talk((await serve(byIntent(BRANCHES))).app);
  await pre.say('판교점 지점 보여줘');
  assert.deepEqual(pre.botTexts().slice(-2), ['말씀하신 「판교점」을 골랐어요.', '판교점 · 2'], pre.raw());
  assert.equal(listOf(pre.view())!.chosen, 1);
  const none = await talk((await serve(byIntent(BRANCHES))).app);
  await none.say('지점 보여줘');
  assert.equal(none.view().wait?.type, 'list', '이름이 없으면 그대로 고르게 한다');
  const one = await talk((await serve(byIntent({ ...BRANCHES, rows: BRANCHES.rows.slice(1, 2) }))).app);
  await one.say('판교점 지점 보여줘');
  assert.equal(one.view().wait?.type, 'list', '항목이 하나뿐이면 미리 고르지 않는다');
});

/** 주문 두 건이 같은 낱말(「치킨」)을 품는 목록 — 시연 봇 배달 주문 후보와 같은 꼴(고를 이름 · 가게 · 메뉴 낱말) */
const ORDERS = { ...BRANCHES, fields: [...BRANCHES.fields, { key: 'hint', label: '가게 · 메뉴 낱말', type: 'text' }],
  rows: [
    { name: '동네치킨 대명점 · 치킨', hint: '치킨 후라이드 양념 반반 동네치킨', state: '01' },
    { name: '바삭통닭 · 치킨', hint: '치킨 통닭 바삭', state: '02' },
    { name: '한그릇국밥 · 국밥', hint: '국밥 돼지국밥 한그릇 공깃밥', state: '02' },
    { name: '골목분식 · 분식', hint: '분식 떡볶이 순대 튀김 골목', state: '01' },
  ] };

test('시작 말로 미리 고르기 — 맞는 항목이 여럿이면 고르지 않고 후보로 묻는다, 하나면 고른다(시연 버그)', async () => {
  const two = await talk((await serve(byIntent(ORDERS))).app);
  await two.say('치킨 지점 보여줘');
  assert.equal(listOf(two.view())!.chosen, null, two.raw());
  assert.equal(two.view().wait?.type, 'list');
  assert.equal(two.botTexts().at(-1), '말씀하신 「치킨」과 맞는 줄이 2건이에요. 위 목록에서 맞는 줄을 눌러 골라 주세요.', two.raw());
  // 항목 이름이 똑같은 두 줄 — 첫 줄로 고르지 않는다
  const SAME = { ...BRANCHES, rows: [{ name: '판교점', state: '01' }, { name: '판교점', state: '02' }, { name: '성수점', state: '01' }] };
  const twins = await talk((await serve(byIntent(SAME))).app);
  await twins.say('판교점 지점 보여줘');
  assert.equal(listOf(twins.view())!.chosen, null, twins.raw());
  assert.equal(twins.botTexts().at(-1), '「판교점」이 목록에 2건 있어요. 위 목록에서 맞는 줄을 눌러 골라 주세요.', twins.raw());
  const one = await talk((await serve(byIntent(ORDERS))).app);
  await one.say('통닭 지점 보여줘');
  assert.equal(listOf(one.view())!.chosen, 1, one.raw());
  assert.deepEqual(one.botTexts().slice(-2), ['말씀하신 「바삭통닭 · 치킨」을 골랐어요.', '바삭통닭 · 치킨 · 2'], one.raw());
});

test('시작 말로 미리 고르기 — 시나리오를 시작한 인텐트의 낱말(「실적 조회」의 「실적」)로는 줄을 고르지 않는다(시연 요청 24)', async () => {
  const PERF = { ...BRANCHES, rows: [{ name: '매체A · 실적 누락', state: '01' }, { name: '매체B · 정상', state: '01' }, { name: '매체C · 정상', state: '02' }] };
  const perf = () => {
    const snap = byIntent(PERF) as unknown as { intents: unknown[] };
    snap.intents = [{ name: '지점 보기', examples: ['실적 조회', '실적 조회해 주세요', '실적 보여줘'], slots: [], answer: '' }];
    return snap as unknown as Snapshot;
  };
  const general = await talk((await serve(perf())).app);
  await general.say('실적 조회해 주세요');
  assert.equal(general.view().wait?.type, 'list', general.raw());
  assert.equal(listOf(general.view())!.chosen, null);
  assert.ok(!general.botTexts().some((t) => t.includes('맞는 줄')), general.raw());
  // 인텐트에 없는 낱말(「매체B」)은 그대로 미리 고른다
  const named = await talk((await serve(perf())).app);
  await named.say('매체B 실적 조회');
  assert.equal(listOf(named.view())!.chosen, 1, named.raw());
});

test('시작 말로 미리 고르기 — 예문 한두 개에만 든 낱말(「구글」)은 빼지 않고 줄을 고른다(시연 요청 24 회귀)', async () => {
  const CAMP = { ...BRANCHES, rows: [{ name: '메타 리타게팅', state: '01' }, { name: '구글 UAC 앱 설치', state: '01' }, { name: '네이버 검색', state: '02' }] };
  const camp = () => {
    const snap = byIntent(CAMP) as unknown as { intents: unknown[] };
    snap.intents = [{ name: '지점 보기', examples: ['구글 앱 설치 캠페인 현황 알려줘', '메타 캠페인 현황 알려줘', '캠페인 현황 보여줘', '캠페인 성과 알려줘'], slots: [], answer: '' }];
    return snap as unknown as Snapshot;
  };
  const t = await talk((await serve(camp())).app);
  await t.say('구글 앱 설치 캠페인 현황 알려줘');
  assert.equal(listOf(t.view())!.chosen, 1, t.raw());
  const general = await talk((await serve(camp())).app);
  await general.say('캠페인 현황 알려줘');
  assert.equal(listOf(general.view())!.chosen, null, general.raw());
});

/** 담당 브랜드 목록(재고 봇과 같은 꼴) — 브랜드 엔터티에는 목록에 없는 「클린하우스」도 있다. withElse 면 목록에 「그 외」 출구를 켜고 이어 둔다 */
function brands(withElse: boolean): Snapshot {
  const BRANDS = { ...BRANCHES, rows: [{ name: '브릭월드', state: '01' }, { name: '바른식품', state: '01' }], ...(withElse ? { elseExit: true } : {}) };
  const snap = snapWith(BRANDS) as unknown as { entities: unknown[]; flows: { id: string; graph: { nodes: unknown[]; edges: unknown[] } }[] };
  snap.entities = [...snap.entities, { id: 'brand_e', name: '브랜드', desc: '', type: 'list', pattern: '', values: [{ value: '브릭월드', synonyms: ['완구'] }, { value: '바른식품', synonyms: [] }, { value: '클린하우스', synonyms: ['세제'] }] }];
  if (withElse) {
    const g = snap.flows.find((f) => f.id === 'f_list')!.graph;
    g.nodes.push({ id: 'l9', type: 'message', title: '담당 밖', cfg: { text: '담당 밖 브랜드예요. 담당자에게 넘길게요.' } });
    g.edges.push(e('le10', 'l4', '그 외', 'l9'), e('le11', 'l9', '다음', 'l8'));
  }
  return snap as unknown as Snapshot;
}

test('목록 대기 — 목록에 이은 엔터티의 다른 값(담당 밖 브랜드)은 「그 외」 출구로, 출구가 없으면 지금처럼(QA 18)', async () => {
  assert.deepEqual(listPorts({ ...BRANCHES, html: '', elseExit: true }), ['고름', '그 외']);
  assert.deepEqual(listPorts({ ...BRANCHES, html: '', from: 'var', failExit: false, elseExit: true, pick: 'link' }), ['다음', '0건'], '고르지 않는 목록은 그 외 출구가 없다');
  assert.deepEqual(listPorts({ ...BRANCHES, html: '', elseExit: true, leaveExit: true }), ['고름', '그 외', '그만둠']);
  assert.deepEqual(listPorts({ ...BRANCHES, html: '', from: 'var', failExit: false, leaveExit: true }), ['고름', '0건', '그만둠']);
  assert.deepEqual(listPorts({ ...BRANCHES, html: '', from: 'var', failExit: false, leaveExit: true, pick: 'link' }), ['다음', '0건'], '고르지 않는 목록은 그만둠 출구가 없다');
  assert.deepEqual(listPorts({ ...BRANCHES, html: undefined, leaveExit: true }), ['고름', '0건'], '옛 목록은 그만둠 출구가 없다');
  const out = await talk((await serve(brands(true))).app);
  await out.say('클린하우스요');
  assert.equal(out.botTexts().at(-1), '담당 밖 브랜드예요. 담당자에게 넘길게요.', out.raw());
  assert.notEqual(out.view().wait?.type, 'list');
  // 목록에 있는 값은 그대로 고른다
  const inside = await talk((await serve(brands(true))).app);
  await inside.say('완구요');
  assert.equal(inside.botTexts().at(-1), '브릭월드', inside.raw());
  // 물음꼴은 그 외로 보내지 않는다
  const ask = await talk((await serve(brands(true))).app);
  await ask.say('클린하우스는 왜 없어요?');
  assert.ok(!ask.botTexts().includes('담당 밖 브랜드예요. 담당자에게 넘길게요.'), ask.raw());
  // 출구가 없으면 지금 동작 — 그 외로 가지 않고 목록을 기다린다
  const none = await talk((await serve(brands(false))).app);
  await none.say('클린하우스요');
  assert.equal(none.view().wait?.type, 'list', none.raw());
});

/**
 * 시연 봇 배달과 같은 꼴 — 처음 말을 기억(q0 = {sys_utterance}) → 폼 → 예약 조회(입력 회원번호 = keyVar) → 목록.
 * keyVar 가 q0 이면 조회가 처음 말로 좁힌 결과다
 */
function viaForm(keyVar: string): Snapshot {
  const snap = byIntent({ from: 'var', source: 'reservations', fields: [{ key: 'branch', label: '지점', type: 'text' }, { key: 'room', label: '방', type: 'text' }], html: '<b>{branch}</b> {room}', pick: 'next', as: 'picked', echoField: 'branch', failExit: true }) as unknown as { flows: { id: string; graph: { nodes: { id: string; type: string; title: string; cfg: Record<string, unknown> }[]; edges: unknown[] } }[] };
  const g = snap.flows.find((f) => f.id === 'f_list')!.graph;
  g.nodes.find((n) => n.id === 'l2')!.cfg = { key: 'q0', value: '{sys_utterance}' };
  g.nodes.find((n) => n.id === 'l3')!.cfg = { part: 'reservation_list', inputs: { 회원번호: keyVar } };
  g.nodes.push({ id: 'lf', type: 'form', title: '확인', cfg: { title: '확인', desc: '', fields: [{ key: 'memo', label: '메모', type: 'text', required: false }] } });
  g.edges = (g.edges as { id: string; from: string; port: string; to: string }[]).filter((x) => x.id !== 'le2');
  g.edges.push(e('lf1', 'l2', '다음', 'lf'), e('lf2', 'lf', '완료', 'l3'), e('lf3', 'lf', '나가기', 'l8'));
  return snap as unknown as Snapshot;
}

test('시작 말로 미리 고르기 — 처음 말로 좁힌 조회의 목록은 폼을 거쳐도 다시 고르지 않는다(시연 버그)', async () => {
  const narrowed = await talk((await serve(viaForm('q0'))).app);
  await narrowed.say('강남점 지점 보여줘');
  assert.ok(narrowed.view().messages.some((m) => m.type === 'form'), narrowed.raw());
  await narrowed.send({ type: 'form', values: { memo: '' } });
  assert.equal(listOf(narrowed.view())?.chosen, null, narrowed.raw());
  assert.equal(narrowed.view().wait?.type, 'list');
  assert.ok(!narrowed.botTexts().some((x) => x.includes('골랐어요')), narrowed.raw());
  // 처음 말을 쓰지 않은 조회는 지금처럼 미리 고른다
  const plain = await talk((await serve(viaForm('member_no'))).app);
  await plain.say('강남점 지점 보여줘');
  await plain.send({ type: 'form', values: { memo: '' } });
  assert.equal(listOf(plain.view())?.chosen, 0, plain.raw());
  assert.ok(plain.botTexts().includes('말씀하신 「강남점」을 골랐어요.'), plain.raw());
});

test('말로 고르기 — 누르지 않는 목록은 순서 말을 쓰지 않는다', async () => {
  const t = await talk((await serve(snapWith({ ...BRANCHES, pick: 'link' }, '다음'))).app);
  await t.say('첫 번째');
  assert.ok(!t.botTexts().includes('강남점 · 1'));
});
