// 입력 폼의 API 선택지 — 선택 항목의 보기를 등록 API 도구(예시 API 도구 포함)로 불러온다.
// 조회(form_options) · 상태(wait · ok · empty · error) · 보관 재사용(최근 입력 5개) · 30번 한도 · 줄 꺼내기, 제출 재검증(표시명은 서버가), 닫힌 까닭(closedBy), 저장 규칙 · 문제 탭, 시험 호출.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { formCfgErrors, formPublishErrors, formSpec, keepVars } from '../src/engine/form.ts';
import { bodyShown } from '../src/engine/engine.ts';
import { problems } from '../src/engine/rules.ts';
import { sampleApi, setSampleSlowMs } from '../src/fetch/sample-api.ts';
import { setToolHosts } from '../src/engine/context.ts';
import { setPrivateHosts } from '../src/fetch/safe-fetch.ts';
import type { ViewMessage } from '../src/conversation.ts';
import { toBot, type Snapshot } from '../src/snapshot.ts';
import type { ApiTool, Bot, Flow } from '../src/engine/types.ts';
import { SECRET, fixture, serve, talk } from './helpers.ts';

let api: Server;
let base = '';
let lastUrl = '';
/** 시험용 바깥 API — /rows?n=…(줄 n 개), /notlist, /dup, /echo?…(받은 값을 그대로 줄로) */
before(async () => {
  setSampleSlowMs(0);
  api = createServer((req, res) => {
    lastUrl = req.url ?? '';
    const url = new URL(req.url ?? '/', 'http://x');
    const json = (status: number, data: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    if (url.pathname === '/rows') return json(200, { items: Array.from({ length: Number(url.searchParams.get('n')) }, (_v, i) => ({ id: `v${i}`, name: `<b>이름 ${i}</b>` })) });
    if (url.pathname === '/notlist') return json(200, { items: { id: 'x' } });
    if (url.pathname === '/dup') return json(200, { items: [{ id: 'a', name: 'A' }, { id: '', name: '빈 값' }, { id: 'a', name: '겹침' }, { id: 'x'.repeat(150), name: 'y'.repeat(150) }, { id: { o: 1 }, name: '객체' }, { id: 7, name: 7 }] });
    if (url.pathname === '/echo') return json(200, { items: [{ id: url.searchParams.get('q') ?? '', name: 'echo' }] });
    if (url.pathname === '/okrows') return json(200, { result: { code: Number(url.searchParams.get('code') ?? 0), flag: true }, items: [{ id: 'GN', name: '강남점', tel: '02-555-0101', no: 12, info: { x: 1 }, long: 'x'.repeat(501), blank: ' ' }, { id: 'SS', name: '성수점', tel: '02-555-0202' }] });
    if (url.pathname === '/phone') return json(200, { items: [{ id: 'a', name: '담당 010-1234-5678', mail: 'a@b.co' }] });
    if (url.pathname === '/big') return json(200, { items: Array.from({ length: 400 }, (_v, i) => ({ id: `v${i}`, name: `이름 ${i}`, memo: '긴 설명 '.repeat(10) })) });
    if (url.pathname === '/fail') return json(400, { error: { message: '지역 값이 틀렸습니다' } });
    if (url.pathname === '/plain') return res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    json(404, {});
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  setToolHosts(['127.0.0.1']);
  setPrivateHosts(['127.0.0.1']);
});
after(() => { api.close(); setToolHosts([]); setPrivateHosts([]); setSampleSlowMs(3000); });

const REGION = { key: 'region', label: '지역', type: 'select', required: true, visible: null, source: { tool: 'sample_regions', inputs: {}, list: 'regions', value: 'code', label: 'name' } };
const BRANCH = {
  key: 'branch', label: '지점', type: 'select', required: true, visible: null, parent: 'region',
  source: { tool: 'sample_branches', inputs: { 지역: 'region' }, list: 'branches', value: 'code', label: 'name', emptyText: '이 지역에는 아직 지점이 없어요.' },
};
const CODE = { key: 'code', label: '쿠폰 번호', type: 'text', required: true, visible: null };

const optionsTalk = (fields: unknown[], tools: ApiTool[] = [], vars: Record<string, string> = {}) => optionsTalkCfg({ fields }, tools, vars);
async function optionsTalkCfg(cfg: Record<string, unknown>, tools: ApiTool[] = [], vars: Record<string, string> = {}) {
  const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
  const snap = fixture();
  const setVars = Object.entries(vars).map(([key, value], i) => ({ id: `s${i}`, type: 'set', title: '값', cfg: { key, value } }));
  const chain = ['a', ...setVars.map((n) => n.id), 'f'];
  const flow = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'a', type: 'start', title: '시작', cfg: {} }, ...setVars,
        { id: 'f', type: 'form', title: '지점 고르기', cfg: { title: '지점 고르기', desc: '', ...cfg } },
        { id: 'ok', type: 'end', title: '끝', cfg: { text: '{branch_label}({branch})로 정했어요.' } },
        { id: 'no', type: 'end', title: '나감', cfg: { text: '' } },
      ],
      edges: [...chain.slice(1).map((to, i) => e(`p${i}`, chain[i], '다음', to)), e('c1', 'f', '완료', 'ok'), e('c3', 'f', '나가기', 'no'), e('c4', 'f', '검증 실패', 'no'), e('c5', 'f', '인증 3회 실패', 'no')],
    },
  };
  const { app, store } = await serve({ ...snap, tools, intro: { ...snap.intro, use: false }, flows: [flow] } as unknown as Snapshot);
  // 실행 서비스가 뜰 때 허용 호스트를 다시 정한다 — 시험용 바깥 API(127.0.0.1)를 그 뒤에 허용한다
  setToolHosts(['127.0.0.1']); setPrivateHosts(['127.0.0.1']);
  const t = await talk(app);
  const formOf = () => t.view().messages.findLast((m) => m.type === 'form') as Extract<ViewMessage, { type: 'form' }>;
  const state = async () => (await store.session(t.id))!.state;
  const formMsg = async () => (await state()).msgs.findLast((m) => m.who === 'form')!;
  const load = (field: string, values: Record<string, string> = {}) => t.send({ type: 'form_options', field, values });
  return { t, app, formOf, state, formMsg, load };
}

