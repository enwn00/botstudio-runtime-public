// 입력 폼 안 목록(type list)과 흉내 휴대폰 본인인증(type idv) — 서버 처리와 흉내 창 경로(4-6).
// 목록: 그린 줄 밖 거부 · 필수 막기 · 줄 원본의 다른 칸은 상태에 남지 않음 · 누르면 제출.
// 본인인증: 시작 · 창 · 결과 한 번 · 원문 이름 · 번호가 어디에도 없음 · 토큰 · 만료 · 5번 · 제공자가 mock 이 아니면 쓰지 않음.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { setIdvProvider } from '../src/engine/context.ts';
import type { ViewMessage } from '../src/conversation.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { fixture, serve, talk } from './helpers.ts';

after(() => setIdvProvider('mock'));

const ROWS = [
  { code: 'R1', name: '1번 방', memo: '비밀메모일' },
  { code: 'R2', name: '2번 방', memo: '비밀메모이' },
  { code: 'R3', name: '3번 방', memo: '비밀메모삼' },
];
const LIST = {
  key: 'room', label: '회의실', type: 'list', required: true, visible: null,
  list: { from: 'manual', rows: ROWS, fields: [{ key: 'code', label: '코드', type: 'text' }, { key: 'name', label: '이름', type: 'text' }, { key: 'memo', label: '메모', type: 'text' }], layout: 'vertical', cols: 2, max: 10, value: 'code', label: 'name', keep: [], tap: 'select' },
};
const IDV = { key: 'me', label: '본인 확인', type: 'idv', required: true, visible: null, idv: { button: '휴대폰 본인인증', save: { name: 'who', phone: 'tel', birth: 'born' } } };

async function formTalk(fields: unknown[], options: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
  const snap = fixture();
  const flow = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'a', type: 'start', title: '시작', cfg: {} },
        { id: 'f', type: 'form', title: '확인', cfg: { title: '확인', desc: '', fields, ...extra } },
        { id: 'ok', type: 'end', title: '끝', cfg: { text: '고른 방 {room_label}({room}) · 확인 {me} · {who} {tel} {born}' } },
        { id: 'no', type: 'end', title: '나감', cfg: { text: '' } },
      ],
      edges: [e('p', 'a', '다음', 'f'), e('c1', 'f', '완료', 'ok'), e('c3', 'f', '나가기', 'no'), e('c4', 'f', '검증 실패', 'no'), e('c5', 'f', '인증 3회 실패', 'no')],
    },
  };
  const { app, store } = await serve({ ...snap, intro: { ...snap.intro, use: false }, flows: [flow] } as unknown as Snapshot, undefined, undefined, options);
  const t = await talk(app);
  const formOf = () => t.view().messages.findLast((m) => m.type === 'form') as Extract<ViewMessage, { type: 'form' }>;
  const raw = (input: object) => app.inject({ method: 'POST', url: `/v1/sessions/${t.id}/input`, payload: input });
  const record = async () => (await store.session(t.id))!;
  return { t, app, store, formOf, raw, record };
}

test('목록: 그린 줄이 화면에 오고, 다른 칸 값은 줄을 골라도 상태에 남지 않는다', async () => {
  const { t, formOf, raw, record } = await formTalk([LIST]);
  const shown = formOf().lists!.room;
  assert.equal(shown.state, 'ok');
  assert.deepEqual(shown.names, ['1번 방', '2번 방', '3번 방']);
  assert.equal(shown.chosen, null);
  assert.deepEqual(formOf().fields[0].list, { tap: 'select' });
  // 그린 줄 밖 · 목록 아닌 항목은 409
  assert.equal((await raw({ type: 'form_pick', field: 'room', index: 3, values: {} })).statusCode, 409);
  assert.equal((await raw({ type: 'form_pick', field: 'nope', index: 0, values: {} })).statusCode, 409);
  assert.equal((await raw({ type: 'form_pick', field: 'room', index: -1, values: {} })).statusCode, 422);
  await t.send({ type: 'form_pick', field: 'room', index: 1, values: {} });
  assert.equal(formOf().lists!.room.chosen, 1);
  await t.send({ type: 'form', values: {} });
  assert.ok(t.botTexts().some((x) => x.includes('고른 방 2번 방(R2)')), t.botTexts().join(' / '));
  const saved = JSON.stringify((await record()).state);
  for (const memo of ['비밀메모일', '비밀메모이', '비밀메모삼']) assert.ok(!saved.includes(memo), `상태에 ${memo} 가 남았다`);
});

test('목록: 필수 목록을 고르지 않고 내면 오류 문장이 붙고 폼이 닫히지 않는다', async () => {
  const { t, formOf } = await formTalk([LIST]);
  await t.send({ type: 'form', values: {} });
  assert.equal(formOf().done, false);
  assert.match(formOf().errors.room, /골라 주세요/);
});

test('목록: 「누르면 제출」 목록은 줄을 고르는 순간 폼을 낸다', async () => {
  const { t, formOf } = await formTalk([{ ...LIST, list: { ...LIST.list, tap: 'submit' } }]);
  await t.send({ type: 'form_pick', field: 'room', index: 2, values: {} });
  assert.equal(formOf().done, true);
  assert.ok(t.botTexts().some((x) => x.includes('3번 방(R3)')));
});

