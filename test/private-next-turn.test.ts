// F-4h — 값 설정 노드가 마지막 말({sys_utterance})을 담은 뒤, 다음 턴의 폼 선택지 · 제출 시 검증 · 목록이 그 변수를 읽을 때
// 「원본 보내기」를 켠 도구는 고객이 말한 번호 원문을 받는다. 대화 상태 · 화면에는 가린 모양만 남는다(F-4e · F-4g 원칙 그대로).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openPrivate, sealPrivate, setHashKey, setToolHosts } from '../src/engine/context.ts';
import { LABEL_SENT_NOTE, VAULT_MAX, keepPrivate, labelPrivate, revealPrivate, type Session } from '../src/engine/engine.ts';
import { setPrivateHosts } from '../src/fetch/safe-fetch.ts';
import type { ApiTool } from '../src/engine/types.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { SECRET, fixture, serve, talk } from './helpers.ts';

let api: Server;
let base = '';
const seen: string[] = [];
/** 받은 사업자등록번호 입력(b) — 제출 검증 시험이 본다 */
const seenB: string[] = [];
/** 시험용 주문 조회 API — 받은 검색어(q)를 기록하고, 그 값을 담은 줄 하나를 돌려준다(주소 찾기용 results 도 함께) */
before(async () => {
  api = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    seen.push(url.searchParams.get('q') ?? '');
    seenB.push(url.searchParams.get('b') ?? '');
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ items: [{ id: 'O1', name: '주문 O1' }], results: [{ road: '서울 중구 세종대로 110', zip: '04524' }] }));
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});
after(() => { api.close(); setToolHosts([]); setPrivateHosts([]); });

const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
const tool = (raw: boolean): ApiTool => ({ id: 'order_find', name: '주문 찾기', desc: '', method: 'GET', url: `${base}/orders?q={검색어}`, inputs: [{ label: '검색어', req: true }], outputs: [], raw });

/** 「주문 확인」: 처음 한 말을 q 에 담고 → 보기 하나(턴이 바뀜) → 주문 고르기 폼(선택지를 도구로) */
async function orderTalk(raw: boolean, { toolNode = false, sameTurn = false, options = {}, form }: { toolNode?: boolean; sameTurn?: boolean; options?: Record<string, unknown>; form?: Record<string, unknown> } = {}) {
  const snap = fixture() as unknown as Record<string, unknown> & { flows: unknown[]; intro: Record<string, unknown> };
  snap.flows = [...(snap.flows as { kind: string }[]).filter((f) => f.kind === '폴백'), {
    id: 'f_order', name: '주문 확인', kind: '일반', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'o0', type: 'start', title: '시작', cfg: { intent: '주문 확인' } },
        { id: 'o1', type: 'set', title: '처음 한 말 남기기', cfg: { key: 'q', value: '{sys_utterance}' } },
        { id: 'o2', type: 'choice', title: '확인', cfg: { text: '주문을 찾아볼까요?', options: [{ label: '네' }] } },
        toolNode ? { id: 'o3', type: 'tool', title: '주문 찾기', cfg: { part: 'order_find', inputs: { 검색어: 'q' } } } : { id: 'o3', type: 'form', title: '주문 고르기', cfg: form ?? { title: '주문 고르기', desc: '', fields: [{ key: 'order', label: '주문', type: 'select', required: true, visible: null, source: { tool: 'order_find', inputs: { 검색어: 'q' }, list: 'items', value: 'id', label: 'name' } }] } },
        { id: 'o9', type: 'end', title: '끝', cfg: { text: '{order_label}' } },
      ],
      // sameTurn 이면 보기를 건너뛰고 말한 턴에 바로 도구 노드로 간다
      edges: [e('a1', 'o0', '다음', 'o1'), ...(sameTurn ? [e('a2', 'o1', '다음', 'o3')] : [e('a2', 'o1', '다음', 'o2'), e('a3', 'o2', '네', 'o3')]),
        ...(toolNode ? [e('a4', 'o3', '성공', 'o9'), e('a5', 'o3', '대상 없음', 'o9'), e('a6', 'o3', '시스템 오류', 'o9')] : [e('a4', 'o3', '완료', 'o9'), e('a5', 'o3', '나가기', 'o9'), e('a7', 'o3', '검증 실패', 'o9')])],
    },
  }];
  snap.intents = [{ name: '주문 확인', examples: ['주문 확인해 주세요', '주문 확인할게요', '이름이랑 번호로 주문 확인해 주세요 홍길동'], slots: [], answer: '' }];
  snap.intro = { ...snap.intro, use: false };
  snap.tools = [tool(raw), { ...tool(raw), id: 'biz_check', name: '사업자 확인', url: `${base}/check?q={검색어}&b={번호}`, inputs: [{ label: '검색어', req: true }, { label: '번호', req: true }] }];
  const store = new MemoryStore();
  const { app } = await serve(snap as unknown as Snapshot, store, undefined, options);
  setToolHosts(['127.0.0.1']); setPrivateHosts(['127.0.0.1']);
  const t = await talk(app);
  return { t, store, app };
}