test('예시 API — 지역 목록 · 지점 목록(GET, 물음표 뒤 값)', async () => {
  const regions = await sampleApi({ method: 'GET', url: 'https://sample-api.invalid/regions' });
  assert.equal(((regions.data as { regions: unknown[] }).regions).length, 5);
  assert.deepEqual((await sampleApi({ method: 'GET', url: 'https://sample-api.invalid/branches?region=SEOUL' })).data, { branches: [{ code: 'GN', name: '강남점', tel: '02-555-0101' }, { code: 'SS', name: '성수점', tel: '02-555-0202' }] });
  assert.deepEqual((await sampleApi({ method: 'GET', url: 'https://sample-api.invalid/branches?region=JEJU' })).data, { branches: [] });
  assert.equal((await sampleApi({ method: 'GET', url: 'https://sample-api.invalid/branches?region=ERROR' })).status, 500);
  assert.equal((await sampleApi({ method: 'GET', url: 'https://sample-api.invalid/branches?region=MARS' })).status, 400);
  await assert.rejects(sampleApi({ method: 'GET', url: 'https://sample-api.invalid/branches?region=TIMEOUT' }));
});

test('상위 없는 항목 조회 — ok · 5개, 변수 · 폼 값은 그대로. 화면에 보내는 항목은 remote · remoteInputs 만(보기 없음)', async () => {
  const { formOf, state, formMsg, load } = await optionsTalk([REGION, BRANCH, CODE]);
  const opened = formOf();
  assert.deepEqual(opened.fields[0], { key: 'region', label: '지역', type: 'select', required: true, visible: null, remote: true, remoteInputs: [] });
  assert.deepEqual(opened.fields[1].remoteInputs, ['region']);
  assert.equal(opened.fields[1].emptyText, '이 지역에는 아직 지점이 없어요.');
  assert.equal(opened.fields[1].choices, undefined);
  assert.equal(opened.remote, undefined, '서버는 미리 부르지 않는다');
  const varsBefore = JSON.stringify((await state()).vars);

  await load('region', { code: 'X' });
  const r = formOf().remote!.region;
  assert.equal(r.state, 'ok');
  assert.equal(r.choices!.length, 5);
  assert.deepEqual(r.choices![0], { value: 'SEOUL', label: '서울' });
  assert.deepEqual(r.for, {});
  assert.equal(JSON.stringify((await state()).vars), varsBefore);
  assert.deepEqual((await formMsg()).values, {});
  assert.ok((await state()).trace.some((x) => x.kind === '선택지' && x.text === '예시 · 지역 목록 → 5개'));
});

test('상위가 비었을 때 하위 조회는 wait(부르지 않음), 상위 SEOUL → GYEONGGI 면 다시 부르고, 같은 입력은 다시 부르지 않는다', async () => {
  const { formOf, formMsg, load } = await optionsTalk([REGION, BRANCH]);
  await load('branch', {});
  assert.deepEqual(formOf().remote!.branch, { state: 'wait', text: '먼저 「지역」을 골라 주세요.', for: { region: '' } });
  assert.equal((await formMsg()).remote!.calls, 0);

  await load('branch', { region: 'SEOUL' });
  assert.equal(formOf().remote!.branch.state, 'wait', '상위 목록을 불러오기 전에는 상위값이 보기 안인지 모른다');
  await load('region');
  await load('branch', { region: 'SEOUL' });
  assert.deepEqual(formOf().remote!.branch, { state: 'ok', choices: [{ value: 'GN', label: '강남점' }, { value: 'SS', label: '성수점' }], for: { region: 'SEOUL' } });
  await load('branch', { region: 'GYEONGGI' });
  assert.deepEqual(formOf().remote!.branch.choices, [{ value: 'PG', label: '판교점' }]);
  assert.equal((await formMsg()).remote!.calls, 3);
  await load('branch', { region: 'GYEONGGI' });
  assert.equal((await formMsg()).remote!.calls, 3, '10분 안의 같은 입력은 보관한 것을 쓴다');
  await load('branch', { region: 'MARS' });
  assert.equal(formOf().remote!.branch.state, 'wait', '상위 보기 밖 값');
});

test('0건 · 500 · 시간 초과 · 400 — empty · error · error · error, 문구는 서버가 정한다', async () => {
  const { formOf, state, load } = await optionsTalk([REGION, BRANCH]);
  await load('region');
  await load('branch', { region: 'JEJU' });
  assert.deepEqual(formOf().remote!.branch, { state: 'empty', text: '이 지역에는 아직 지점이 없어요.', for: { region: 'JEJU' } });
  for (const region of ['ERROR', 'TIMEOUT']) {
    await load('branch', { region });
    assert.deepEqual(formOf().remote!.branch, { state: 'error', text: '목록을 불러오지 못했어요. 다시 시도해 주세요.', for: { region } });
  }
  const trace = (await state()).trace.filter((x) => x.kind === '선택지').map((x) => x.text);
  assert.ok(trace.includes('예시 · 지점 목록 → 0건'));
  assert.ok(trace.includes('예시 · 지점 목록 → 오류 · 500'));
  assert.ok(trace.some((x) => x.startsWith('예시 · 지점 목록 → 오류 · 예시 API: 시간 초과')));
});

