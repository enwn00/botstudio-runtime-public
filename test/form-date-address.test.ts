// 입력 폼의 API 날짜(D)와 주소 찾기(E) — 날짜 항목이 고를 수 있는 날을 등록 API 도구로 불러오고, 주소 항목이 도구로 주소를 찾는다.
// 날짜: 형식 넷 읽기 · 못 읽는 줄 버림 · 366개 · 상위 연동 · 제출 재검증(목록 밖 거부) · 지난 날 설정 무시. 주소: 검색 · 0건 · 실패 · 짧은 검색어 · 30번 한도(선택지와 함께) · 검색어를 남기지 않음.
// 저장 규칙 · 문제 탭 · 시험 호출(/internal/preview/options · /internal/preview/address), 예시 API 도구 둘.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { formCfgErrors } from '../src/engine/form.ts';
import { dateAs } from '../src/engine/engine.ts';
import { problems } from '../src/engine/rules.ts';
import { sampleApi, setSampleNow, setSampleSlowMs } from '../src/fetch/sample-api.ts';
import { setToolHosts } from '../src/engine/context.ts';
import { setPrivateHosts } from '../src/fetch/safe-fetch.ts';
import { isoDay, kstDay } from '../src/engine/when.ts';
import type { ViewMessage } from '../src/conversation.ts';
import { toBot, type Snapshot } from '../src/snapshot.ts';
import type { ApiTool, Bot, Flow } from '../src/engine/types.ts';
import { SECRET, fixture, serve, talk } from './helpers.ts';

const day = (n: number) => isoDay(new Date(kstDay().getTime() + n * 86_400_000));
const dotted = (iso: string) => iso.replaceAll('-', '.');
let api: Server;
let base = '';
/** 시험용 바깥 API — /dates?b=…(지점마다 다른 날), /mixed(형식이 섞인 줄), /many(400일) */
before(async () => {
  setSampleSlowMs(0);
  api = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const json = (status: number, data: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    const b = url.searchParams.get('b') ?? '';
    if (url.pathname === '/dates') return json(200, { list: b === 'GN' ? [{ d: dotted(day(1)) }, { d: dotted(day(3)) }, { d: dotted(day(-1)) }] : b === 'SS' ? [{ d: dotted(day(2)) }] : [] });
    if (url.pathname === '/mixed') return json(200, { list: [{ d: '2027.01.05' }, { d: '2027-01-06' }, { d: '2027.02.30' }, { d: '2027.1.7' }, { d: 20270108 }, { d: '2027.01.05' }, { d: { x: 1 } }] });
    if (url.pathname === '/many') return json(200, { list: Array.from({ length: 400 }, (_v, i) => ({ d: isoDay(new Date(Date.UTC(2027, 0, 1 + i))) })) });
    json(404, {});
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  setToolHosts(['127.0.0.1']);
  setPrivateHosts(['127.0.0.1']);
});
after(() => { api.close(); setToolHosts([]); setPrivateHosts([]); setSampleSlowMs(3000); setSampleNow(() => new Date()); });

const tool = (id: string, path: string, inputs: ApiTool['inputs'] = []): ApiTool => ({ id, name: id, desc: '', method: 'GET', url: `${base}${path}`, inputs, outputs: [] });
const BRANCH = { key: 'branch', label: '지점', type: 'radio', required: true, visible: null, choices: [{ value: 'GN', label: '강남점' }, { value: 'SS', label: '성수점' }] };
const DAY = (extra: Record<string, unknown> = {}) => ({ key: 'when', label: '날짜', type: 'date', required: true, visible: null, parent: 'branch', source: { tool: 'days', inputs: { 지점: 'branch' }, list: 'list', value: 'd', label: '', dateFormat: 'YYYY.MM.DD', ...extra } });
const HOME = { key: 'home', label: '주소', type: 'address', required: true, visible: null, search: { tool: 'sample_address', input: '검색어', list: 'results', road: 'road', zip: 'zip', sub: 'jibun' } };

async function formTalk(fields: unknown[], tools: ApiTool[] = []) {
  const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
  const snap = fixture();
  const flow = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'a', type: 'start', title: '시작', cfg: {} },
        { id: 'f', type: 'form', title: '예약', cfg: { title: '예약', desc: '', fields } },
        { id: 'ok', type: 'end', title: '끝', cfg: { text: '{when}({when_iso}) {home}' } },
        { id: 'no', type: 'end', title: '나감', cfg: { text: '' } },
      ],
      edges: [e('p0', 'a', '다음', 'f'), e('c1', 'f', '완료', 'ok'), e('c3', 'f', '나가기', 'no')],
    },
  };
  const { app, store } = await serve({ ...snap, tools, intro: { ...snap.intro, use: false }, flows: [flow] } as unknown as Snapshot);
  setToolHosts(['127.0.0.1']); setPrivateHosts(['127.0.0.1']);
  const t = await talk(app);
  const formOf = () => t.view().messages.findLast((m) => m.type === 'form') as Extract<ViewMessage, { type: 'form' }>;
  const state = async () => (await store.session(t.id))!.state;
  const load = (field: string, values: Record<string, string> = {}) => t.send({ type: 'form_options', field, values });
  const find = (field: string, query: string) => t.send({ type: 'form_address', field, query });
  return { t, app, formOf, state, load, find };
}