const SAID = '주문 확인해 주세요 홍길동 010-1234-5678';
const PHONE = '010-1234-5678', BIZ = '220-81-62517', MAIL = 'kim@x.co';
const SAID3 = `주문 확인해 주세요 ${PHONE} ${BIZ} ${MAIL}`;
/** 화면 · 저장에 남는 가린 모양 */
const HIDDEN3 = '주문 확인해 주세요 010-****-5678 220-81-***** ***@*.**';
/** 원본 보내기가 꺼진 도구가 받는 이름표 */
const LABEL3 = '주문 확인해 주세요 [휴대폰 번호] [사업자등록번호] [이메일]';
const RAWS = ['1234-5678', '62517', MAIL];
const noRaw = (text: string, where: string) => { for (const r of RAWS) assert.ok(!text.includes(r), `${where}에 원문 ${r} 이 있다: ${text.slice(0, 300)}`); };

test('다음 턴 폼 선택지 — 원본 보내기를 켠 도구는 담아 둔 말의 번호 원문을 받는다(F-4h)', async () => {
  const { t, store } = await orderTalk(true);
  await t.say(SAID);
  const saved = JSON.stringify((await store.session(t.id))!.state);
  assert.ok(!saved.includes('1234-5678'), '대화 상태에는 원문이 없다');
  seen.length = 0;
  await t.send({ type: 'choice', label: '네' });
  await t.send({ type: 'form_options', field: 'order', values: {} });
  assert.ok(seen.length > 0, '도구를 부르지 않았다');
  assert.equal(seen.at(-1), SAID, `도구가 받은 값: ${seen.at(-1)}`);
  const after = JSON.stringify((await store.session(t.id))!.state);
  assert.ok(!after.includes('1234-5678'), '다음 턴 뒤에도 대화 상태에는 원문이 없다');
  assert.ok(String((await store.session(t.id))!.state.vars.q).includes('010-****-5678'));
});

test('가림 경계 — 원본 보내기가 꺼진 도구는 이름표(뒷자리 없음), 화면 말풍선 · 변수는 010-****-5678(F-4i)', async () => {
  const { t, store } = await orderTalk(false);
  await t.say(SAID);
  const bubble = t.view().messages.findLast((m) => m.type === 'user') as { text: string };
  assert.ok(bubble.text.includes('010-****-5678'), bubble.text);
  assert.equal((await store.session(t.id))!.state.vars.q, SAID.replace('1234-5678', '****-5678'));
  seen.length = 0;
  await t.send({ type: 'choice', label: '네' });
  await t.send({ type: 'form_options', field: 'order', values: {} });
  assert.equal(seen.at(-1), '주문 확인해 주세요 홍길동 [휴대폰 번호]');
  assert.ok(!/5678/.test(seen.at(-1)!), '뒷자리가 나갔다');
});