test('31번째 조회는 부르지 않고 오류(retry: false)', async () => {
  const { formOf, formMsg, load } = await optionsTalk([REGION, BRANCH]);
  await load('region');
  for (let i = 0; i < 29; i++) await load('branch', { region: i % 2 ? 'ERROR' : 'TIMEOUT' });
  assert.equal((await formMsg()).remote!.calls, 30);
  await load('branch', { region: 'SEOUL' });
  assert.deepEqual(formOf().remote!.branch, { state: 'error', text: '지금은 목록을 불러올 수 없어요. 잠시 뒤 처음부터 다시 해 주세요.', for: { region: 'SEOUL' }, retry: false });
  assert.equal((await formMsg()).remote!.calls, 30);
  await load('region');
  assert.equal(formOf().remote!.region.state, 'ok', '보관한 같은 입력은 한도와 상관없이 쓴다');
});

test('최근 입력 5개 보관 — 서울 ↔ 경기를 40번 오가도 부른 횟수는 3번, 한도에 걸리지 않는다. 오류는 보관하지 않아 다시 부른다', async () => {
  const { formOf, formMsg, load } = await optionsTalk([REGION, BRANCH]);
  await load('region');
  for (let i = 0; i < 40; i++) {
    const region = i % 2 ? 'GYEONGGI' : 'SEOUL';
    await load('branch', { region });
    assert.equal(formOf().remote!.branch.state, 'ok', `${i + 1}번째 ${region}`);
    assert.deepEqual(formOf().remote!.branch.for, { region });
  }
  assert.deepEqual(formOf().remote!.branch.choices, [{ value: 'PG', label: '판교점' }]);
  assert.equal((await formMsg()).remote!.calls, 3);
  await load('branch', { region: 'ERROR' });
  await load('branch', { region: 'ERROR' });
  assert.equal((await formMsg()).remote!.calls, 5, '오류 결과는 보관하지 않아 [다시 시도]가 실제로 다시 부른다');
  assert.equal((await formMsg()).remote!.by.branch.cache.length, 2);
});

test('최근 입력 5개 보관 — 6번째 다른 입력이면 가장 오래된 것을 버려 다시 부르고, 보관은 항목마다 5개를 넘지 않는다', async () => {
  const echo: ApiTool = { id: 'echo', name: 'echo', desc: '', method: 'GET', url: `${base}/echo?q={값}`, inputs: [{ label: '값', req: true }], outputs: [], raw: true };
  const Q = { key: 'q', label: '검색어', type: 'text', required: false, visible: null };
  const PICK = { key: 'pick', label: '고르기', type: 'select', required: false, visible: null, source: { tool: 'echo', inputs: { 값: 'q' }, list: 'items', value: 'id' } };
  const { formOf, formMsg, load } = await optionsTalk([Q, PICK], [echo]);
  const calls = async () => (await formMsg()).remote!.calls;
  for (const q of ['a', 'b', 'c', 'd', 'e']) await load('pick', { q });
  assert.equal(await calls(), 5);
  await load('pick', { q: 'a' });
  assert.equal(await calls(), 5, '5개 안의 입력은 다시 부르지 않는다(a 가 가장 최근으로)');
  await load('pick', { q: 'f' });
  assert.equal(await calls(), 6);
  await load('pick', { q: 'a' });
  assert.equal(await calls(), 6, 'a 는 다시 쓴 뒤라 남아 있다');
  await load('pick', { q: 'b' });
  assert.equal(await calls(), 7, '가장 오래된 b 를 버렸으므로 다시 부른다');
  assert.deepEqual(formOf().remote!.pick.choices, [{ value: 'b', label: 'b' }]);
  for (let i = 0; i < 20; i++) await load('pick', { q: `x${i}` });
  const entry = (await formMsg()).remote!.by.pick;
  assert.equal(entry.cache.length, 5, '상태 크기 상한 — 항목마다 5개');
  assert.deepEqual(entry.cache.map((c) => c.rows[0].value), ['x15', 'x16', 'x17', 'x18', 'x19']);
  assert.deepEqual(Object.keys(formOf().remote!.pick).sort(), ['choices', 'for', 'state'], '화면에 보내는 모양은 지금 입력의 결과 하나');
});

test('한도 뒤에도 보관한 입력이면 그 목록을 쓰고, 제출 재검증도 그 보관분으로 통과한다', async () => {
  const { t, formOf, state, formMsg, load } = await optionsTalk([REGION, BRANCH]);
  await load('region');
  await load('branch', { region: 'SEOUL' });
  await load('branch', { region: 'GYEONGGI' });
  for (let i = 0; i < 27; i++) await load('branch', { region: 'ERROR' });
  assert.equal((await formMsg()).remote!.calls, 30);
  await load('branch', { region: 'JEJU' });
  assert.equal(formOf().remote!.branch.retry, false, '보관에 없는 입력은 한도 오류');
  await load('branch', { region: 'SEOUL' });
  assert.deepEqual(formOf().remote!.branch, { state: 'ok', choices: [{ value: 'GN', label: '강남점' }, { value: 'SS', label: '성수점' }], for: { region: 'SEOUL' } });
  await t.send({ type: 'form', values: { region: 'GYEONGGI', branch: 'PG' } });
  const s = await state();
  assert.equal(s.vars.branch_label, '판교점');
  assert.equal(s.vars.region_label, '경기', '지역 표시명도 보관한 지역 목록에서');
  assert.equal((await formMsg()).closed, 'done');
});

