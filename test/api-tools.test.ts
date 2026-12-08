// 관리자가 등록한 API 도구와 링크 버튼 — 등록 정의대로 실제 API 를 부르고, 목록 → 상세 → 링크로 이어지는지 본다(상품 조회 예).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SECRET, cardTexts, fixture, serve, talk } from './helpers.ts';
import { setToolHosts } from '../src/engine/context.ts';
import { setPrivateHosts } from '../src/fetch/safe-fetch.ts';
import { sealToolSecret, setToolSecretKey } from '../src/engine/tool-secret.ts';
import { MemoryStore } from '../src/store/memory.ts';

let api: Server;
let down = false;
let lastQuery = '';
let lastKey: string | undefined;
let many = false;
const ITEMS = [
  { no: '101', name: '울 코트 01', price: 'KRW 500,000', stock: '구매 가능', category: '아우터' },
  { no: '102', name: '울 코트 02', price: 'KRW 520,000', stock: '품절', category: '아우터' },
];

before(async () => {
  api = createServer((req, res) => {
    if (down) { res.writeHead(500).end(); return; }
    const url = new URL(req.url ?? '/', 'http://x');
    const json = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (url.pathname === '/products') {
      const q = url.searchParams.get('q') ?? '';
      lastQuery = q;
      lastKey = req.headers['x-api-key'] as string | undefined;
      if (many) return json(200, { items: Array.from({ length: 25 }, (_, i) => ({ no: String(200 + i), name: 'x'.repeat(1000), price: i === 0 ? 'https://img.example.test/' + 'a'.repeat(900) : i === 1 ? 'https://img.example.test/' + 'a'.repeat(1100) : '1', stock: '구매 가능', category: '기타', extra: 'y' })), total: 25 });
      if (url.searchParams.get('q') === '돌아가기') { res.writeHead(302, { location: `http://localhost:${(api.address() as AddressInfo).port}/products?q=${encodeURIComponent('코트')}` }).end(); return; }
      if (url.searchParams.get('q') === '큰응답') return json(200, { items: [{ no: '1', name: 'z'.repeat(1100 * 1024) }], total: 1 });
      if (url.searchParams.get('q') === '웹페이지') { res.writeHead(200, { 'content-type': 'text/html' }).end('<p>hi</p>'); return; }
      const items = q.includes('코트') ? ITEMS : [];
      return json(200, { items, total: items.length });
    }
    if (url.pathname === '/products/101') return json(200, { ...ITEMS[0], material: '모 100', info: '레귤러 핏', care: '드라이클리닝', url: 'https://shop.example.test/products/101' });
    json(404, { error: 'not found' });
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});
after(() => { api.close(); });
let base = '';
// serve() 가 buildApp 에서 빈 목록으로 정하므로 그 뒤에 넣는다. 시험 API 는 127.0.0.1(루프백)이라 사설 주소 허용에도 넣어야 부른다
const allowLocal = () => { setToolHosts(['127.0.0.1']); setPrivateHosts(['127.0.0.1']); };

/** 시작 인사 → [상품 찾기] → 검색어 폼 → 검색 → 목록 → 상세 → 링크 버튼 */
function productSnapshot() {
  const snap = fixture();
  const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
  const welcome = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'w1', type: 'start', title: '대화 시작', cfg: { event: '대화방이 열릴 때' } },
        { id: 'w2', type: 'choice', title: '메뉴', cfg: { text: '무엇을 도와드릴까요?', options: [{ label: '상품 찾기' }], saveTo: 'menu' } },
        { id: 'w3', type: 'jump', title: '상품 찾기로', cfg: { flow: 'f_product' } },
      ],
      edges: [e('we1', 'w1', '다음', 'w2'), e('we2', 'w2', '상품 찾기', 'w3')],
    },
  };
  const product = {
    id: 'f_product', name: '상품 찾기', kind: '일반', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'p1', type: 'start', title: '시작', cfg: { intent: '' } },
        { id: 'p2', type: 'form', title: '상품 찾기', cfg: { title: '상품 찾기', desc: '찾을 상품을 적어 주세요', fields: [{ key: 'product_query', label: '검색어', type: 'text', required: true, visible: null }] } },
        { id: 'p3', type: 'tool', title: '상품 검색', cfg: { part: 'shop_search', inputs: { 검색어: 'product_query' } } },
        { id: 'p4', type: 'list', title: '찾은 상품', cfg: { source: 'products', title: '찾은 상품', columns: ['name', 'price', 'stock'], saveTo: 'selected_product_no' } },
        { id: 'p5', type: 'tool', title: '상품 상세', cfg: { part: 'shop_detail', inputs: { 상품번호: 'selected_product_no' } } },
        { id: 'p6', type: 'message', title: '상세', cfg: { text: '{product_name} · {product_price}\n소재: {product_material}', links: [{ label: '상품 페이지로 이동', url: '{product_url}' }] } },
        { id: 'p7', type: 'message', title: '없음', cfg: { text: '「{product_query}」에 맞는 상품을 찾지 못했어요.' } },
        { id: 'p8', type: 'message', title: '오류', cfg: { text: '지금 상품 정보를 불러오지 못했어요.' } },
        { id: 'p9', type: 'end', title: '끝', cfg: { text: '' } },
      ],
      edges: [
        e('pe1', 'p1', '다음', 'p2'), e('pe2', 'p2', '완료', 'p3'), e('pe3', 'p3', '성공', 'p4'), e('pe4', 'p3', '대상 없음', 'p7'), e('pe5', 'p3', '시스템 오류', 'p8'),
        e('pe6', 'p4', '고름', 'p5'), e('pe7', 'p5', '성공', 'p6'), e('pe8', 'p6', '다음', 'p9'), e('pe9', 'p7', '다음', 'p9'), e('pe10', 'p8', '다음', 'p9'),
      ],
    },
  };
  const tools = [
    {
      id: 'shop_search', name: '상품 검색', desc: '', method: 'GET', url: `${base}/products?q={검색어}&limit=5`, inputs: [{ label: '검색어', req: true }],
      outputs: [
        { key: 'products', label: '상품 목록', type: 'list', path: 'items', idPath: 'no', columns: [{ key: 'name', label: '상품명' }, { key: 'price', label: '가격' }, { key: 'stock', label: '재고' }] },
        { key: 'product_count', label: '찾은 수', type: 'number', path: 'total' },
      ],
    },
    {
      id: 'shop_detail', name: '상품 상세', desc: '', method: 'GET', url: `${base}/products/{상품번호}`, inputs: [{ label: '상품번호', req: true }],
      outputs: ['name', 'price', 'stock', 'material', 'url'].map((k) => ({ key: `product_${k}`, label: k, type: 'text', path: k })),
    },
  ];
  // 인트로를 끄면 대화가 「시작 인사」 흐름부터 돈다(인트로 · 인텐트로 들어오는 길은 기존 테스트가 본다)
  return { ...snap, intro: { ...snap.intro, use: false }, flows: [welcome, product], tools } as unknown as ReturnType<typeof fixture>;
}