test('원문 보관 표 — 응답 · 로그 · 실행 기록 · 관리자 대화 보기 · 통계에 나오지 않고, 대화가 끝나면 지운다(F-4h)', async () => {
  const lines: string[] = [];
  const { t, store, app } = await orderTalk(true, { options: { logger: { level: 'info', stream: { write: (l: string) => { lines.push(l); } } } } });
  const shown: string[] = [JSON.stringify(await t.say(SAID)), t.raw()];
  const vault = (await store.session(t.id))!.state.vault!;
  assert.equal(vault.length, 1);
  assert.equal(vault[0][0], '010-****-5678');
  assert.match(vault[0][1], /^v1\.[A-Za-z0-9_-]+$/);
  await t.send({ type: 'choice', label: '네' }); shown.push(t.raw());
  await t.send({ type: 'form_options', field: 'order', values: {} }); shown.push(t.raw());
  const internal = (url: string) => app.inject({ method: 'GET', url, headers: { 'x-internal-secret': SECRET } }).then((r) => r.body);
  shown.push(await internal(`/internal/sessions/${t.id}`), await internal('/internal/bots/b1/sessions'), await internal('/internal/bots/b1/sessions/stats'), await internal('/internal/bots/b1/stats'));
  const state = (await store.session(t.id))!.state;
  shown.push(JSON.stringify(state.trace), JSON.stringify(state.vars), lines.join('\n'));
  for (const text of shown) {
    assert.ok(!text.includes(vault[0][1].slice(3, 20)), `암호문이 나왔다: ${text.slice(0, 200)}`);
    assert.ok(!text.includes('"vault"'), `표가 나왔다: ${text.slice(0, 200)}`);
    assert.ok(!text.includes('1234-5678'), `원문이 나왔다: ${text.slice(0, 200)}`);
  }
  await t.send({ type: 'form', values: { order: 'O1' } });
  const done = (await store.session(t.id))!.state;
  assert.equal(done.ended, true, t.raw());
  assert.equal(done.vault, undefined, '끝난 대화는 표를 지운다');
});

for (const raw of [true, false]) {
  const mode = raw ? '켬 → 원문' : '끔 → 이름표';

  test(`도구 노드(다음 턴) — 세 유형: 원본 보내기 ${mode}, 실행 기록 · 화면 · 저장은 가린 모양`, async () => {
    const made = await orderTalk(raw, { toolNode: true });
    await made.t.say(SAID3);
    seen.length = 0;
    await made.t.send({ type: 'choice', label: '네' });
    assert.equal(seen.length, 1, made.t.raw());
    assert.equal(seen[0], raw ? SAID3 : LABEL3);
    const state = (await made.store.session(made.t.id))!.state;
    assert.ok(state.trace.some((x) => x.kind === '도구' && x.text.includes('주문 찾기(')), '도구를 부른 기록이 있다');
    await warned(made, raw, '주문 찾기');
    noRaw(JSON.stringify(state.trace), '실행 기록');
    noRaw(JSON.stringify(state), '대화 상태');
    noRaw(made.t.raw(), '응답');
  });

  test(`도구 노드(같은 턴) — 세 유형: 원본 보내기 ${mode}, 실행 기록 · 화면 · 저장은 가린 모양`, async () => {
    const made = await orderTalk(raw, { toolNode: true, sameTurn: true });
    seen.length = 0;
    await made.t.say(SAID3);
    assert.equal(seen.length, 1, made.t.raw());
    assert.equal(seen[0], raw ? SAID3 : LABEL3);
    const state = (await made.store.session(made.t.id))!.state;
    const called = state.trace.find((x) => x.kind === '도구' && x.text.includes('주문 찾기('));
    assert.ok(called?.text.includes('010-****-5678'), `실행 기록에는 가린 모양: ${called?.text}`);
    noRaw(JSON.stringify(state), '대화 상태');
    noRaw(made.t.raw(), '응답');
  });
}

test('풀지 못하는 암호문(깨짐 · 다른 칸으로 옮김)이면 가린 값을 그대로 보낸다', async () => {
  const { t, store } = await orderTalk(true);
  await t.say(SAID);
  const r = (await store.session(t.id))!;
  r.state.vault = [['010-****-5678', r.state.vault![0][1].slice(0, -2) + 'AA']];
  await store.saveSession(r);
  seen.length = 0;
  await t.send({ type: 'choice', label: '네' });
  await t.send({ type: 'form_options', field: 'order', values: {} });
  assert.equal(seen.at(-1), '주문 확인해 주세요 홍길동 010-****-5678');
});