/* ── D. API 날짜 ── */

test('날짜 형식 넷 읽기 — 형식이 다르거나 없는 날이면 빈 값', () => {
  assert.equal(dateAs('2027-01-05', ''), '2027-01-05');
  assert.equal(dateAs('2027-01-05', 'YYYY-MM-DD'), '2027-01-05');
  assert.equal(dateAs('20270105', 'YYYYMMDD'), '2027-01-05');
  assert.equal(dateAs('2027.01.05', 'YYYY.MM.DD'), '2027-01-05');
  assert.equal(dateAs('2027/01/05', 'YYYY/MM/DD'), '2027-01-05');
  for (const [text, fmt] of [['2027.01.05', 'YYYY-MM-DD'], ['2027.02.30', 'YYYY.MM.DD'], ['2027.1.5', 'YYYY.MM.DD'], ['20271305', 'YYYYMMDD'], ['', 'YYYY-MM-DD']]) assert.equal(dateAs(text, fmt), '', `${text} ${fmt}`);
});

test('API 날짜 조회 — 형식대로 읽어 YYYY-MM-DD 로, 못 읽는 줄 · 겹친 날 · 객체는 버리고 366개까지, 0건은 날짜 기본 문구', async () => {
  const { formOf, state, load } = await formTalk([{ ...DAY({ tool: 'mixed', inputs: {} }), parent: '' }, { ...DAY({ tool: 'many', inputs: {}, dateFormat: '' }), key: 'later', label: '나중', parent: '' }, { ...DAY({ tool: 'days', inputs: {} }), key: 'none', label: '없음', parent: '' }], [tool('mixed', '/mixed'), tool('many', '/many'), tool('days', '/dates?b=XX')]);
  await load('when');
  assert.deepEqual(formOf().remote!.when.choices, [{ value: '2027-01-05', label: '2027-01-05' }]);
  await load('later');
  assert.equal(formOf().remote!.later.choices!.length, 366);
  assert.ok((await state()).trace.some((x) => x.text === 'many → 366개 · 366개로 자름'));
  await load('none');
  assert.deepEqual([formOf().remote!.none.state, formOf().remote!.none.text], ['empty', '고를 수 있는 날짜가 없어요.']);
  // 화면에는 날짜 항목도 remote 로(지난 날 설정 range 는 싣지 않는다)
  const f = formOf().fields.find((x) => x.key === 'when')!;
  assert.deepEqual([f.remote, f.range], [true, undefined]);
});

test('API 날짜 상위 연동 — 지점을 바꾸면 다시 부르고, 제출은 그 목록 안의 날만(화면을 거치지 않은 요청도), 지난 날도 API 가 주면 받는다', async () => {
  const { t, formOf, state, load } = await formTalk([BRANCH, { ...DAY(), range: 'future' }], [tool('days', '/dates?b={지점}', [{ label: '지점', req: true }])]);
  await load('when', {});
  assert.equal(formOf().remote!.when.state, 'wait');
  await load('when', { branch: 'GN' });
  assert.deepEqual(formOf().remote!.when.choices!.map((c) => c.value), [day(1), day(3), day(-1)]);
  await load('when', { branch: 'SS' });
  assert.deepEqual(formOf().remote!.when.choices!.map((c) => c.value), [day(2)]);
  // 목록 밖(SS 에는 내일이 없다) — 그 항목 오류, 저장 안 됨
  await t.send({ type: 'form', values: { branch: 'SS', when: day(1) } });
  assert.equal(formOf().errors.when, '목록에서 다시 골라 주세요.');
  assert.equal((await state()).vars.when_iso, undefined);
  // 글자로 적은 같은 날도 같은 날로 본다 · 어제도 API 가 주면 받는다(지난 날 설정 무시)
  await t.send({ type: 'form', values: { branch: 'GN', when: day(-1) } });
  const s = await state();
  assert.equal(s.vars.when_iso, day(-1));
  assert.ok(!s.trace.some((x) => x.text.includes('제출 때 다시 불러옴')), 'GN 목록은 최근 입력 보관에 있어 다시 부르지 않는다');
});

