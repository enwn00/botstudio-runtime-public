// 입력 폼 단계형 시트(4-5) — [다음](form_step)은 그 단계만 검사하고 단계 검증을 부른다. 통과한 단계는 지문(HMAC)으로 기억해
// 같은 값이면 제출 때 다시 부르지 않고, 앞 단계를 고치면 다시 부른다. 제출 오류는 그 항목의 단계로 돌아가고, 나가면 아무것도 저장하지 않는다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setToolHosts } from '../src/engine/context.ts';
import { setPrivateHosts } from '../src/fetch/safe-fetch.ts';
import type { ViewMessage } from '../src/conversation.ts';
import type { Snapshot } from '../src/snapshot.ts';
import type { ApiTool } from '../src/engine/types.ts';
import { fixture, serve, talk } from './helpers.ts';

let api: Server;
let base = '';
let calls = 0;
before(async () => {
  // 사업자 확인 흉내 — 회사 이름이 「없음」이면 업무 실패, 아니면 정식 이름과 등급을 돌려준다
  api = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => { body += c.toString('utf8'); });
    req.on('end', () => {
      calls += 1;
      const company = String((JSON.parse(body || '{}') as { company?: string }).company ?? '');
      const out = company === '없음' ? { ok: 'N', message: '없는 회사예요.' } : { ok: 'Y', name: `${company} 주식회사`, grade: 'A' };
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
    });
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});
after(() => { api.close(); setToolHosts([]); setPrivateHosts([]); });

const bizTool = (): ApiTool => ({ id: 'biz', name: '사업자 확인', desc: '', method: 'POST', url: `${base}/biz`, body: '{"company":"{회사}"}', inputs: [{ label: '회사', req: true }], outputs: [] });
const F = (over: Record<string, unknown>) => ({ required: true, visible: null, type: 'text', ...over });
const FIELDS = [
  F({ key: 'company', label: '회사' }),
  F({ key: 'size', label: '규모', type: 'select', options: ['작음', '큼'] }),
  F({ key: 'memo', label: '큰 공간 요청', required: false, visible: { target: 'size', op: 'eq', value: '큼' } }),
  F({ key: 'contact', label: '연락처' }),
];
const STEP_CHECK = { tool: 'biz', inputs: { 회사: 'company' }, pass: { path: 'ok', value: 'Y' }, messagePath: 'message', map: [{ path: 'name', key: 'company' }, { path: 'grade', key: 'biz_grade' }], field: 'company' };
const STEPS = [
  { title: '회사', desc: '', keys: ['company', 'size'], check: STEP_CHECK },
  { title: '요청', desc: '', keys: ['memo'] },
  { title: '연락', desc: '', keys: ['contact'] },
];

async function stepTalk(cfg: Record<string, unknown> = { display: 'sheet', steps: STEPS }) {
  const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
  const snap = fixture();
  const flow = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'a', type: 'start', title: '시작', cfg: {} },
        { id: 'f', type: 'form', title: '입주 상담', cfg: { title: '입주 상담', desc: '', fields: FIELDS, ...cfg } },
        { id: 'ok', type: 'end', title: '끝', cfg: { text: '{company}({biz_grade}) 접수했어요.' } },
        { id: 'no', type: 'end', title: '나감', cfg: { text: '다음에 또 찾아 주세요.' } },
      ],
      edges: [e('c0', 'a', '다음', 'f'), e('c1', 'f', '완료', 'ok'), e('c2', 'f', '검증 실패', 'no'), e('c3', 'f', '나가기', 'no')],
    },
  };
  const { app, store } = await serve({ ...snap, tools: [bizTool()], intro: { ...snap.intro, use: false }, flows: [flow] } as unknown as Snapshot);
  setToolHosts(['127.0.0.1']); setPrivateHosts(['127.0.0.1']);
  const t = await talk(app);
  const formOf = () => t.view().messages.findLast((m) => m.type === 'form') as Extract<ViewMessage, { type: 'form' }>;
  const state = async () => (await store.session(t.id))!.state;
  const step = (n: number, values: Record<string, string>) => t.send({ type: 'form_step', step: n, values });
  return { t, app, formOf, state, step };
}
const sendRaw = (app: Awaited<ReturnType<typeof stepTalk>>['app'], id: string, body: unknown) => app.inject({ method: 'POST', url: `/v1/sessions/${id}/input`, payload: body as object });

test('[다음]은 그 단계만 검사하고, 숨은 단계를 건너뛰며, 변수는 저장하지 않는다 — 단계 검증이 고친 값은 화면에 넣는다', async () => {
  calls = 0;
  const { formOf, state, step } = await stepTalk();
  const first = formOf();
  assert.deepEqual([first.display, first.step, first.steps?.map((st) => st.keys)], ['sheet', 0, [['company', 'size'], ['memo'], ['contact']]]);
  assert.equal(JSON.stringify(first).includes('biz'), false, '단계 검증 설정은 싣지 않음');

  await step(0, { company: '', size: '작음' });
  assert.deepEqual([formOf().errors, formOf().step, calls], [{ company: '회사를 입력해 주세요.' }, 0, 0], '연락처(3단계)는 보지 않음');

  await step(0, { company: '봇스', size: '작음' });
  const moved = formOf();
  assert.deepEqual([moved.step, moved.values.company, moved.adjusted, calls], [2, '봇스 주식회사', ['company'], 1], '「큰 공간 요청」이 숨어 2단계를 건너뜀');
  const st = await state();
  assert.equal(st.vars.biz_grade, undefined, '[다음]은 변수를 저장하지 않음');
  assert.equal(JSON.stringify(st).includes('"passed":["'), true, '통과 지문을 남김');
});