test('줄 꺼내기 — 배열이 아니면 오류, 저장값 빈 줄 · 겹친 줄 버림, 100자 · 태그 제거, 101줄은 100개로', async () => {
  const tool = (id: string, path: string): ApiTool => ({ id, name: id, desc: '', method: 'GET', url: `${base}${path}`, inputs: [], outputs: [] });
  const f = (key: string, toolId: string) => ({ key, label: key, type: 'radio', required: false, visible: null, source: { tool: toolId, inputs: {}, list: 'items', value: 'id', label: 'name' } });
  const { formOf, state, load } = await optionsTalk([f('a', 'notlist'), f('b', 'dup'), f('c', 'many')], [tool('notlist', '/notlist'), tool('dup', '/dup'), tool('many', '/rows?n=101')]);
  await load('a');
  assert.equal(formOf().remote!.a.state, 'error');
  await load('b');
  assert.deepEqual(formOf().remote!.b.choices, [{ value: 'a', label: 'A' }, { value: 'x'.repeat(100), label: 'y'.repeat(100) }, { value: '7', label: '7' }]);
  await load('c');
  const c = formOf().remote!.c.choices!;
  assert.equal(c.length, 100);
  assert.deepEqual(c[0], { value: 'v0', label: '이름 0' });
  assert.ok((await state()).trace.some((x) => x.text === 'many → 100개 · 100개로 자름'));
});

test('기다리는 폼이 아님 · 없는 항목 · source 없는 항목은 409, 상한을 넘는 값은 422', async () => {
  const { t, app, load } = await optionsTalk([REGION, CODE]);
  await assert.rejects(load('code'), /409/);
  await assert.rejects(load('nope'), /409/);
  const long = await app.inject({ method: 'POST', url: `/v1/sessions/${t.id}/input`, payload: { type: 'form_options', field: 'region', values: { region: 'x'.repeat(501) } } });
  assert.equal(long.statusCode, 422);
  const bad = await app.inject({ method: 'POST', url: `/v1/sessions/${t.id}/input`, payload: { type: 'form_options', field: 'Region!' } });
  assert.equal(bad.statusCode, 422);
  await t.send({ type: 'form_exit' });
  await assert.rejects(load('region'), /409/);
});

test('제출 — 보관과 같은 상위값이면 다시 부르지 않고 통과, 표시명은 목록의 것(화면이 보낸 label 무시), 완료 뒤 remote 없음 · closedBy done', async () => {
  const { t, formOf, state, formMsg, load } = await optionsTalk([REGION, BRANCH]);
  await load('region');
  await load('branch', { region: 'SEOUL' });
  const calls = (await formMsg()).remote!.calls;
  await t.send({ type: 'form', values: { region: 'SEOUL', branch: 'SS', branch_label: '가짜점', region_label: '가짜' } });
  const s = await state();
  assert.equal(s.vars.branch, 'SS');
  assert.equal(s.vars.branch_label, '성수점');
  assert.equal(s.vars.region_label, '서울');
  assert.equal(t.botTexts().at(-1), '성수점(SS)로 정했어요.');
  assert.ok(!s.trace.some((x) => x.text.includes('제출 때 다시 불러옴')), `부른 횟수 ${calls} 그대로`);
  const m = await formMsg();
  assert.equal(m.remote, undefined);
  assert.equal(m.closed, 'done');
  assert.equal(formOf().remote, undefined);
  assert.equal(formOf().closedBy, 'done');
});

test('제출 — 보관과 다른 상위값이면 서버가 다시 부르고, 목록 밖 값은 그 항목 오류 · 저장 안 됨 · 폼 유지', async () => {
  const { t, formOf, state, load } = await optionsTalk([REGION, BRANCH]);
  await load('region');
  await load('branch', { region: 'SEOUL' });
  await t.send({ type: 'form', values: { region: 'GYEONGGI', branch: 'GN' } });
  assert.equal(formOf().errors.branch, '목록에서 다시 골라 주세요.');
  assert.equal((await state()).wait?.type, 'form');
  assert.equal((await state()).vars.branch, undefined);
  assert.ok((await state()).trace.some((x) => x.text === '예시 · 지점 목록 → 1개 (제출 때 다시 불러옴)'));
  await t.send({ type: 'form', values: { region: 'GYEONGGI', branch: 'PG' } });
  assert.equal((await state()).vars.branch_label, '판교점');

  const other = await optionsTalk([REGION, BRANCH]);
  await other.t.send({ type: 'form', values: { region: 'BUSAN', branch: 'GN' } });
  assert.equal(other.formOf().errors.region, '목록에서 다시 골라 주세요.', '조회 없이 내도 서버가 불러 본다');
  assert.equal(other.formOf().errors.branch, undefined, '상위가 통과하지 못하면 하위는 보지 않는다');
});

test('제출 — 다시 부르기가 실패하면 그 항목 오류, 저장 안 됨', async () => {
  const flaky: ApiTool = { id: 'flaky', name: 'flaky', desc: '', method: 'GET', url: 'https://sample-api.invalid/branches?region=ERROR', inputs: [], outputs: [] };
  const f = { key: 'pick', label: '고르기', type: 'select', required: true, visible: null, source: { tool: 'flaky', inputs: {}, list: 'branches', value: 'code', label: 'name' } };
  const { t, formOf, state } = await optionsTalk([f], [flaky]);
  await t.send({ type: 'form', values: { pick: 'GN' } });
  assert.equal(formOf().errors.pick, '목록을 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요.');
  assert.equal((await state()).wait?.type, 'form');
});