test('암호 보관 — 항목마다 새 nonce, 가린 모양에 묶임, 키가 없으면 보관하지 않음, 20개까지', () => {
  setHashKey('phone-key:test');
  const a = sealPrivate('010-1234-5678', '010-****-5678')!, b = sealPrivate('010-1234-5678', '010-****-5678')!;
  assert.notEqual(a, b);
  assert.equal(openPrivate(a, '010-****-5678'), '010-1234-5678');
  assert.equal(openPrivate(a, '010-****-9999'), null, '다른 칸으로 옮기면 풀리지 않는다');
  assert.equal(openPrivate('v1.xx', '010-****-5678'), null);
  const s = { vars: {} } as unknown as Session;
  keepPrivate(s, Array.from({ length: VAULT_MAX + 5 }, (_v, i) => [`010-1234-${String(1000 + i)}`, `010-****-${String(1000 + i)}`] as [string, string]));
  assert.equal(s.vault!.length, VAULT_MAX);
  assert.equal(s.vault![0][0], '010-****-1005', '오래된 것부터 버린다');
  assert.equal(revealPrivate(s, '번호 010-****-1024'), '번호 010-1234-1024');
  setHashKey('');
  assert.equal(sealPrivate('010-1234-5678', '010-****-5678'), null);
  assert.equal(revealPrivate(s, '번호 010-****-1024'), '번호 010-****-1024', '키가 없으면 가린 그대로');
  const none = { vars: {} } as unknown as Session;
  keepPrivate(none, [['010-1234-5678', '010-****-5678']]);
  assert.equal(none.vault, undefined);
});

test('바깥 입력 가림 — 원문 · 가린 모양 모두 이름표로', () => {
  assert.equal(labelPrivate('010-1234-5678 a@b.co 123-45-67890'), '[휴대폰 번호] [이메일] [사업자등록번호]');
  assert.equal(labelPrivate('번호 010-****-5678 · 메일 *.*@*******.test · ***@****r.com · 123-45-*****'), '번호 [휴대폰 번호] · 메일 [이메일] · [이메일] · [사업자등록번호]');
  assert.equal(labelPrivate('주문 2026120300101 M2612070001'), '주문 2026120300101 M2612070001');
});

test('같은 가린 모양에 다른 원문이 겹치면 그 모양은 풀지 않고, 같은 원문이면 하나로 둔다(F-4h)', () => {
  setHashKey('phone-key:test');
  const s = { vars: {} } as unknown as Session;
  keepPrivate(s, [['010-1111-5678', '010-****-5678']]);
  assert.equal(revealPrivate(s, '번호 010-****-5678'), '번호 010-1111-5678', '하나면 원문');
  keepPrivate(s, [['010-1111-5678', '010-****-5678']]);
  assert.equal(s.vault!.length, 1);
  assert.equal(revealPrivate(s, '번호 010-****-5678'), '번호 010-1111-5678', '같은 원문이면 그대로');
  keepPrivate(s, [['010-2222-5678', '010-****-5678']]);
  assert.equal(revealPrivate(s, '번호 010-****-5678'), '번호 010-****-5678', '다른 원문이 겹치면 가린 그대로');
  keepPrivate(s, [['010-1111-5678', '010-****-5678']]);
  assert.equal(revealPrivate(s, '번호 010-****-5678'), '번호 010-****-5678', '한 번 겹친 모양은 계속 풀지 않는다');
  const same = { vars: {} } as unknown as Session;
  keepPrivate(same, [['010-1111-5678', '010-****-5678'], ['010-2222-5678', '010-****-5678']]);
  assert.equal(revealPrivate(same, '010-****-5678'), '010-****-5678', '한 턴에 둘이 와도 같다');
  setHashKey('');
});

/* ── 경로마다(주소 찾기 · 제출 검증 · 목록 불러오기) 세 유형(휴대폰 · 사업자등록번호 · 이메일) × 원본 보내기 켬/끔 ── */

const FIELD = { required: false, visible: null };
const formCfg = (fields: unknown[], check?: Record<string, unknown>) => ({ title: '확인', desc: '', fields, ...(check ? { check } : {}) });

