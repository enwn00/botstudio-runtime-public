// 대화 이어 보기 범위(CH-1) — 봇이 「이 브라우저에서 이어 보기」면 브라우저 토큰을 더 주고, 그 토큰으로 오면 더 많이 확인한다.
// 탭 토큰(같은 탭 새로 고침)은 그대로. 어긋나면 어느 것이 틀렸든 같은 404. 인증한 대화는 다시 인증해야 보인다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signCustomerToken } from '../src/customer-token.ts';
import { IDV_PEOPLE } from '../src/engine/engine.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { fixture, serve, testKnowledge, wrongCode } from './helpers.ts';

const PHONE = { key: 'phone', label: '휴대폰', type: 'phone_verify', required: true, visible: null };
const IDV = { key: 'me', label: '본인 확인', type: 'idv', required: true, visible: null, idv: { button: '휴대폰 본인인증', save: { name: 'who', phone: 'tel', birth: 'born' } } };
const KEY = 'k'.repeat(32);
const GONE = { message: '대화를 찾을 수 없어요. 새로 시작해 주세요.' };

/** 폼 하나로 시작하는 봇 — resume 은 skin.resume(없으면 설정하지 않음) */
function bot(resume: unknown, fields: unknown[] = [PHONE], release = 1): Snapshot {
  const snap = fixture();
  const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
  const flow = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'a', type: 'start', title: '시작', cfg: {} },
        { id: 'f', type: 'form', title: '확인', cfg: { title: '확인', desc: '', fields } },
        { id: 'ok', type: 'end', title: '끝', cfg: { text: '확인했어요.' } },
        { id: 'no', type: 'end', title: '나감', cfg: { text: '' } },
      ],
      edges: [e('p', 'a', '다음', 'f'), e('c1', 'f', '완료', 'ok'), e('c3', 'f', '나가기', 'no'), e('c4', 'f', '검증 실패', 'no'), e('c5', 'f', '인증 3회 실패', 'no')],
    },
  };
  return { ...snap, release, intro: { ...snap.intro, use: false }, skin: { ...snap.skin, ...(resume === undefined ? {} : { resume }) }, flows: [flow] } as unknown as Snapshot;
}

async function opened(snap: Snapshot, options: Record<string, unknown> = {}, startBody?: object) {
  const lines: string[] = [];
  const store = new MemoryStore();
  const { app, put } = await serve(snap, store, testKnowledge(store), { logger: { level: 'info', stream: { write: (l: string) => { lines.push(l); } } }, ...options });
  const started = await app.inject({ method: 'POST', url: `/v1/bots/${snap.botId}/sessions`, ...(startBody ? { payload: startBody } : {}) });
  const body = started.json() as { sessionId: string; resumeToken: string; browserToken?: string; browserUntil?: string };
  const id = body.sessionId;
  const input = (payload: object) => app.inject({ method: 'POST', url: `/v1/sessions/${id}/input`, payload });
  const byBrowser = (token = body.browserToken, more: Record<string, string> = {}) => app.inject({ method: 'GET', url: `/v1/sessions/${id}`, headers: { ...(token === undefined ? {} : { 'x-browser-token': token }), ...more } });
  const byTab = (token: string) => app.inject({ method: 'GET', url: `/v1/sessions/${id}`, headers: { 'x-resume-token': token } });
  const reauth = (payload: object, token = body.browserToken!) => app.inject({ method: 'POST', url: `/v1/sessions/${id}/reauth`, headers: { 'x-browser-token': token }, payload });
  const edit = async (fn: (s: Awaited<ReturnType<MemoryStore['session']>> & object) => void) => { const r = (await store.session(id))!; fn(r); await store.saveSession(r); };
  return { app, put, store, lines, started, ...body, id, input, byBrowser, byTab, reauth, edit };
}

/** 휴대폰 인증만 마친다(폼은 내지 않음 — 대화는 폼을 기다리는 채로 남는다) */
async function verify(o: Awaited<ReturnType<typeof opened>>, phone = '01012345678') {
  const sent = (await o.input({ type: 'send_code', field: 'phone', phone })).json();
  const code = sent.messages.findLast((m: { type: string }) => m.type === 'form').verify.phone.testCode as string;
  assert.equal((await o.input({ type: 'check_code', field: 'phone', code })).statusCode, 200);
}