async function openSearch() {
  const { app } = await serve(productSnapshot());
  allowLocal();
  const t = await talk(app);
  await t.choose('상품 찾기');
  return t;
}

test('검색어 → 상품 목록(API 결과) → 고르면 상세와 링크 버튼', async () => {
  const t = await openSearch();
  const listed = await t.send({ type: 'form', values: { product_query: '코트' } });
  const list = listed.messages.at(-1)!;
  assert.equal(list.type, 'list');
  assert.ok(list.type === 'list');
  // 옛 설정(칸 고르기)은 옛 모양 그대로 — 앞 두 칸을 「 · 」로 이어 굵게, 나머지는 「이름 값」
  assert.deepEqual(cardTexts(list), ['울 코트 01 · KRW 500,000재고 구매 가능', '울 코트 02 · KRW 520,000재고 품절']);
  assert.ok(!('items' in list) && !('columns' in list), '원래 항목 값은 응답에 싣지 않는다');

  const picked = await t.send({ type: 'pick', index: 0 });
  const mine = picked.messages.filter((m) => m.type === 'user').at(-1);
  assert.ok(mine && 'text' in mine && mine.text === '울 코트 01', '고른 상품 이름이 내 말풍선으로 남는다');
  const detail = picked.messages.filter((m) => m.type === 'bot').at(-1)!;
  assert.ok(detail.type === 'bot');
  assert.match(detail.text, /울 코트 01 · KRW 500,000/);
  assert.match(detail.text, /소재: 모 100/);
  assert.deepEqual(detail.links, [{ label: '상품 페이지로 이동', url: 'https://shop.example.test/products/101' }]);
});