/** 세 유형을 말하고 「네」까지 — 변수 q 에는 가린 모양이, 보관 표에는 세 값이 있다 */
async function threeTalk(raw: boolean, form: Record<string, unknown>) {
  const made = await orderTalk(raw, { form });
  await made.t.say(SAID3);
  const state = (await made.store.session(made.t.id))!.state;
  assert.equal(state.vars.q, HIDDEN3, '변수에는 가린 모양');
  assert.deepEqual(state.vault!.map(([m]) => m), ['010-****-5678', '220-81-*****', '***@*.**']);
  noRaw(JSON.stringify(state), '대화 상태');
  await made.t.send({ type: 'choice', label: '네' });
  seen.length = 0; seenB.length = 0;
  return made;
}
/** 도구를 부른 뒤 — 화면(응답)과 저장(대화 상태)에는 원문이 없다 */
async function stillHidden({ t, store }: Awaited<ReturnType<typeof orderTalk>>) {
  noRaw(t.raw(), '응답');
  noRaw(JSON.stringify((await store.session(t.id))!.state), '대화 상태');
}
/** 이름표 경고 — 원본 보내기를 끈 도구에 개인정보가 이름표로 나갔을 때만 실행 기록에 한 줄(값은 적지 않는다) */
async function warned({ t, store }: Awaited<ReturnType<typeof orderTalk>>, raw: boolean, toolName: string) {
  const notes = (await store.session(t.id))!.state.trace.filter((x) => x.text.includes(LABEL_SENT_NOTE));
  if (raw) { assert.deepEqual(notes, [], '원문을 보낸 도구에는 경고가 없다'); return; }
  assert.deepEqual(notes.map((x) => [x.kind, x.text]), [['개인정보', `${toolName}: ${LABEL_SENT_NOTE}`]]);
}

for (const raw of [true, false]) {
  const mode = raw ? '켬 → 원문' : '끔 → 이름표';

  test(`주소 찾기 — 검색어의 세 유형: 원본 보내기 ${mode}, 검색어는 남기지 않는다`, async () => {
    const made = await threeTalk(raw, formCfg([{ ...FIELD, key: 'home', label: '주소', type: 'address', search: { tool: 'order_find', input: '검색어', list: 'results', road: 'road', zip: 'zip', sub: '' } }]));
    const typed = `세종대로 ${PHONE} ${BIZ} ${MAIL}`;
    await made.t.send({ type: 'form_address', field: 'home', query: typed });
    assert.equal(seen.length, 1, '도구를 한 번 부른다');
    assert.equal(seen[0], raw ? typed : '세종대로 [휴대폰 번호] [사업자등록번호] [이메일]');
    await stillHidden(made);
    await warned(made, raw, '주문 찾기');
    // 앞 턴에 가려 둔 모양을 검색어에 그대로 적어도 같다 — 켬은 보관 표에서 풀고, 끔은 뒷자리 없이 이름표로
    await made.t.send({ type: 'form_address', field: 'home', query: HIDDEN3 });
    assert.equal(seen[1], raw ? SAID3 : LABEL3);
    await stillHidden(made);
  });

  test(`제출 검증 — 대화 변수의 세 유형과 이 폼의 사업자등록번호 항목: 원본 보내기 ${mode}`, async () => {
    const made = await threeTalk(raw, formCfg(
      [{ ...FIELD, key: 'biz', label: '사업자등록번호', type: 'bizno', required: true }],
      { tool: 'biz_check', inputs: { 검색어: 'q', 번호: 'biz' }, pass: { path: '', value: '' }, messagePath: '', failText: '확인하지 못했어요.', map: [], maxTries: 3, field: '' },
    ));
    await made.t.send({ type: 'form', values: { biz: BIZ } });
    assert.equal(seen.length, 1, made.t.raw());
    assert.equal(seen[0], raw ? SAID3 : LABEL3, '대화 변수');
    assert.equal(seenB[0], raw ? BIZ : '[사업자등록번호]', '이 폼의 항목');
    const state = (await made.store.session(made.t.id))!.state;
    assert.equal(state.vars.biz, '220-81-*****', '변수에는 가린 모양');
    assert.ok(state.trace.some((x) => x.kind === '검증' && x.text.includes('통과')), JSON.stringify(state.trace.slice(-3)));
    await stillHidden(made);
    await warned(made, raw, '사업자 확인');
  });

  test(`목록 불러오기 — 대화 변수의 세 유형: 원본 보내기 ${mode}`, async () => {
    const made = await threeTalk(raw, formCfg([{
      ...FIELD, key: 'order', label: '주문', type: 'list',
      list: { from: 'api', rows: [], fields: [{ key: 'id', label: '번호', type: 'text', from: 'id' }, { key: 'name', label: '이름', type: 'text', from: 'name' }], layout: 'vertical', cols: 2, max: 10, value: 'id', label: 'name', keep: [], tap: 'select' },
      source: { tool: 'order_find', inputs: { 검색어: 'q' }, list: 'items', value: '', label: '', keep: [] },
    }]));
    await made.t.send({ type: 'form_options', field: 'order', values: {} });
    assert.equal(seen.length, 1, made.t.raw());
    assert.equal(seen[0], raw ? SAID3 : LABEL3);
    await stillHidden(made);
    await warned(made, raw, '주문 찾기');
  });

  test(`폼 선택지 — 대화 변수의 세 유형: 원본 보내기 ${mode}`, async () => {
    const made = await threeTalk(raw, formCfg([{ ...FIELD, key: 'order', label: '주문', type: 'select', source: { tool: 'order_find', inputs: { 검색어: 'q' }, list: 'items', value: 'id', label: 'name' } }]));
    await made.t.send({ type: 'form_options', field: 'order', values: {} });
    assert.equal(seen[0], raw ? SAID3 : LABEL3);
    await stillHidden(made);
    await warned(made, raw, '주문 찾기');
  });
}