test('설정이 없거나 「탭마다」인 봇은 응답이 지금과 같다 — 브라우저 토큰 · 만료 시각이 없다', async () => {
  const strip = (v: Record<string, unknown>) => Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'sessionId' && k !== 'resumeToken'));
  const plain = await opened(bot(undefined));
  const tab = await opened(bot({ scope: 'tab', hours: 5 }));
  assert.deepEqual(strip(tab.started.json()), strip(plain.started.json()));
  assert.equal(JSON.stringify(Object.keys(tab.started.json())), JSON.stringify(Object.keys(plain.started.json())));
  for (const o of [plain, tab]) {
    assert.equal(o.browserToken, undefined);
    const said = (await o.input({ type: 'text', text: '안녕하세요' })).json();
    assert.equal(said.browserUntil, undefined);
    assert.equal((await o.store.session(o.id))!.state.resumeB, undefined);
    assert.equal((await o.byBrowser('x'.repeat(43))).statusCode, 404);
  }
});

test('「브라우저」 봇은 시작 · 입력 응답에 브라우저 토큰과 만료 시각(마지막 입력 + N시간)을 싣는다', async () => {
  const o = await opened(bot({ scope: 'browser', hours: 3 }));
  assert.match(o.browserToken!, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(o.browserToken, o.resumeToken);
  const until = Date.parse(o.browserUntil!);
  assert.ok(Math.abs(until - (Date.now() + 3 * 3_600_000)) < 5_000, String(o.browserUntil));
  await new Promise((r) => setTimeout(r, 5));
  const said = (await o.input({ type: 'text', text: '안녕하세요' })).json();
  assert.ok(Date.parse(said.browserUntil) > until);
  // 서버 이어 받기 상한(SESSION_IDLE_HOURS)이 더 짧으면 그 시간까지만
  const capped = await opened(bot({ scope: 'browser', hours: 3 }), { resumeHours: 1 });
  assert.ok(Math.abs(Date.parse(capped.browserUntil!) - (Date.now() + 3_600_000)) < 5_000);
});

test('브라우저 토큰 ⑥ — 인증하지 않은 대화는 지난 말 + 새 탭 토큰. 처음 탭의 토큰도 계속 쓴다', async () => {
  const o = await opened(bot({ scope: 'browser', hours: 2 }));
  await o.input({ type: 'text', text: '안녕하세요' });
  const res = await o.byBrowser();
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.sessionId, o.id);
  assert.ok(body.messages.some((m: { type: string; text?: string }) => m.type === 'user' && m.text === '안녕하세요'));
  assert.match(body.resumeToken, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(body.resumeToken, o.resumeToken);
  assert.ok(body.browserUntil);
  // 새 탭은 그 뒤 탭 토큰으로 새로 고친다. 처음 탭도 그대로
  assert.equal((await o.byTab(body.resumeToken)).statusCode, 200);
  assert.equal((await o.byTab(o.resumeToken)).statusCode, 200);
  // 탭 토큰과 브라우저 토큰은 서로 바꿔 쓸 수 없다
  assert.equal((await o.byTab(o.browserToken!)).statusCode, 404);
  assert.equal((await o.byBrowser(o.resumeToken)).statusCode, 404);
});

test('브라우저 토큰 ①~⑤ — 틀린 토큰 · 봇이 「탭마다」로 바뀜 · N시간 지남 · 끝난 대화는 모두 같은 404', async () => {
  const o = await opened(bot({ scope: 'browser', hours: 2 }));
  const wrong = await o.byBrowser(o.browserToken!.slice(0, -1) + (o.browserToken!.endsWith('A') ? 'B' : 'A'));
  const missing = await o.app.inject({ method: 'GET', url: '/v1/sessions/0123456789abcdef0123456789abcdef', headers: { 'x-browser-token': o.browserToken! } });
  for (const r of [wrong, missing]) assert.deepEqual([r.statusCode, r.json()], [404, GONE]);

  // ③ 마지막 입력 뒤 N시간
  await o.edit((r) => { r.state.inputAt = Date.now() - 2 * 3_600_000 - 1_000; });
  assert.deepEqual([(await o.byBrowser()).statusCode, (await o.byBrowser()).json()], [404, GONE]);
  await o.edit((r) => { r.state.inputAt = Date.now(); });
  assert.equal((await o.byBrowser()).statusCode, 200);

  // ④ 끝난 대화
  await o.edit((r) => { r.state.ended = true; });
  assert.deepEqual((await o.byBrowser()).json(), GONE);
  await o.edit((r) => { r.state.ended = false; });

  // ② 관리자가 「탭마다」로 바꾸면 이미 나간 토큰도 바로 막힘 — 입력 응답에도 만료 시각이 없다(화면이 기록을 지운다)
  await o.put(bot({ scope: 'tab', hours: 2 }, [PHONE], 2));
  assert.deepEqual((await o.byBrowser()).json(), GONE);
  assert.equal((await o.input({ type: 'text', text: '안녕' })).json().browserUntil, undefined);
  assert.equal((await o.byTab(o.resumeToken)).statusCode, 200, '탭 토큰 길은 그대로');
});

test('브라우저 토큰 ⑤ — 고객 식별값이 있는 대화는 같은 고객의 토큰이 와야 한다', async () => {
  const sec = Math.floor(Date.now() / 1000);
  const ct = (sub: string) => signCustomerToken(KEY, { bot: 'b1', sub, exp: sec + 600 });
  const o = await opened(bot({ scope: 'browser', hours: 2 }), { customerTokenSecret: KEY }, { customerToken: ct('M1') });
  assert.equal((await o.byBrowser()).statusCode, 404, '토큰 없이');
  assert.equal((await o.byBrowser(undefined, { 'x-customer-token': ct('M2') })).statusCode, 404, '다른 고객');
  assert.equal((await o.byBrowser(undefined, { 'x-customer-token': 'broken' })).statusCode, 404, '틀린 토큰');
  assert.equal((await o.byBrowser(undefined, { 'x-customer-token': ct('M1') })).statusCode, 200);
  // 고객 식별값이 없는 대화에 토큰이 오면 다른 고객으로 본다
  const anon = await opened(bot({ scope: 'browser', hours: 2 }), { customerTokenSecret: KEY });
  assert.equal((await anon.byBrowser(undefined, { 'x-customer-token': ct('M1') })).statusCode, 404);
  assert.equal((await anon.byBrowser()).statusCode, 200);
});

test('브라우저 토큰 ⑦ — 휴대폰 인증한 대화는 지난 말 없이 다시 인증 요청, 같은 탭 새로 고침은 묻지 않는다', async () => {
  const o = await opened(bot({ scope: 'browser', hours: 2 }));
  await verify(o);
  const state = (await o.store.session(o.id))!.state;
  assert.equal(state.verified?.kind, 'phone');
  assert.equal(state.verified?.hint, '010-****-5678');
  assert.ok(!JSON.stringify(state.verified).includes('01012345678'));
  const res = await o.byBrowser();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { sessionId: o.id, reauth: { kind: 'phone', hint: '010-****-5678' } });
  const tab = (await o.byTab(o.resumeToken)).json();
  assert.ok(Array.isArray(tab.messages));
  assert.equal(tab.reauth, undefined);
});