test('0건이면 「대상 없음」 출구로 간다', async () => {
  const t = await openSearch();
  const view = await t.send({ type: 'form', values: { product_query: '수영복' } });
  assert.ok(t.botTexts().some((x) => x.includes('「수영복」에 맞는 상품을 찾지 못했어요')), t.raw());
  assert.ok(!view.messages.some((m) => m.type === 'list'));
});

test('API 가 실패하면 「시스템 오류」 출구로 간다', async () => {
  const t = await openSearch();
  down = true;
  try {
    await t.send({ type: 'form', values: { product_query: '코트' } });
  } finally { down = false; }
  assert.ok(t.botTexts().some((x) => x.includes('불러오지 못했어요')), t.raw());
});

test('링크 주소가 비거나 http(s)가 아니면 버튼을 빼고 말만 한다', async () => {
  const snap = productSnapshot();
  const node = (snap.flows[1] as unknown as { graph: { nodes: { id: string; cfg: Record<string, unknown> }[] } }).graph.nodes.find((n) => n.id === 'p6')!;
  node.cfg.links = [{ label: '열기', url: '{nothing}' }, { label: '스크립트', url: 'javascript:alert(1)' }, { label: '따옴표', url: 'https://e.test/"onmouseover=x' }, { label: '긴 주소', url: 'https://e.test/' + 'a'.repeat(2100) }];
  const { app } = await serve(snap);
  allowLocal();
  const t = await talk(app);
  await t.choose('상품 찾기');
  await t.send({ type: 'form', values: { product_query: '코트' } });
  const picked = await t.send({ type: 'pick', index: 0 });
  const detail = picked.messages.filter((m) => m.type === 'bot').at(-1)!;
  assert.ok(detail.type === 'bot' && detail.links === undefined);
});

test('검색어의 개인정보는 가려서 보내고, 받은 목록은 20개 · 정한 칸 · 값 500자(주소는 자르지 않고 1,000자 넘으면 빈 값)까지만 남긴다', async () => {
  const t = await openSearch();
  await t.send({ type: 'form', values: { product_query: '코트 010-1234-5678 a@b.co' } });
  assert.ok(!lastQuery.includes('010-1234-5678') && !lastQuery.includes('a@b.co'), lastQuery);
  assert.ok(lastQuery.includes('코트'));
  many = true;
  try {
    const t2 = await openSearch();
    const view = await t2.send({ type: 'form', values: { product_query: '아무거나' } });
    const list = view.messages.at(-1)!;
    assert.ok(list.type === 'list');
    const cards = cardTexts(list);
    assert.equal(cards.length, 20, '목록 노드가 보여 줄 수 있는 20개까지');
    assert.ok(cards.every((text) => text.startsWith('x'.repeat(500) + ' · ') && !text.includes('x'.repeat(501))), '값은 500자까지');
    assert.ok(cards[0].includes('https://img.example.test/' + 'a'.repeat(900) + '재고'), '주소는 500자에서 자르지 않는다');
    assert.ok(cards[1].startsWith('x'.repeat(500) + ' · 재고'), '1,000자를 넘는 주소는 깨진 주소로 두지 않고 빈 값');
    assert.ok(cards.every((text) => !text.includes('y')), '도구 정의에 없는 칸(extra)은 남기지 않는다');
  } finally { many = false; }
});

test('리다이렉트가 허용 호스트 밖으로 가면 따라가지 않고 「시스템 오류」(까닭은 실행 기록에만)', async () => {
  const t = await openSearch();
  lastQuery = '';
  await t.send({ type: 'form', values: { product_query: '돌아가기' } });
  assert.equal(lastQuery, '돌아가기', '첫 주소만 부르고 localhost 로 리다이렉트한 곳은 부르지 않는다');
  assert.ok(t.botTexts().some((x) => x.includes('불러오지 못했어요')), t.raw());
});