test('예시 API 「예약 가능 날짜」 — 내일부터 6주, 일요일 · 쉬는 날 뺌, YYYY.MM.DD, NONE · ERROR · 모르는 지점', async () => {
  setSampleNow(() => new Date('2027-01-04T01:00:00Z')); // 한국 시각 월요일
  try {
    const got = (await sampleApi({ method: 'GET', url: 'https://sample-api.invalid/dates?branch=GN' })).data as { result: string; dates: { date: string; left: number }[] };
    assert.equal(got.result, 'OK');
    assert.equal(got.dates[0].date, '2027.01.05');
    assert.equal(got.dates.length, 36, '42일 중 일요일 6일을 뺌');
    assert.ok(got.dates.every((d) => new Date(d.date.replaceAll('.', '-')).getUTCDay() !== 0 && d.left >= 1 && d.left <= 5));
    const ss = (await sampleApi({ method: 'GET', url: 'https://sample-api.invalid/dates?branch=SS' })).data as { dates: unknown[] };
    assert.equal(ss.dates.length, 30, '토 · 일을 뺌');
    const byName = (await sampleApi({ method: 'GET', url: `https://sample-api.invalid/dates?branch=${encodeURIComponent('강남점')}` })).data as { dates: unknown[] };
    assert.deepEqual(byName.dates, got.dates, '지점 이름도 코드처럼 받음');
    const yd = (await sampleApi({ method: 'GET', url: `https://sample-api.invalid/dates?branch=${encodeURIComponent('여의도점')}` })).data as { dates: unknown[] };
    assert.equal(yd.dates.length, 30, '여의도점은 토 · 일을 뺌');
    assert.deepEqual((await sampleApi({ method: 'GET', url: 'https://sample-api.invalid/dates?branch=NONE' })).data, { result: 'OK', dates: [] });
    assert.equal((await sampleApi({ method: 'GET', url: 'https://sample-api.invalid/dates?branch=ERROR' })).status, 500);
    assert.equal((await sampleApi({ method: 'GET', url: 'https://sample-api.invalid/dates?branch=ZZ' })).status, 400);
  } finally { setSampleNow(() => new Date()); }
});

/* ── E. 주소 찾기 ── */

test('주소 찾기 — 결과 줄(도로명 · 우편번호 · 지번), 검색어는 대화 상태 · 실행 기록에 없음, 폼 값은 그대로', async () => {
  const { formOf, state, find } = await formTalk([HOME]);
  assert.equal(formOf().fields[0].search, true);
  await find('home', '  누리 로 ');
  const got = formOf().address!.home;
  assert.equal(got.state, 'ok');
  assert.deepEqual(got.rows![0], { road: '서울 가람구 누리로 12', zip: '00101', sub: '서울 가람구 누리동 101-3' });
  assert.equal(got.rows!.length, 2);
  const s = await state();
  assert.ok(s.trace.some((x) => x.text === '예시 · 주소 찾기 → 2건'), s.trace.map((x) => x.text).join('\n'));
  assert.ok(!JSON.stringify(s).includes('누리 로'), '검색어가 대화 상태에 없다');
  assert.equal(s.msgs.findLast((m) => m.who === 'form')!.values?.home ?? '', '');
});