test('짧은 메일의 가린 모양은 턴이 지나도 같고, 원본 보내기 도구는 원문을 받는다', async () => {
  const made = await orderTalk(true);
  await made.t.say(`주문 확인해 주세요 ${MAIL}`);
  const first = (await made.store.session(made.t.id))!.state;
  assert.equal(first.vars.q, '주문 확인해 주세요 ***@*.**');
  assert.deepEqual(first.vault!.map(([m]) => m), ['***@*.**'], '보관 표의 모양이 변수에 적힌 모양과 같다');
  const bubble = () => (made.t.view().messages.find((m) => m.type === 'user') as { text: string }).text;
  const before = bubble();
  await made.t.send({ type: 'choice', label: '네' });
  assert.equal(bubble(), before, '다음 턴에 말풍선의 가린 모양이 달라지지 않는다');
  seen.length = 0;
  await made.t.send({ type: 'form_options', field: 'order', values: {} });
  assert.equal(seen[0], `주문 확인해 주세요 ${MAIL}`);
});

/* ── 폼으로 받은 개인정보 → 뒤의 도구 노드(같은 턴 · 다음 턴) × 원본 보내기 켬/끔 ── */

const FORM_RAW = { tel: '010-1234-5678', pv: '01099990000', biz: '2208162517', mail: 'kim.lee@shop.co.kr' };
/** 변수에 들어가는 가린 모양 */
const FORM_HIDDEN = { tel: '010-****-5678', pv: '010-****-0000', biz: '220-81-*****', mail: 'ki*****@shop.co.kr' };
const FORM_RAWS = ['1234-5678', '99990000', '62517', 'kim.lee'];

/** 「접수」: 폼(연락처 · 휴대폰 인증 · 사업자등록번호 · 메일) → (nextTurn 이면 보기 하나) → 접수 도구 노드 */
async function receiptTalk(raw: boolean, nextTurn: boolean) {
  const snap = fixture() as unknown as Record<string, unknown> & { flows: unknown[]; intro: Record<string, unknown> };
  const F = { required: true, visible: null };
  snap.flows = [...(snap.flows as { kind: string }[]).filter((f) => f.kind === '폴백'), {
    id: 'f_receipt', name: '접수', kind: '일반', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'r0', type: 'start', title: '시작', cfg: { intent: '접수' } },
        { id: 'r1', type: 'form', title: '접수 정보', cfg: { title: '접수 정보', desc: '', fields: [
          { ...F, key: 'tel', label: '연락처', type: 'text', mask: 'phone' },
          { ...F, key: 'pv', label: '휴대폰 인증', type: 'phone_verify' },
          { ...F, key: 'biz', label: '사업자등록번호', type: 'bizno' },
          { ...F, key: 'mail', label: '메일', type: 'text', mask: 'email' },
        ] } },
        { id: 'r2', type: 'choice', title: '확인', cfg: { text: '접수할까요?', options: [{ label: '네' }] } },
        { id: 'r3', type: 'tool', title: '접수', cfg: { part: 'receipt', inputs: { 연락처: 'tel', 인증번호: 'pv', 사업자: 'biz', 메일: 'mail' } } },
        { id: 'r9', type: 'end', title: '끝', cfg: { text: '접수했어요.' } },
      ],
      edges: [e('b1', 'r0', '다음', 'r1'), ...(nextTurn ? [e('b2', 'r1', '완료', 'r2'), e('b3', 'r2', '네', 'r3')] : [e('b2', 'r1', '완료', 'r3')]),
        e('b4', 'r1', '나가기', 'r9'), e('b5', 'r1', '인증 3회 실패', 'r9'), e('b6', 'r3', '성공', 'r9'), e('b7', 'r3', '대상 없음', 'r9'), e('b8', 'r3', '시스템 오류', 'r9')],
    },
  }];
  snap.intents = [{ name: '접수', examples: ['상담 접수해 주세요', '접수할게요', '상담 접수'], slots: [], answer: '' }];
  snap.intro = { ...snap.intro, use: false };
  snap.tools = [{ id: 'receipt', name: '상담 접수', desc: '', method: 'GET', url: `${base}/receipt?q={연락처}~{인증번호}~{사업자}~{메일}`, inputs: ['연락처', '인증번호', '사업자', '메일'].map((label) => ({ label, req: true })), outputs: [], raw }];
  const store = new MemoryStore();
  const { app } = await serve(snap as unknown as Snapshot, store);
  setToolHosts(['127.0.0.1']); setPrivateHosts(['127.0.0.1']);
  const t = await talk(app);
  await t.say('상담 접수해 주세요');
  await t.send({ type: 'send_code', field: 'pv', phone: FORM_RAW.pv });
  const form = t.view().messages.findLast((m) => m.type === 'form') as unknown as { verify: Record<string, { testCode?: string }> };
  await t.send({ type: 'check_code', field: 'pv', code: form.verify.pv.testCode! });
  seen.length = 0;
  await t.send({ type: 'form', values: { tel: FORM_RAW.tel, pv: FORM_RAW.pv, biz: FORM_RAW.biz, mail: FORM_RAW.mail } });
  return { t, store };
}