test('원본 보내기가 꺼진 도구는 입력을 가려 보내고, 대화 변수도 입력으로 쓴다', async () => {
  const echo = (raw: boolean): ApiTool => ({ id: `echo${raw}`, name: 'echo', desc: '', method: 'GET', url: `${base}/echo?q={값}`, inputs: [{ label: '값', req: true }], outputs: [], raw });
  const f = (raw: boolean) => ({ key: `e${raw}`, label: 'e', type: 'select', required: false, visible: null, source: { tool: `echo${raw}`, inputs: { 값: 'contact' }, list: 'items', value: 'id' } });
  const { formOf, load } = await optionsTalk([f(false), f(true)], [echo(false), echo(true)], { contact: '01012345678' });
  await load('efalse');
  assert.ok(!lastUrl.includes('01012345678'));
  assert.notEqual(formOf().remote!.efalse.choices![0].value, '01012345678');
  await load('etrue');
  assert.equal(formOf().remote!.etrue.choices![0].value, '01012345678');
  assert.deepEqual(formOf().remote!.etrue.for, {}, '대화 변수 값은 for 에 싣지 않는다');
});

test('허용 호스트 밖 등록 도구 · 없는 도구는 error', async () => {
  const outside: ApiTool = { id: 'outside', name: 'outside', desc: '', method: 'GET', url: 'https://example.invalid/x', inputs: [], outputs: [] };
  const f = (key: string, tool: string) => ({ key, label: key, type: 'select', required: false, visible: null, source: { tool, inputs: {}, list: '', value: 'id' } });
  const { formOf, load } = await optionsTalk([f('a', 'outside'), f('b', 'ghost')], [outside]);
  await load('a');
  assert.equal(formOf().remote!.a.state, 'error');
  await load('b');
  assert.equal(formOf().remote!.b.state, 'error');
});

test('closedBy — 나가기 · 검증 실패 · 인증 실패 · 다른 문의로 넘어감, 나가면 remote 를 지운다', async () => {
  const exit = await optionsTalk([REGION]);
  await exit.load('region');
  await exit.t.send({ type: 'form_exit' });
  assert.equal((await exit.formMsg()).closed, 'exit');
  assert.equal((await exit.formMsg()).remote, undefined);
  assert.equal(exit.formOf().closedBy, 'exit');

  const opened = await optionsTalk([REGION]);
  assert.equal(opened.formOf().closedBy, undefined, '열린 폼에는 없다');
  await opened.load('region');
  await opened.t.say('상담사 연결해 주세요');
  assert.equal(opened.formOf().closedBy, 'abandoned');
  assert.equal((await opened.formMsg()).remote, undefined);

  const COUPON = { tool: 'sample_coupon', inputs: { '쿠폰 번호': 'code' }, pass: { path: 'result', value: 'OK' }, messagePath: 'message', maxTries: 1 };
  const checked = await optionsTalkCfg({ fields: [CODE], check: COUPON });
  await checked.t.send({ type: 'form', values: { code: 'USED10' } });
  assert.equal(checked.formOf().closedBy, 'check_fail');

  const verify = await optionsTalkCfg({ fields: [{ key: 'phone', label: '휴대폰', type: 'phone_verify', required: true, visible: null, verify: { tries: 1 } }] });
  await verify.t.send({ type: 'send_code', field: 'phone', phone: '01012345678' });
  await verify.t.send({ type: 'check_code', field: 'phone', code: 'x' });
  assert.equal(verify.formOf().closedBy, 'verify_fail');
});

test('저장 규칙(5.4) — 선택 항목만 · 도구 · 입력 · 앞 항목 · 가린 항목 · 상위 입력 · 경로 · 0건 문구, 공개 검사는 보기가 없어도 통과', () => {
  const errs = (fields: unknown[]) => formCfgErrors({ fields }, '「폼」');
  assert.deepEqual(errs([REGION, BRANCH]), []);
  assert.deepEqual(formPublishErrors({ fields: [REGION, BRANCH] }, '「폼」'), []);
  assert.ok(errs([{ ...REGION, type: 'text' }]).includes('「폼」 「지역」은 선택 · 날짜 항목만 API 로 불러올 수 있습니다'));
  assert.ok(errs([{ ...REGION, source: { ...REGION.source, tool: '' } }]).includes('「폼」 「지역」의 API 도구를 골라 주세요'));
  assert.ok(errs([{ ...REGION, source: { ...REGION.source, inputs: { a: 'Bad Name' } } }]).includes('「폼」 「지역」의 API 입력은 10개까지이고 항목 · 변수 이름만 넣을 수 있습니다'));
  assert.ok(errs([{ ...REGION, source: { ...REGION.source, inputs: Object.fromEntries(Array.from({ length: 11 }, (_v, i) => [`i${i}`, `v${i}`])) } }]).includes('「폼」 「지역」의 API 입력은 10개까지이고 항목 · 변수 이름만 넣을 수 있습니다'));
  assert.ok(errs([{ ...REGION, source: { ...REGION.source, inputs: { a: 'branch' } } }, { ...BRANCH, parent: '', source: { ...BRANCH.source, inputs: {} } }]).includes('「폼」 「지역」의 API 입력은 앞에 있는 항목만 쓸 수 있습니다'));
  assert.ok(errs([{ ...CODE, mask: 'name' }, { ...REGION, source: { ...REGION.source, inputs: { a: 'code' } } }]).includes('「폼」 「지역」의 API 입력에는 가리는 항목을 쓸 수 없습니다'));
  assert.ok(errs([REGION, { ...BRANCH, source: { ...BRANCH.source, inputs: {} } }]).includes('「폼」 「지점」은 상위 항목 「지역」을 API 입력에 넣어야 합니다'));
  assert.ok(errs([{ ...REGION, source: { ...REGION.source, value: '' } }]).includes('「폼」 「지역」의 응답 경로는 점으로 이은 영문 · 숫자 · 밑줄 100자까지입니다(예: data.items)'));
  assert.ok(errs([{ ...REGION, source: { ...REGION.source, list: 'a..b' } }]).includes('「폼」 「지역」의 응답 경로는 점으로 이은 영문 · 숫자 · 밑줄 100자까지입니다(예: data.items)'));
  assert.ok(errs([{ ...REGION, source: { ...REGION.source, emptyText: '가'.repeat(61) } }]).includes('「폼」 「지역」의 0건 문구는 60자까지입니다'));
  // 상위가 API 인 직접 입력 하위 — 상위값 검사를 건너뛴다
  assert.deepEqual(errs([REGION, { key: 'room', label: '방', type: 'radio', required: false, visible: null, parent: 'region', choices: [{ value: 'A', label: 'A', parent: 'SEOUL' }] }]), []);
  // {key}_label 은 늘 만든다 — 겹침 검사에 들어간다
  assert.ok(errs([REGION, { ...CODE, key: 'region_label' }]).includes('「폼」의 저장 이름 「region_label」가 겹칩니다'));
});