test('1MB 를 넘는 응답 · JSON 이 아닌 응답은 「시스템 오류」', async () => {
  for (const q of ['큰응답', '웹페이지']) {
    const t = await openSearch();
    await t.send({ type: 'form', values: { product_query: q } });
    assert.ok(t.botTexts().some((x) => x.includes('불러오지 못했어요')), `${q}: ${t.raw()}`);
  }
});

test('허용 호스트라도 사설 주소로 풀리면 FETCH_PRIVATE_HOSTS 에 있어야 부른다', async () => {
  const { app } = await serve(productSnapshot());
  setToolHosts(['127.0.0.1']); // 사설 주소 허용은 비어 있다
  const t = await talk(app);
  await t.choose('상품 찾기');
  lastQuery = '';
  await t.send({ type: 'form', values: { product_query: '코트' } });
  assert.equal(lastQuery, '', '부르지 않아야 한다');
  assert.ok(t.botTexts().some((x) => x.includes('불러오지 못했어요')), t.raw());
});

test('허용 호스트(TOOL_ALLOWED_HOSTS)에 없으면 부르지 않고 「시스템 오류」', async () => {
  const { app } = await serve(productSnapshot()); // 허용 호스트 없음
  const t = await talk(app);
  await t.choose('상품 찾기');
  lastQuery = '';
  await t.send({ type: 'form', values: { product_query: '코트' } });
  assert.equal(lastQuery, '', '부르지 않아야 한다');
  assert.ok(t.botTexts().some((x) => x.includes('불러오지 못했어요')), t.raw());
});

test('도구 시험 호출(/internal/preview/tool) — 저장된 도구를 시험 값으로 부르고 결과 갈래 · 변수를 돌려준다. 필수 입력이 비면 422', async () => {
  const { app } = await serve(null);
  allowLocal();
  const snapshot = { ...productSnapshot(), release: undefined };
  const call = (body: object) => app.inject({ method: 'POST', url: '/internal/preview/tool', headers: { 'x-internal-secret': SECRET }, payload: { snapshot, ...body } });
  const ok = await call({ tool: 'shop_search', inputs: { 검색어: '코트 010-1234-5678' } });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().result, '성공');
  assert.equal((ok.json().vars.products as unknown[]).length, 2);
  assert.ok(!lastQuery.includes('010-1234-5678'), '시험 값도 개인정보를 가려서 보낸다');
  assert.equal((await call({ tool: 'shop_search', inputs: {} })).statusCode, 422);
  assert.equal((await call({ tool: 'member_find', inputs: {} })).statusCode, 422, '예시 도구(정해 둔 값)는 시험 호출하지 않는다');
});

test('도구 입력 — 긴 숫자 ID 는 사업자등록번호 · 휴대폰 번호로 가리지 않는다', async () => {
  const t = await openSearch();
  lastQuery = '';
  await t.send({ type: 'form', values: { product_query: '코트 2026120300101 01012345678901' } });
  assert.equal(lastQuery, '코트 2026120300101 01012345678901');
  lastQuery = '';
  const alpha = await openSearch();
  await alpha.send({ type: 'form', values: { product_query: '코트 M2612070001' } });
  assert.equal(lastQuery, '코트 M2612070001', '영문 앞글자 + 숫자 주문번호도 가리지 않는다');
  lastQuery = '';
  const again = await openSearch();
  await again.send({ type: 'form', values: { product_query: '코트 123-45-67890' } });
  assert.equal(lastQuery, '코트 123-45-*****', '10자리 사업자등록번호는 그대로 가린다(말풍선과 같은 가린 모양)');
});