test('본인인증: 시작 → 창 → 가상 사람 고르기 → 가린 값만 남고 결과는 한 번만 받는다', async () => {
  const { t, app, formOf, raw, record } = await formTalk([IDV]);
  assert.deepEqual(formOf().fields[0].idv, { button: '휴대폰 본인인증' });
  assert.equal(formOf().idv!.me.state, 'ready');
  // 마치기 전에 내면 막힌다
  await t.send({ type: 'form', values: {} });
  assert.equal(formOf().errors.me, '본인인증을 마쳐 주세요.');
  await t.send({ type: 'idv_start', field: 'me' });
  const url = formOf().idv!.me.url!;
  assert.match(url, /^\/v1\/idv\/mock\/[\w-]+\?t=[\w-]+$/);
  // 창 페이지 — 시험용 띠 · nonce CSP · 남기지 않음
  const page = await app.inject({ method: 'GET', url });
  assert.equal(page.statusCode, 200);
  assert.match(page.body, /시험용 본인확인/);
  const csp = String(page.headers['content-security-policy']);
  const nonce = /'nonce-([^']+)'/.exec(csp)![1];
  assert.ok(page.body.includes(`<script nonce="${nonce}">`));
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.equal(page.headers['referrer-policy'], 'no-referrer');
  // 토큰이 틀리면 404, 거래가 없으면 만료 화면 410
  const [path, query] = url.split('?t=');
  assert.equal((await app.inject({ method: 'GET', url: `${path}?t=wrong` })).statusCode, 404);
  assert.equal((await app.inject({ method: 'POST', url: path, payload: { t: 'wrong', pick: 0 } })).statusCode, 404);
  assert.equal((await app.inject({ method: 'GET', url: `/v1/idv/mock/nosuchtx?t=${query}` })).statusCode, 410);
  assert.equal((await app.inject({ method: 'POST', url: path, payload: { t: query, pick: 7 } })).statusCode, 422);
  // 고르기 — 화면이 보낸 이름 같은 값은 무시된다
  const done = await app.inject({ method: 'POST', url: path, payload: { t: query, pick: 0, name: '가짜이름' } });
  assert.equal(done.statusCode, 200);
  assert.deepEqual(done.json(), { ok: true });
  assert.equal((await app.inject({ method: 'POST', url: path, payload: { t: query, pick: 1 } })).statusCode, 409);
  assert.equal((await app.inject({ method: 'GET', url })).statusCode, 409);
  await t.send({ type: 'idv_status', field: 'me' });
  assert.equal(formOf().idv!.me.state, 'done');
  assert.deepEqual(formOf().idv!.me.shown, { name: '홍*동', phone: '010-****-5678' });
  // 이미 마쳤으면 다시 시작하지 못한다
  assert.equal((await raw({ type: 'idv_start', field: 'me' })).statusCode, 409);
  await t.send({ type: 'form', values: { who: '가짜', me: '아니요' } });
  assert.ok(t.botTexts().some((x) => x.includes('확인 예 · 홍*동 010-****-5678 1990-**-**')), t.botTexts().join(' / '));
  const everything = JSON.stringify((await record()).state) + JSON.stringify(t.view());
  for (const secret of ['홍길동', '01012345678', '1990-01-15', path.split('/').pop()!, query, '가짜이름']) assert.ok(!everything.includes(secret), `${secret} 가 남았다`);
});

test('본인인증: 실패시키기 · 창 닫힘 · 만료는 각자의 문구가 되고, 다시 시작할 수 있다(5번까지)', async () => {
  const { t, app, store, formOf, raw, record } = await formTalk([IDV]);
  const open = async () => {
    await t.send({ type: 'idv_start', field: 'me' });
    const [path, query] = formOf().idv!.me.url!.split('?t=');
    return { path, query };
  };
  let w = await open();
  assert.equal((await app.inject({ method: 'POST', url: w.path, payload: { t: w.query, fail: true } })).statusCode, 200);
  await t.send({ type: 'idv_status', field: 'me' });
  assert.equal(formOf().idv!.me.state, 'fail');
  assert.equal(formOf().idv!.me.url, undefined);
  await open();
  await t.send({ type: 'idv_status', field: 'me', closed: true });
  assert.equal(formOf().idv!.me.state, 'cancel');
  w = await open();
  // 10분 지난 것처럼 — 시작 시각을 당긴다
  const rec = await record();
  const msg = rec.state.msgs.findLast((m) => m.idv)!;
  msg.idv!.me.at = Date.now() - 11 * 60_000;
  await store.saveSession(rec);
  const late = await app.inject({ method: 'GET', url: `${w.path}?t=${w.query}` });
  assert.equal(late.statusCode, 410);
  assert.match(late.body, /시간이 지났어요/);
  await t.send({ type: 'idv_status', field: 'me' });
  assert.equal(formOf().idv!.me.state, 'expired');
  await open(); await open(); // 4 · 5번째
  const sixth = await raw({ type: 'idv_start', field: 'me' });
  assert.equal(sixth.statusCode, 409);
  assert.match(sixth.json().message, /5번까지/);
  const trace = JSON.stringify((await record()).state.trace);
  for (const word of ['본인인증', '실패', '취소', '만료']) assert.ok(trace.includes(word));
});