test('주소 찾기 — 짧은 검색어 wait(부르지 않음) · 0건 · 실패, 30번 한도는 선택지와 함께 센다, 닫힌 폼에는 없다', async () => {
  const region = { key: 'region', label: '지역', type: 'select', required: false, visible: null, source: { tool: 'sample_regions', inputs: {}, list: 'regions', value: 'code', label: 'name' } };
  const { t, formOf, state, find, load } = await formTalk([region, HOME]);
  await find('home', '누');
  assert.deepEqual(formOf().address!.home, { state: 'wait', text: '두 글자 이상 적어 주세요.' });
  await find('home', '없는동네');
  assert.deepEqual(formOf().address!.home, { state: 'empty', text: '찾은 주소가 없어요. 도로명이나 건물 이름으로 다시 찾아 주세요.' });
  await find('home', 'ERROR');
  assert.deepEqual(formOf().address!.home, { state: 'error', text: '주소를 찾지 못했어요. 다시 찾아 주세요.' });
  assert.ok((await state()).trace.some((x) => x.text === '예시 · 주소 찾기 → 오류 · 500'));
  // 지금까지 부른 횟수 2(0건 · 오류 — 짧은 검색어는 세지 않음) + 28 = 30
  for (let i = 0; i < 28; i++) await find('home', '바람');
  await load('region');
  assert.equal(formOf().remote!.region.state, 'error', '31번째(선택지) — 주소 찾기와 같은 한도');
  await find('home', '바람');
  assert.deepEqual(formOf().address!.home, { state: 'error', text: '지금은 목록을 불러올 수 없어요. 잠시 뒤 처음부터 다시 해 주세요.', retry: false });
  await t.send({ type: 'form_exit' });
  assert.equal(formOf().address, undefined);
});

test('주소 찾기 — 기다리는 폼이 아님 · 없는 항목 · 찾기 없는 항목은 409, 61자 · 모양 틀림은 422. 찾기 없는 주소 항목은 지금과 같다', async () => {
  const plain = { ...HOME, key: 'office', label: '사무실', search: undefined };
  const { t, app, formOf, state, find } = await formTalk([HOME, plain]);
  assert.equal(formOf().fields[1].search, undefined);
  await assert.rejects(find('office', '누리'), /409/);
  await assert.rejects(find('nope', '누리'), /409/);
  const long = await app.inject({ method: 'POST', url: `/v1/sessions/${t.id}/input`, payload: { type: 'form_address', field: 'home', query: '가'.repeat(61) } });
  assert.equal(long.statusCode, 422);
  const bad = await app.inject({ method: 'POST', url: `/v1/sessions/${t.id}/input`, payload: { type: 'form_address', field: 'home' } });
  assert.equal(bad.statusCode, 422);
  await t.send({ type: 'form', values: { home: '서울 가람구 누리로 12', home_detail: '3층', home_zip: '00101', office: '어디든 1', office_detail: '', office_zip: '' } });
  const v = (await state()).vars;
  assert.deepEqual([v.home, v.home_detail, v.home_zip, v.office], ['서울 가람구 누리로 12', '3층', '00101', '어디든 1'], '고른 결과는 다시 검증하지 않는다');
  await assert.rejects(find('home', '누리'), /409/);
});

/* ── 저장 규칙 · 문제 탭 · 시험 호출 ── */

test('저장 규칙 — 날짜 출처(형식) · 주소 찾기(종류 · 도구 · 입력 · 경로 · 성공 조건)', () => {
  const errs = (fields: unknown[]) => formCfgErrors({ fields }, '「폼」');
  assert.deepEqual(errs([BRANCH, DAY()]), []);
  assert.deepEqual(errs([HOME]), []);
  assert.ok(errs([BRANCH, DAY({ dateFormat: 'DD.MM.YYYY' })]).includes('「폼」 「날짜」의 날짜 형식은 YYYY-MM-DD · YYYYMMDD · YYYY.MM.DD · YYYY/MM/DD 중 하나여야 합니다'));
  assert.ok(errs([{ ...DAY(), type: 'text', parent: '' }]).includes('「폼」 「날짜」은 선택 · 날짜 항목만 API 로 불러올 수 있습니다'));
  const S = (extra: Record<string, unknown>, type = 'address') => [{ ...HOME, type, search: { ...HOME.search, ...extra } }];
  const PATH = '「폼」 「주소」의 주소 찾기 응답 경로는 점으로 이은 영문 · 숫자 · 밑줄 100자까지입니다(예: results.road)';
  assert.ok(errs(S({}, 'text')).includes('「폼」 「주소」은 주소 항목만 주소 찾기를 쓸 수 있습니다'));
  assert.ok(errs(S({ tool: '' })).includes('「폼」 「주소」의 주소 찾기 도구를 골라 주세요'));
  assert.ok(errs(S({ input: '' })).includes('「폼」 「주소」의 주소 찾기 검색어를 넣을 도구 입력을 골라 주세요'));
  assert.ok(errs(S({ road: '' })).includes(PATH));
  assert.ok(errs(S({ sub: 'a..b' })).includes(PATH));
  assert.ok(errs(S({ ok: { path: 'a b', value: '1' } })).includes(PATH));
  assert.ok(errs(S({ ok: { path: 'result', value: '' } })).includes('「폼」 「주소」의 주소 찾기 성공 조건 값을 적어 주세요(경로를 비우면 2xx 이고 목록이 배열이면 성공)'));
  assert.ok(errs(S({ ok: { path: 'result', value: 'x'.repeat(101) } })).includes('「폼」 「주소」의 주소 찾기 성공 조건 값은 100자까지입니다'));
});