test('문제 탭 — 선택지 도구가 봇에 없음 · 필수 입력을 잇지 않음', () => {
  const snap = fixture();
  const flow = (fields: unknown[]): Flow => ({ id: 'f1', name: '흐름', kind: '일반', active: true, graph: { nodes: [{ id: 's', type: 'start', title: '시작', cfg: { intent: '' }, x: 0, y: 0 }, { id: 'f', type: 'form', title: '폼', cfg: { title: '폼', fields }, x: 0, y: 0 }], edges: [] }, saved: { nodes: [], edges: [] }, savedName: '흐름', live: null, updated: '', dirty: false });
  const bot = (fields: unknown[]): Bot => ({ ...toBot(snap as Snapshot), flows: [flow(fields)] });
  const texts = (fields: unknown[]) => { const b = bot(fields); return problems(b.flows[0], b).map((p) => p.text); };
  assert.ok(texts([{ ...REGION, source: { ...REGION.source, tool: 'ghost' } }]).includes('「폼」 「지역」: 선택지 API 도구 「ghost」가 이 봇의 API 도구에 없습니다'));
  assert.ok(texts([REGION, { ...BRANCH, parent: '', source: { ...BRANCH.source, inputs: {} } }]).includes('「폼」 「지점」: 선택지 API 의 필수 입력 「지역」이 연결되지 않았습니다'));
});

test('시험 호출 /internal/preview/options — 꺼낸 보기 앞 10개 · 개수 · 상태, 0건 · 오류 까닭', async () => {
  const { app } = await serve();
  const call = (field: unknown, inputs: Record<string, string> = {}) => app.inject({ method: 'POST', url: '/internal/preview/options', headers: { 'x-internal-secret': SECRET }, payload: { snapshot: fixture(), field, inputs } });
  const ok = await call(REGION);
  assert.equal(ok.statusCode, 200);
  const got = ok.json<{ state: string; count: number; choices: unknown[]; status: number; body: { regions: unknown[] } }>();
  assert.deepEqual({ ...got, choices: got.choices.length, body: got.body.regions.length }, { state: 'ok', count: 5, choices: 5, status: 200, body: 5 });
  assert.deepEqual((await call(BRANCH, { 지역: 'JEJU' })).json(), { state: 'empty', count: 0, choices: [], text: '이 지역에는 아직 지점이 없어요.', status: 200, body: { branches: [] } });
  const error = (await call(BRANCH, { 지역: 'ERROR' })).json();
  assert.equal(error.state, 'error');
  assert.equal(error.why, '500');
  assert.equal((await call({ key: 'x', type: 'select' })).statusCode, 422);
});

/* ── 출처 공통(4-2) — 성공 조건 · 응답 보기 · 함께 저장할 값 ── */

const ownTool = (id: string, path: string): ApiTool => ({ id, name: id, desc: '', method: 'GET', url: `${base}${path}`, inputs: [], outputs: [] });
const SHOP = (extra: Record<string, unknown> = {}) => ({ key: 'branch', label: '지점', type: 'radio', required: true, visible: null, source: { tool: 'shops', inputs: {}, list: 'items', value: 'id', label: 'name', ...extra } });

test('성공 조건 — 일치면 지금처럼 목록, 불일치 · 경로 없음은 error(문구는 지금 오류와 같음, 실행 기록 「성공 조건 불일치」), 비운 옛 설정은 지금과 같다', async () => {
  const run = async (path: string, ok: unknown) => {
    const { formOf, state, load } = await optionsTalk([SHOP(ok === undefined ? {} : { ok })], [ownTool('shops', path)]);
    await load('branch');
    return { remote: formOf().remote!.branch, trace: (await state()).trace.map((x) => x.text) };
  };
  assert.equal((await run('/okrows?code=0', { path: 'result.code', value: '0' })).remote.state, 'ok');
  assert.equal((await run('/okrows?code=0', { path: 'result.flag', value: 'true' })).remote.state, 'ok');
  const miss = await run('/okrows?code=9', { path: 'result.code', value: '0' });
  assert.deepEqual([miss.remote.state, miss.remote.text], ['error', '목록을 불러오지 못했어요. 다시 시도해 주세요.']);
  assert.ok(miss.trace.includes('shops → 오류 · 200 · 성공 조건 불일치(result.code = 9)'), miss.trace.join('\n'));
  const none = await run('/okrows', { path: 'result.nope', value: '0' });
  assert.ok(none.trace.includes('shops → 오류 · 200 · 성공 조건 불일치(result.nope = 없음)'));
  // 비운 설정(경로 · 값 둘 다 빔)과 칸이 없는 옛 설정은 2xx + 배열이면 성공
  assert.equal((await run('/okrows?code=9', { path: '', value: '' })).remote.state, 'ok');
  assert.equal((await run('/okrows?code=9', undefined)).remote.state, 'ok');
});