test('통과한 단계는 같은 값이면 제출 때 다시 부르지 않고, 앞 단계를 고치면 다시 부른다(지문)', async () => {
  calls = 0;
  const same = await stepTalk();
  await same.step(0, { company: '봇스', size: '작음' });
  await same.step(0, { company: '봇스 주식회사', size: '작음' });
  assert.equal(calls, 1, '고쳐 넣은 값 그대로 다시 [다음] — 부르지 않음');
  await same.t.send({ type: 'form', values: { company: '봇스 주식회사', size: '작음', contact: '010-1234-5678' } });
  assert.equal(calls, 1, '제출 때도 부르지 않음');
  assert.equal(same.t.botTexts().at(-1), '봇스 주식회사(A) 접수했어요.', '단계 검증이 받은 값이 저장됨');

  calls = 0;
  const changed = await stepTalk();
  await changed.step(0, { company: '봇스', size: '작음' });
  await changed.t.send({ type: 'form', values: { company: '다른', size: '작음', contact: '010-1234-5678' } });
  assert.equal(calls, 2, '앞 단계 값을 바꿔 제출하면 단계 검증을 다시 부름');
  assert.equal(changed.t.botTexts().at(-1), '다른 주식회사(A) 접수했어요.');
});

test('제출 오류는 오류 항목 가운데 가장 앞 단계로 돌아가고, 단계 검증 실패 문구는 정한 항목 아래', async () => {
  calls = 0;
  const { t, formOf, step } = await stepTalk();
  await step(0, { company: '봇스', size: '작음' });
  await t.send({ type: 'form', values: { company: '봇스 주식회사', size: '', contact: '' } });
  assert.deepEqual([Object.keys(formOf().errors).sort(), formOf().step], [['contact', 'size'], 0]);

  await t.send({ type: 'form', values: { company: '없음', size: '작음', contact: '010-1234-5678' } });
  assert.deepEqual([formOf().errors, formOf().step, formOf().done], [{ company: '없는 회사예요.' }, 0, false], '단계 검증 업무 실패 → 그 단계');
});

test('나가면 [다음]에서 받은 값을 저장하지 않고, 범위 밖 · 앞서간 단계는 409', async () => {
  const { t, app, state, step } = await stepTalk();
  assert.equal((await sendRaw(app, t.id, { type: 'form_step', step: 2, values: {} })).statusCode, 409, '앞 단계를 마치기 전');
  assert.equal((await sendRaw(app, t.id, { type: 'form_step', step: 5, values: {} })).statusCode, 422, '단계 번호 상한 밖');
  await step(0, { company: '봇스', size: '작음' });
  await t.send({ type: 'form_exit' });
  const vars = (await state()).vars;
  assert.deepEqual([vars.company, vars.biz_grade], [undefined, undefined]);
});

test('단계 없는 시트 · 카드는 지금 그대로 — 단계 칸을 싣지 않고 form_step 은 409', async () => {
  for (const cfg of [{ display: 'sheet' }, {}, { steps: STEPS }]) {
    const { t, app, formOf } = await stepTalk(cfg);
    const m = formOf();
    assert.deepEqual([m.steps, m.step], [undefined, undefined], JSON.stringify(cfg));
    assert.equal((await sendRaw(app, t.id, { type: 'form_step', step: 0, values: {} })).statusCode, 409);
    await t.send({ type: 'form', values: { company: '봇스', size: '작음', contact: '010-1234-5678' } });
    assert.equal(formOf().done, true, '한 번에 제출');
  }
});

test('예시 · 회사명 확인(sample_company) — 단계 검증이 회사명을 바로잡아 화면에 넣고, 없는 회사는 그 단계에 문구', async () => {
  const { sampleApi } = await import('../src/fetch/sample-api.ts');
  const check = async (name: string) => (await sampleApi({ method: 'POST', url: 'https://sample-api.invalid/companies/check', body: JSON.stringify({ name }) })).data;
  assert.deepEqual(await check('(주)가람'), { result: 'OK', company: { name: '주식회사 가람' } });
  assert.deepEqual(await check(' 가람  ㈜ '), { result: 'OK', company: { name: '주식회사 가람' } });
  assert.deepEqual(await check('봇스튜디오'), { result: 'OK', company: { name: '봇스튜디오' } });
  assert.deepEqual(await check(''), { result: 'OK', company: { name: '' } }, '비면 통과(숨는 칸)');
  assert.equal(((await check('없는회사')) as { result: string }).result, 'NG');
  assert.equal((await sampleApi({ method: 'POST', url: 'https://sample-api.invalid/companies/check', body: '{"name":"ERROR"}' })).status, 500);

  const COMPANY = { tool: 'sample_company', inputs: { 회사명: 'company' }, pass: { path: 'result', value: 'OK' }, messagePath: 'message', map: [{ path: 'company.name', key: 'company' }], field: 'company' };
  const { formOf, step } = await stepTalk({ display: 'sheet', steps: [{ title: '회사', desc: '', keys: ['company', 'size'], check: COMPANY }, { title: '요청', desc: '', keys: ['memo'] }, { title: '연락', desc: '', keys: ['contact'] }] });
  await step(0, { company: '(주)가람', size: '작음' });
  assert.deepEqual([formOf().step, formOf().values.company, formOf().adjusted], [2, '주식회사 가람', ['company']]);
  await step(0, { company: '없는회사', size: '작음' });
  assert.deepEqual([formOf().step, formOf().errors.company], [0, '등록된 회사를 찾지 못했어요. 사업자 이름 그대로 적어 주세요.']);
});