test('문제 탭 — 주소 찾기 도구가 봇에 없음 · 검색어 입력이 도구에 없음 · 검색어 말고 필수 입력', () => {
  const snap = fixture();
  const texts = (fields: unknown[], tools: ApiTool[] = []) => {
    const flow: Flow = { id: 'f1', name: '흐름', kind: '일반', active: true, graph: { nodes: [{ id: 's', type: 'start', title: '시작', cfg: { intent: '' }, x: 0, y: 0 }, { id: 'f', type: 'form', title: '폼', cfg: { title: '폼', fields }, x: 0, y: 0 }], edges: [] }, saved: { nodes: [], edges: [] }, savedName: '흐름', live: null, updated: '', dirty: false };
    const b: Bot = { ...toBot({ ...snap, tools } as Snapshot), flows: [flow] };
    return problems(b.flows[0], b).map((p) => p.text);
  };
  const S = (extra: Record<string, unknown>) => [{ ...HOME, search: { ...HOME.search, ...extra } }];
  assert.ok(!texts([HOME]).some((x) => x.includes('주소 찾기')));
  assert.ok(texts(S({ tool: 'ghost' })).includes('「폼」 「주소」: 주소 찾기 도구 「ghost」가 이 봇의 API 도구에 없습니다'));
  assert.ok(texts(S({ input: '주소' })).includes('「폼」 「주소」: 주소 찾기 도구에 입력 「주소」가 없습니다'));
  const two = tool('addr2', '/x?q={q}&k={key}', [{ label: 'q', req: true }, { label: 'key', req: true }]);
  assert.ok(texts(S({ tool: 'addr2', input: 'q' }), [two]).includes('「폼」 「주소」: 주소 찾기 도구의 필수 입력 「key」에 넣을 값이 없습니다(검색어 하나만 보냅니다)'));
});

test('시험 호출 — /internal/preview/address(결과 · 응답 보기 · 검색어 길이), /internal/preview/options 의 날짜 항목', async () => {
  const { app } = await serve();
  const address = (field: unknown, query: string) => app.inject({ method: 'POST', url: '/internal/preview/address', headers: { 'x-internal-secret': SECRET }, payload: { snapshot: fixture(), field, query } });
  const ok = (await address(HOME, '하늘')).json();
  assert.deepEqual([ok.state, ok.count, ok.rows[0].road, ok.status], ['ok', 2, '서울 미르구 하늘로 5', 200]);
  assert.equal(ok.body.results.length, 2);
  assert.equal((await address(HOME, 'ERROR')).json().why, '500');
  assert.equal((await address(HOME, '가')).statusCode, 422);
  assert.equal((await address({ ...HOME, search: undefined }, '하늘')).statusCode, 422);
  setSampleNow(() => new Date('2027-01-04T01:00:00Z'));
  try {
    const options = await app.inject({ method: 'POST', url: '/internal/preview/options', headers: { 'x-internal-secret': SECRET }, payload: { snapshot: fixture(), field: { ...DAY({ tool: 'sample_dates', list: 'dates', value: 'date' }), parent: '' }, inputs: { 지점: 'GN' } } });
    const got = options.json();
    assert.deepEqual([got.state, got.count, got.choices[0]], ['ok', 36, { value: '2027-01-05', label: '2027-01-05' }]);
    const none = (await app.inject({ method: 'POST', url: '/internal/preview/options', headers: { 'x-internal-secret': SECRET }, payload: { snapshot: fixture(), field: { ...DAY({ tool: 'sample_dates', list: 'dates', value: 'date' }), parent: '' }, inputs: { 지점: 'NONE' } } })).json();
    assert.equal(none.text, '고를 수 있는 날짜가 없어요.');
  } finally { setSampleNow(() => new Date()); }
});