test('함께 저장할 값 — 제출 때 서버가 고른 줄에서 꺼낸 값만 저장, 화면이 보낸 같은 이름은 무시, 객체 · 501자 · 빈 값은 저장 안 함', async () => {
  const keep = [{ path: 'tel', key: 'branch_tel' }, { path: 'no', key: 'branch_no' }, { path: 'info', key: 'branch_info' }, { path: 'long', key: 'branch_long' }, { path: 'blank', key: 'branch_blank' }];
  const { t, state, formMsg, load } = await optionsTalk([SHOP({ keep })], [ownTool('shops', '/okrows')]);
  await load('branch');
  // 보관 줄에는 value · label · keep 만(줄 전체를 두지 않는다)
  assert.deepEqual((await formMsg()).remote!.by.branch.rows[0], { value: 'GN', label: '강남점', keep: { branch_tel: '02-555-0101', branch_no: '12' } });
  await t.send({ type: 'form', values: { branch: 'GN', branch_tel: '010-0000-0000', branch_info: '가짜' } });
  const v = (await state()).vars;
  assert.equal(v.branch_tel, '02-555-0101');
  assert.equal(v.branch_no, '12');
  for (const k of ['branch_info', 'branch_long', 'branch_blank']) assert.equal(v[k], undefined, k);
});

test('함께 저장할 값 — 보관이 없으면 제출 때 다시 불러 꺼내고, 숨겨진 항목이면 저장하지 않는다', async () => {
  const keep = [{ path: 'tel', key: 'branch_tel' }];
  const again = await optionsTalk([SHOP({ keep })], [ownTool('shops', '/okrows')]);
  await again.t.send({ type: 'form', values: { branch: 'SS' } });
  assert.equal((await again.state()).vars.branch_tel, '02-555-0202');
  const gate = { key: 'want', label: '지점 고르기', type: 'radio', required: true, visible: null, choices: [{ value: 'y', label: '예' }, { value: 'n', label: '아니오' }] };
  const hidden = await optionsTalk([gate, { ...SHOP({ keep }), required: false, visible: { target: 'want', op: 'eq', value: 'y' } }], [ownTool('shops', '/okrows')]);
  await hidden.t.send({ type: 'form', values: { want: 'n', branch: 'GN' } });
  const s = await hidden.state();
  assert.equal(s.vars.want, 'n');
  assert.equal(s.vars.branch_tel, undefined);
});

test('저장 규칙 — 성공 조건 · 함께 저장할 값(개수 · 경로 · 이름 · 겹침)', () => {
  const errs = (fields: unknown[], check?: unknown) => formCfgErrors({ fields, ...(check ? { check } : {}) }, '「폼」');
  const PATH = '「폼」 「지역」의 응답 경로는 점으로 이은 영문 · 숫자 · 밑줄 100자까지입니다(예: data.items)';
  const with_ = (extra: Record<string, unknown>) => [{ ...REGION, source: { ...REGION.source, ...extra } }];
  assert.deepEqual(errs(with_({ ok: { path: 'result.code', value: '0' }, keep: [{ path: 'tel', key: 'region_tel' }] })), []);
  assert.deepEqual(errs(with_({ ok: { path: '', value: '' }, keep: [] })), []);
  assert.ok(errs(with_({ ok: { path: 'result.code', value: '' } })).includes('「폼」 「지역」의 성공 조건 값을 적어 주세요(경로를 비우면 2xx 이고 목록이 배열이면 성공)'));
  assert.ok(errs(with_({ ok: { path: 'a', value: 'x'.repeat(101) } })).includes('「폼」 「지역」의 성공 조건 값은 100자까지입니다'));
  assert.ok(errs(with_({ ok: { path: 'a b', value: '1' } })).includes(PATH));
  assert.ok(errs(with_({ keep: [{ path: 'a..b', key: 'k' }] })).includes(PATH));
  assert.ok(errs(with_({ keep: Array.from({ length: 11 }, (_v, i) => ({ path: 'a', key: `k${i}` })) })).includes('「폼」 「지역」에서 함께 저장할 값은 10개까지입니다'));
  assert.ok(errs(with_({ keep: [{ path: '', key: 'tel' }] })).includes('「폼」 「지역」에서 함께 저장할 값 「tel」의 경로가 비어 있습니다'));
  for (const key of ['Tel', 'sys_tel', '']) assert.ok(errs(with_({ keep: [{ path: 'a', key }] })).includes(`「폼」 「지역」에서 함께 저장할 이름 「${key}」은 영문 소문자로 시작하는 영문 소문자 · 숫자 · 밑줄이어야 합니다(sys_ 제외)`), key);
  // 겹침 — 항목 키 · 파생 키 · 다른 keep · 제출 시 검증 변수
  const dup = (k: string) => `「폼」의 저장 이름 「${k}」가 겹칩니다`;
  assert.ok(errs([CODE, ...with_({ keep: [{ path: 'a', key: 'code' }] })]).includes(dup('code')));
  assert.ok(errs(with_({ keep: [{ path: 'a', key: 'region_label' }] })).includes(dup('region_label')));
  assert.ok(errs(with_({ keep: [{ path: 'a', key: 'tel' }, { path: 'b', key: 'tel' }] })).includes(dup('tel')));
  assert.ok(errs([...with_({ keep: [{ path: 'a', key: 'region_label2' }] }), { ...CODE, key: 'region_label2' }]).includes(dup('region_label2')));
  assert.ok(errs(with_({ keep: [{ path: 'a', key: 'tel' }] }), { tool: 'sample_coupon', inputs: {}, pass: { path: '', value: '' }, map: [{ path: 'x', key: 'tel' }] }).includes(dup('tel')));
});