test('다시 인증(휴대폰) — 처음 번호로 받고 확인하면 지난 말 + 새 탭 토큰, 틀리면 남은 횟수', async () => {
  const o = await opened(bot({ scope: 'browser', hours: 2 }));
  await verify(o);
  assert.equal((await o.reauth({ type: 'check', code: '123456' })).statusCode, 422, '받기 전');
  const sent = await o.reauth({ type: 'send' });
  assert.equal(sent.statusCode, 200);
  const r = sent.json().reauth;
  assert.deepEqual([r.kind, r.hint, r.sent, r.left], ['phone', '010-****-5678', true, 3]);
  assert.match(r.testCode, /^\d{6}$/);
  const wrong = await o.reauth({ type: 'check', code: wrongCode(r.testCode) });
  assert.deepEqual([wrong.statusCode, wrong.json()], [422, { message: '인증번호가 맞지 않아요. 2번 더 시도할 수 있어요.', left: 2 }]);
  const ok = await o.reauth({ type: 'check', code: r.testCode });
  assert.equal(ok.statusCode, 200);
  assert.ok(Array.isArray(ok.json().messages));
  assert.equal((await o.byTab(ok.json().resumeToken)).statusCode, 200);
  // 인증한 대화라는 표시는 남는다 — 다른 새 탭은 또 다시 인증
  assert.ok((await o.byBrowser()).json().reauth);
  const trace = (await o.store.session(o.id))!.state.trace;
  assert.ok(trace.some((t) => t.kind === '다시 인증' && t.text === '성공'));
  const all = JSON.stringify((await o.store.session(o.id))!.state) + o.lines.join('\n');
  for (const secret of [r.testCode, o.browserToken!, ok.json().resumeToken, '01012345678']) assert.ok(!all.includes(secret), `원문이 남았다: ${secret}`);
});