test('본인인증: 제공자가 mock 이 아니면 항목은 「사용할 수 없음」, 시작은 409, 창 경로는 404', async () => {
  const { t, app, formOf, raw } = await formTalk([IDV], { idvProvider: 'nice' });
  try {
    assert.deepEqual(formOf().fields[0].idv, { button: '휴대폰 본인인증', unavailable: true });
    assert.equal((await raw({ type: 'idv_start', field: 'me' })).statusCode, 409);
    assert.equal((await app.inject({ method: 'GET', url: '/v1/idv/mock/abc?t=x' })).statusCode, 404);
    assert.equal((await app.inject({ method: 'POST', url: '/v1/idv/mock/abc', payload: { t: 'x', pick: 0 } })).statusCode, 404);
    assert.equal(t.view().messages.length > 0, true);
  } finally { setIdvProvider('mock'); }
});

test('입력 모양: form_pick · idv_start · idv_status 의 틀린 모양은 422', async () => {
  const { raw } = await formTalk([IDV]);
  assert.equal((await raw({ type: 'form_pick', field: 'Room', index: 0 })).statusCode, 422);
  assert.equal((await raw({ type: 'form_pick', field: 'room', index: 'x' })).statusCode, 422);
  assert.equal((await raw({ type: 'idv_start' })).statusCode, 422);
  assert.equal((await raw({ type: 'idv_status', field: 'me', closed: 'yes' })).statusCode, 422);
});

test('목록(API): 불러온 줄을 고르면 제출이 통과하고, 고른 줄의 값이 저장된다(선택지 재대조로 막지 않음)', async () => {
  const api = { ...LIST, list: { ...LIST.list, from: 'api', fields: [{ key: 'code', label: '코드', type: 'text', from: 'code' }, { key: 'name', label: '이름', type: 'text', from: 'name' }] }, source: { tool: 'sample_regions', inputs: {}, list: 'regions', value: '', label: '', keep: [] } };
  const { t, formOf } = await formTalk([api]);
  await t.send({ type: 'form_options', field: 'room', values: {} });
  assert.equal(formOf().lists!.room.state, 'ok');
  assert.equal(formOf().lists!.room.names[1], '경기');
  await t.send({ type: 'form_pick', field: 'room', index: 1, values: {} });
  await t.send({ type: 'form', values: {} });
  assert.equal(formOf().done, true, JSON.stringify(formOf().errors));
  assert.ok(t.botTexts().some((x) => x.includes('고른 방 경기(GYEONGGI)')), t.botTexts().join(' / '));
});

test('본인인증: 항목이 숨겨진 채로 내면 마친 결과를 버린다', async () => {
  const NEED = { key: 'need', label: '확인 필요', type: 'radio', required: true, visible: null, options: ['예', '아니요'] };
  const { t, app, formOf, raw } = await formTalk([NEED, { ...IDV, visible: { target: 'need', op: 'eq', value: '예' } }]);
  assert.equal((await raw({ type: 'idv_start', field: 'me' })).statusCode, 409, '아직 「예」를 고르지 않았으면 숨겨진 항목');
  await t.send({ type: 'idv_start', field: 'me', values: { need: '예' } });
  const [path, query] = formOf().idv!.me.url!.split('?t=');
  assert.equal((await app.inject({ method: 'POST', url: path, payload: { t: query, pick: 1 } })).statusCode, 200);
  await t.send({ type: 'form', values: { need: '아니요' } });
  assert.equal(formOf().done, true, JSON.stringify(formOf().errors));
  const end = t.botTexts().find((x) => x.includes('고른 방'))!;
  assert.ok(!end.includes('김*험') && !end.includes('010-****-4321') && !end.includes('1985'), end);
});

test('본인인증: 제출 시 검증이 업무 실패면 마친 결과를 되돌려 다시 인증하게 한다', async () => {
  const CODE = { key: 'code', label: '쿠폰 번호', type: 'text', required: true, visible: null };
  const check = { tool: 'sample_coupon', inputs: { '쿠폰 번호': 'code' }, pass: { path: 'result', value: 'OK' }, messagePath: 'message', maxTries: 3 };
  const { t, app, formOf } = await formTalk([CODE, IDV], {}, { check });
  await t.send({ type: 'idv_start', field: 'me' });
  const [path, query] = formOf().idv!.me.url!.split('?t=');
  assert.equal((await app.inject({ method: 'POST', url: path, payload: { t: query, pick: 0 } })).statusCode, 200);
  await t.send({ type: 'idv_status', field: 'me' });
  assert.equal(formOf().idv!.me.state, 'done');
  await t.send({ type: 'form', values: { code: 'USED10' } });
  assert.equal(formOf().done, false);
  assert.equal(formOf().idv!.me.state, 'ready');
  assert.equal(formOf().idv!.me.shown, undefined);
});