test('keepVars — 「저장되는 변수」에 함께 저장할 이름', () => {
  assert.deepEqual(keepVars(formSpec({ fields: [{ ...REGION, source: { ...REGION.source, keep: [{ path: 'tel', key: 'region_tel' }, { path: 'x', key: '' }] } }] })), [{ key: 'region_tel', label: '「지역」 줄의 tel' }]);
});

test('시험 호출 응답 보기 — 가린 값 · 8KB 자름(bodyCut) · 오류 응답 본문 · JSON 아님은 본문 없음 · 성공 조건 불일치 · 줄의 keep', async () => {
  const { app } = await serve();
  setToolHosts(['127.0.0.1']); setPrivateHosts(['127.0.0.1']);
  const tools = [ownTool('phone', '/phone'), ownTool('big', '/big'), ownTool('fail', '/fail'), ownTool('plain', '/plain'), ownTool('shops', '/okrows?code=3')];
  const call = (tool: string, extra: Record<string, unknown> = {}) => app.inject({ method: 'POST', url: '/internal/preview/options', headers: { 'x-internal-secret': SECRET }, payload: { snapshot: { ...fixture(), tools }, field: SHOP({ tool, ...extra }), inputs: {} } }).then((r) => r.json());
  const phone = await call('phone');
  assert.deepEqual(phone.body, { items: [{ id: 'a', name: '담당 [휴대폰 번호]', mail: '[이메일]' }] });
  assert.equal(phone.status, 200);
  assert.equal(phone.choices[0].label, '담당 010-1234-5678', '보기는 지금처럼(가리는 것은 응답 보기만)');
  const big = await call('big');
  assert.equal(big.bodyCut, true);
  assert.ok(new TextEncoder().encode(JSON.stringify(big.body)).length <= 8192);
  assert.ok(big.body.items.length > 10 && big.body.items.length < 400);
  assert.equal(big.count, 100);
  const fail = await call('fail');
  assert.deepEqual([fail.state, fail.status, fail.body], ['error', 400, { error: { message: '지역 값이 틀렸습니다' } }]);
  const plain = await call('plain');
  assert.equal(plain.state, 'error');
  assert.equal(plain.body, undefined);
  const miss = await call('shops', { ok: { path: 'result.code', value: '0' } });
  assert.deepEqual([miss.state, miss.why], ['error', '200 · 성공 조건 불일치(result.code = 3)']);
  assert.equal(miss.body.result.code, 3);
  const kept = await call('shops', { keep: [{ path: 'tel', key: 'branch_tel' }] });
  assert.deepEqual(kept.choices[0], { value: 'GN', label: '강남점', keep: { branch_tel: '02-555-0101' } });
});

test('시험 호출 /internal/preview/tool — 등록 도구 · 예시 API 도구는 응답 보기(가린 값)를 함께', async () => {
  const { app } = await serve();
  setToolHosts(['127.0.0.1']); setPrivateHosts(['127.0.0.1']);
  const tools = [ownTool('phone', '/phone')];
  const call = (tool: string) => app.inject({ method: 'POST', url: '/internal/preview/tool', headers: { 'x-internal-secret': SECRET }, payload: { snapshot: { ...fixture(), tools }, tool, inputs: {} } }).then((r) => r.json());
  const own = await call('phone');
  assert.deepEqual([own.result, own.status, own.body], ['성공', 200, { items: [{ id: 'a', name: '담당 [휴대폰 번호]', mail: '[이메일]' }] }]);
  const sample = await call('sample_regions');
  assert.equal(sample.status, 200);
  assert.equal(sample.body.regions.length, 5);
  // 검증에 쓰는 도구(POST)도 같은 응답 보기 — 제출 시 검증 · 단계 검증 설정이 경로를 눌러 넣는다
  const check = await call('sample_company');
  assert.deepEqual([check.result, check.status, check.body], ['성공', 200, { result: 'OK', company: { name: '' } }]);
  assert.equal(check.bodyCut, undefined);
});

test('bodyShown — 작은 값은 그대로, 긴 글자 하나는 잘라 담고, 늘 8KB 안', () => {
  assert.deepEqual(bodyShown({ status: 200, data: [1, 'a', null, { b: true }] }), { status: 200, body: [1, 'a', null, { b: true }] });
  const long = bodyShown({ status: 200, data: { text: '가'.repeat(5000) } });
  assert.equal(long.bodyCut, true);
  const size = new TextEncoder().encode(JSON.stringify(long.body)).length;
  assert.ok(size <= 8192 && size > 8000, String(size));
  const deep = bodyShown({ status: 200, data: Array.from({ length: 50 }, () => Array.from({ length: 50 }, (_v, i) => ({ k: i, s: 'x'.repeat(20) }))) });
  assert.ok(new TextEncoder().encode(JSON.stringify(deep.body)).length <= 8192);
});