for (const raw of [true, false]) for (const nextTurn of [false, true]) {
  test(`폼으로 받은 값 → ${nextTurn ? '다음 턴' : '같은 턴'} 도구 노드: 원본 보내기 ${raw ? '켬 → 원문' : '끔 → 이름표'}, 실행 기록 · 화면 · 저장은 가린 모양`, async () => {
    const { t, store } = await receiptTalk(raw, nextTurn);
    const saved = (await store.session(t.id))!.state;
    assert.deepEqual([saved.vars.tel, saved.vars.pv, saved.vars.biz, saved.vars.mail], Object.values(FORM_HIDDEN), t.raw());
    if (nextTurn) {
      assert.equal(seen.length, 0, '아직 도구를 부르지 않았다');
      assert.deepEqual(saved.vault!.map(([m]) => m), Object.values(FORM_HIDDEN), '보관 표의 모양이 변수의 가린 모양과 같다');
      await t.send({ type: 'choice', label: '네' });
    }
    assert.equal(seen.length, 1, t.raw());
    assert.equal(seen[0], raw ? Object.values(FORM_RAW).join('~') : '[휴대폰 번호]~[휴대폰 번호]~[사업자등록번호]~[이메일]');
    const state = (await store.session(t.id))!.state;
    assert.equal(state.ended, true);
    assert.equal(state.vault, undefined, '끝난 대화는 표를 지운다');
    for (const text of [JSON.stringify(state), t.raw()]) for (const r of FORM_RAWS) assert.ok(!text.includes(r), `원문 ${r} 이 남았다: ${text.slice(0, 300)}`);
    assert.ok(state.trace.some((x) => x.kind === '도구' && x.text.includes('상담 접수(') && x.text.includes('010-****-5678')), '실행 기록에는 가린 모양');
  });
}

test('이름표 경고 — 개인정보가 없는 입력에는 원본 보내기를 꺼도 경고가 없다(도구 노드 · 폼 선택지)', async () => {
  for (const toolNode of [true, false]) {
    const made = await orderTalk(false, { toolNode });
    await made.t.say('주문 확인해 주세요 홍길동 2026120300101');
    seen.length = 0;
    await made.t.send({ type: 'choice', label: '네' });
    if (!toolNode) await made.t.send({ type: 'form_options', field: 'order', values: {} });
    assert.equal(seen.at(-1), '주문 확인해 주세요 홍길동 2026120300101', '바뀐 것 없이 그대로 나갔다');
    const trace = (await made.store.session(made.t.id))!.state.trace;
    assert.ok(!trace.some((x) => x.text.includes(LABEL_SENT_NOTE)), JSON.stringify(trace.slice(-4)));
  }
});