test('도구 입력 — 값 넣기 노드로 옮긴 빈 변수는 「(값 없음)」이 아니라 빈 글자로 간다', async () => {
  const snap = productSnapshot();
  const g = (snap.flows as unknown as { id: string; graph: { nodes: unknown[]; edges: { id: string; from: string; port: string; to: string }[] } }[]).find((f) => f.id === 'f_product')!.graph;
  g.nodes.push({ id: 'px', type: 'set', title: '조건 남기기', cfg: { key: 'q_copy', value: '{no_such_var}' } });
  (g.nodes as { id: string; cfg: { inputs?: Record<string, string> } }[]).find((n) => n.id === 'p3')!.cfg.inputs = { 검색어: 'q_copy' };
  g.edges = g.edges.map((x) => (x.id === 'pe2' ? { ...x, to: 'px' } : x)).concat({ id: 'pex', from: 'px', port: '다음', to: 'p3' });
  const { app } = await serve(snap);
  allowLocal();
  const t = await talk(app);
  await t.choose('상품 찾기');
  lastQuery = 'x';
  await t.send({ type: 'form', values: { product_query: '코트' } });
  assert.equal(lastQuery, '');
});

test('요청 헤더 — 잠근 값을 부를 때 풀어 싣고, 풀지 못하면 「시스템 오류」(시연 요청 15)', async () => {
  setToolSecretKey(SECRET);
  const withKey = (secret: string) => {
    const snap = productSnapshot() as unknown as { tools: { headers?: unknown }[] };
    snap.tools[0].headers = [{ name: 'X-Api-Key', secret }];
    return snap as unknown as ReturnType<typeof fixture>;
  };
  const open = async (secret: string) => { const { app } = await serve(withKey(secret)); allowLocal(); const t = await talk(app); await t.choose('상품 찾기'); return t; };
  // 예시 값 — 실제 키가 아니다
  const t = await open(sealToolSecret('example-key-123'));
  lastKey = undefined;
  await t.send({ type: 'form', values: { product_query: '코트' } });
  assert.equal(lastKey, 'example-key-123');
  const broken = await open('v1.broken');
  lastQuery = '';
  const out = await broken.send({ type: 'form', values: { product_query: '코트' } });
  assert.equal(lastQuery, '', '풀지 못하면 부르지 않는다');
  assert.equal(out.messages.filter((m) => m.type === 'bot').at(-1)!.type === 'bot' && (out.messages.filter((m) => m.type === 'bot').at(-1) as { text: string }).text, '지금 상품 정보를 불러오지 못했어요.');
});

// F-4d ④ — 마지막 말 · 고객 말풍선의 휴대폰 · 사업자등록번호 · 이메일은 가려서 저장하되, 같은 턴의 조건 · 도구는 지금처럼 원문을 읽는다
test('말 가림 — 같은 턴 조건은 sys_utterance 원문을 읽고 도구 입력은 전과 같으며, 저장된 대화 상태 · 말풍선에는 가린 모양만 남는다(F-4d)', async () => {
  const snap = productSnapshot() as unknown as { flows: unknown[]; intents: unknown[] };
  const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
  snap.flows = [...snap.flows, {
    id: 'f_ask', name: '상품 문의', kind: '일반', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'q0', type: 'start', title: '시작', cfg: { intent: '상품 문의' } },
        { id: 'qc', type: 'condition', title: '번호', cfg: { branches: [{ name: '원문', rows: [{ target: 'sys_utterance', op: 'contains', value: '1234-5678' }] }] } },
        { id: 'qm', type: 'message', title: '원문', cfg: { text: '같은 턴은 원문' } },
        { id: 'q1', type: 'tool', title: '상품 검색', cfg: { part: 'shop_search', inputs: { 검색어: 'sys_utterance' } } }, { id: 'q9', type: 'end', title: '끝', cfg: { text: '' } }],
      edges: [e('qe0', 'q0', '다음', 'qc'), e('qc1', 'qc', '원문', 'qm'), e('qc2', 'qc', '그 외', 'q1'), e('qm1', 'qm', '다음', 'q1'), e('qe2', 'q1', '성공', 'q9'), e('qe3', 'q1', '대상 없음', 'q9'), e('qe4', 'q1', '시스템 오류', 'q9')],
    },
  }];
  snap.intents = [{ name: '상품 문의', examples: ['코트 상품 문의', '코트 문의할게요'], slots: [], answer: '' }];
  const store = new MemoryStore();
  const { app } = await serve(snap as unknown as ReturnType<typeof fixture>, store);
  allowLocal();
  const t = await talk(app);
  await t.say('코트 상품 문의 010-1234-5678 a.b@example.test');
  assert.ok(t.botTexts().includes('같은 턴은 원문'), t.raw());
  assert.equal(lastQuery, '코트 상품 문의 010-****-5678 *.*@*******.test', '도구 노드 입력은 전처럼 바깥으로 보내기 전에 가린다(말풍선과 같은 가린 모양, F-4i)');
  const state = (await store.session(t.id))!.state;
  const saved = JSON.stringify({ vars: state.vars, msgs: state.msgs });
  assert.ok(!saved.includes('1234-5678') && !saved.includes('a.b@example'), saved.slice(0, 400));
  assert.ok(String(state.vars.sys_utterance).includes('010-****-5678'));
  const bubble = t.view().messages.findLast((m) => m.type === 'user') as { text: string };
  assert.ok(bubble.text.includes('010-****-5678') && !bubble.text.includes('1234-5678'), bubble.text);
});