test('다시 인증(휴대폰) — 다 틀리면 브라우저 토큰이 지워져 404, 받기는 5번까지', async () => {
  const o = await opened(bot({ scope: 'browser', hours: 2 }));
  await verify(o);
  const code = (await o.reauth({ type: 'send' })).json().reauth.testCode;
  await o.reauth({ type: 'check', code: wrongCode(code) });
  await o.reauth({ type: 'check', code: wrongCode(code) });
  const last = await o.reauth({ type: 'check', code: wrongCode(code) });
  assert.equal(last.statusCode, 410);
  assert.equal(last.json().left, 0);
  assert.deepEqual((await o.byBrowser()).json(), GONE);
  assert.equal((await o.reauth({ type: 'check', code })).statusCode, 404);
  assert.ok((await o.store.session(o.id))!.state.trace.some((t) => t.kind === '다시 인증' && t.text === '실패'));
  assert.equal((await o.byTab(o.resumeToken)).statusCode, 200, '대화 자체와 탭 토큰은 그대로');

  const p = await opened(bot({ scope: 'browser', hours: 2 }));
  await verify(p);
  for (let i = 0; i < 5; i++) assert.equal((await p.reauth({ type: 'send' })).statusCode, 200);
  assert.equal((await p.reauth({ type: 'send' })).statusCode, 422);
});

test('다시 인증 — 인증하지 않은 대화 · 틀린 모양 · 틀린 브라우저 토큰', async () => {
  const o = await opened(bot({ scope: 'browser', hours: 2 }));
  assert.equal((await o.reauth({ type: 'send' })).statusCode, 409);
  assert.equal((await o.reauth({ type: 'nope' })).statusCode, 422);
  assert.equal((await o.reauth({ type: 'check' })).statusCode, 422);
  await verify(o);
  assert.equal((await o.reauth({ type: 'send' }, 'x'.repeat(43))).statusCode, 404);
  assert.equal((await o.reauth({ type: 'idv' })).statusCode, 409, '휴대폰 인증한 대화에 본인인증');
});

test('다시 인증(흉내 본인인증) — 처음 인증한 사람을 고르면 통과, 다른 사람은 한 번 틀림', async () => {
  const o = await opened(bot({ scope: 'browser', hours: 2 }, [IDV]));
  await o.input({ type: 'idv_start', field: 'me' });
  const form = (await o.byTab(o.resumeToken)).json().messages.findLast((m: { type: string }) => m.type === 'form');
  const [path, query] = form.idv.me.url.split('?t=');
  await o.app.inject({ method: 'POST', url: path, payload: { t: query, pick: 0 } });
  await o.input({ type: 'idv_status', field: 'me' });
  assert.equal((await o.store.session(o.id))!.state.verified?.kind, 'idv');
  assert.deepEqual((await o.byBrowser()).json(), { sessionId: o.id, reauth: { kind: 'idv' } });
  assert.equal((await o.reauth({ type: 'send' })).statusCode, 409);

  const pickIn = async (pick: number) => {
    const started = (await o.reauth({ type: 'idv' })).json().reauth;
    assert.equal(started.state, 'open');
    const [p, q] = started.url.split('?t=');
    assert.equal((await o.app.inject({ method: 'POST', url: p, payload: { t: q, pick } })).statusCode, 200);
    return o.reauth({ type: 'idv_status' });
  };
  const other = await pickIn(1);
  assert.notEqual(IDV_PEOPLE[1].phone, IDV_PEOPLE[0].phone);
  assert.deepEqual([other.statusCode, other.json().left], [422, 2]);
  // 창을 그냥 닫으면 횟수를 세지 않는다
  await o.reauth({ type: 'idv' });
  const closed = (await o.reauth({ type: 'idv_status', closed: true })).json().reauth;
  assert.deepEqual([closed.state, closed.left], ['cancel', 2]);
  const same = await pickIn(0);
  assert.equal(same.statusCode, 200);
  assert.ok(Array.isArray(same.json().messages));
  assert.match(same.json().resumeToken, /^[A-Za-z0-9_-]{43}$/);
});

test('이어 보기 끊기 — 탭 토큰으로 지우면 브라우저 토큰은 404, 대화는 남는다', async () => {
  const o = await opened(bot({ scope: 'browser', hours: 2 }));
  const del = (token: string) => o.app.inject({ method: 'DELETE', url: `/v1/sessions/${o.id}/browser`, headers: { 'x-resume-token': token } });
  assert.equal((await del(o.browserToken!)).statusCode, 404);
  assert.equal((await o.byBrowser()).statusCode, 200);
  assert.equal((await del(o.resumeToken)).statusCode, 204);
  assert.deepEqual((await o.byBrowser()).json(), GONE);
  assert.ok(await o.store.session(o.id), '대화는 지우지 않는다');
  assert.equal((await o.byTab(o.resumeToken)).statusCode, 200);
  assert.equal((await del(o.resumeToken)).statusCode, 204, '두 번 지워도 같다');
});