// F-4g — 봇 말풍선이 마지막 말을 보여 줘도, 같은 턴의 조건 · 도구가 받는 값은 전과 같다
test('봇 말풍선이 마지막 말을 보여 주는 턴 — 조건은 원문을 읽고 도구 입력은 전과 같으며, 말풍선에는 가린 모양만 남는다(F-4g)', async () => {
  const snap = productSnapshot() as unknown as { flows: unknown[]; intents: unknown[] };
  const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
  snap.flows = [...snap.flows, {
    id: 'f_ask', name: '상품 문의', kind: '일반', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'q0', type: 'start', title: '시작', cfg: { intent: '상품 문의' } },
        { id: 'qc', type: 'condition', title: '번호', cfg: { branches: [{ name: '원문', rows: [{ target: 'sys_utterance', op: 'contains', value: '1234-5678' }] }] } },
        { id: 'qm', type: 'message', title: '원문', cfg: { text: '같은 턴은 원문 · 받은 말: {sys_utterance}' } },
        { id: 'q1', type: 'tool', title: '상품 검색', cfg: { part: 'shop_search', inputs: { 검색어: 'sys_utterance' } } }, { id: 'q9', type: 'end', title: '끝', cfg: { text: '' } }],
      edges: [e('qe0', 'q0', '다음', 'qc'), e('qc1', 'qc', '원문', 'qm'), e('qc2', 'qc', '그 외', 'q1'), e('qm1', 'qm', '다음', 'q1'), e('qe2', 'q1', '성공', 'q9'), e('qe3', 'q1', '대상 없음', 'q9'), e('qe4', 'q1', '시스템 오류', 'q9')],
    },
  }];
  snap.intents = [{ name: '상품 문의', examples: ['코트 상품 문의', '코트 문의할게요'], slots: [], answer: '' }];
  const store = new MemoryStore();
  const { app } = await serve(snap as unknown as ReturnType<typeof fixture>, store);
  allowLocal();
  const t = await talk(app);
  await t.say('코트 상품 문의 010-1234-5678 a.b@example.test');
  assert.ok(t.botTexts().includes('같은 턴은 원문 · 받은 말: 코트 상품 문의 010-****-5678 *.*@*******.test'), t.raw());
  assert.equal(lastQuery, '코트 상품 문의 010-****-5678 *.*@*******.test', '도구 노드 입력은 전처럼 바깥으로 보내기 전에 가린다(말풍선과 같은 가린 모양, F-4i)');
  const state = (await store.session(t.id))!.state;
  const saved = JSON.stringify({ vars: state.vars, msgs: state.msgs });
  assert.ok(!saved.includes('1234-5678') && !saved.includes('a.b@example'), saved.slice(0, 400));
  assert.ok(String(state.vars.sys_utterance).includes('010-****-5678'));
  const bubble = t.view().messages.findLast((m) => m.type === 'user') as { text: string };
  assert.ok(bubble.text.includes('010-****-5678') && !bubble.text.includes('1234-5678'), bubble.text);
});
