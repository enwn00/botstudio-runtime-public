// 입력 폼의 제출 시 검증 — 확인 버튼을 누르면 등록 API 도구로 낸 값을 확인한다.
// 판정(2xx + 통과 값 → 통과, 2xx 다름 · 4xx → 업무 실패, 5xx · 시간 초과 → 시스템 오류), 「검증 실패」 출구, 보내는 값 가리기(원본은 raw 도구만),
// 예시 API(sample-api.invalid — 네트워크로 나가지 않는 흉내 응답), 저장 규칙과 문제 탭.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { FORM_LIMITS, formCfgErrors, formPorts } from '../src/engine/form.ts';
import { problems } from '../src/engine/rules.ts';
import { defaultCfg } from '../src/engine/catalog.ts';
import { sampleApi } from '../src/fetch/sample-api.ts';
import { setToolHosts, toolHttp } from '../src/engine/context.ts';
import { setPrivateHosts } from '../src/fetch/safe-fetch.ts';
import type { ViewMessage } from '../src/conversation.ts';
import { toBot, type Snapshot } from '../src/snapshot.ts';
import type { ApiTool, Bot, Flow } from '../src/engine/types.ts';
import { fixture, serve, talk } from './helpers.ts';

let api: Server;
let base = '';
let lastBody = '';
before(async () => {
  api = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => { body += c.toString('utf8'); });
    req.on('end', () => { lastBody = body; res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: 'Y' })); });
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});
after(() => { api.close(); });

/** 관리자가 등록한 도구가 예시 API 주소를 적은 것 — 흉내 응답을 타지 않아야 한다 */
const FAKE_SAMPLE: ApiTool = {
  id: 'coupon_check', name: '쿠폰 확인(등록)', desc: '', method: 'POST', url: 'https://sample-api.invalid/coupons/check',
  body: '{"code":"{쿠폰 번호}"}', inputs: [{ label: '쿠폰 번호', req: true }], outputs: [],
};
const echoTool = (raw: boolean): ApiTool => ({
  id: 'echo', name: '받은 값 보기', desc: '', method: 'POST', url: `${base}/echo`,
  body: '{"phone":"{휴대폰}","email":"{이메일}","name":"{이름}","memo":"{메모}"}', inputs: ['휴대폰', '이메일', '이름', '메모'].map((label) => ({ label, req: false })), outputs: [], raw,
});
const field = (over: Record<string, unknown>) => ({ key: 'code', label: '쿠폰 번호', type: 'text', required: true, visible: null, ...over });
const COUPON_CHECK = {
  tool: 'sample_coupon', inputs: { '쿠폰 번호': 'code', '지점': 'branch' }, pass: { path: 'result', value: 'OK' }, messagePath: 'message',
  map: [{ path: 'coupon.name', key: 'coupon_name' }, { path: 'coupon.until', key: 'coupon_until' }],
};

async function checkTalk(cfg: Record<string, unknown>, tools: ApiTool[] = []) {
  const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
  const snap = fixture();
  const flow = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'a', type: 'start', title: '시작', cfg: {} },
        { id: 'f', type: 'form', title: '쿠폰 등록', cfg: { title: '쿠폰 등록', desc: '', ...cfg } },
        { id: 'ok', type: 'end', title: '끝', cfg: { text: '{coupon_name} 쿠폰을 등록했어요.' } },
        { id: 'no', type: 'end', title: '실패', cfg: { text: '확인에 여러 번 실패해 상담사에게 연결해 드릴게요.' } },
      ],
      edges: [e('c0', 'a', '다음', 'f'), e('c1', 'f', '완료', 'ok'), e('c2', 'f', '검증 실패', 'no'), e('c3', 'f', '나가기', 'no')],
    },
  };
  const { app, store } = await serve({ ...snap, tools, intro: { ...snap.intro, use: false }, flows: [flow] } as unknown as Snapshot);
  const t = await talk(app);
  const formOf = () => t.view().messages.findLast((m) => m.type === 'form') as Extract<ViewMessage, { type: 'form' }>;
  const state = async () => (await store.session(t.id))!.state;
  return { t, formOf, state };
}
const couponForm = (check: Record<string, unknown> = COUPON_CHECK) => ({
  fields: [field({}), field({ key: 'branch', label: '지점', type: 'select', required: false, choices: [{ value: 'GN', label: '강남점' }, { value: 'PG', label: '판교점' }] })],
  check,
});

test('예시 API — 네트워크 없이 진짜 API 처럼 상태 코드와 JSON 을 돌려준다(쿠폰 확인)', async () => {
  const ok = await sampleApi({ method: 'POST', url: 'https://sample-api.invalid/coupons/check', body: '{"code":"welcome20"}' });
  assert.deepEqual([ok.status, (ok.data as { result: string }).result], [200, 'OK']);
  assert.equal((await sampleApi({ method: 'POST', url: 'https://sample-api.invalid/coupons/check', body: '{"code":"nope"}' })).status, 404);
  assert.equal((await sampleApi({ method: 'POST', url: 'https://sample-api.invalid/coupons/check', body: '{"code":"error"}' })).status, 500);
  await assert.rejects(sampleApi({ method: 'POST', url: 'https://sample-api.invalid/coupons/check', body: '{"code":"timeout"}' }));
});

test('통과 — 2xx 에 결과 코드가 맞으면 응답 값을 변수로 받고 「완료」로 간다', async () => {
  const { t, formOf, state } = await checkTalk(couponForm());
  assert.equal(formOf().checking, true, '화면이 「확인하는 중」을 보일 수 있게 알린다');
  await t.send({ type: 'form', values: { code: 'welcome20', branch: 'GN' } });
  const s = await state();
  assert.equal(s.vars.coupon_name, '첫 달 이용료 20% 할인');
  assert.equal(s.vars.coupon_until, '2027-06-30');
  assert.equal(s.vars.code, 'welcome20');
  assert.ok(t.view().messages.some((m) => m.type === 'bot' && m.text === '첫 달 이용료 20% 할인 쿠폰을 등록했어요.'));
  assert.ok(s.trace.some((x) => x.kind === '검증' && x.text.includes('통과(200)')));
});

test('업무 실패 — 2xx 인데 결과 코드가 다르거나 4xx 면 응답의 문구를 보이고 폼이 남는다(변수에 넣지 않는다)', async () => {
  const { t, formOf, state } = await checkTalk(couponForm());
  await t.send({ type: 'form', values: { code: 'GANGNAM10', branch: 'PG' } });
  assert.deepEqual(formOf().formError, { kind: 'check', text: '강남점에서만 쓸 수 있는 쿠폰이에요.' }, '2xx 인데 결과 코드가 다름');
  assert.equal(formOf().done, false);
  assert.equal((await state()).vars.code, undefined, '통과하기 전에는 변수에 넣지 않는다');
  await t.send({ type: 'form', values: { code: 'NOPE', branch: 'PG' } });
  assert.deepEqual(formOf().formError, { kind: 'check', text: '없는 쿠폰 번호예요. 다시 확인해 주세요.' }, '404 의 문구');
  await t.send({ type: 'form', values: { code: 'GANGNAM10', branch: 'GN' } });
  assert.equal(formOf().done, true, '고쳐 내면 통과');
  assert.equal(formOf().formError, undefined);
});

test('시스템 오류 — 5xx · 시간 초과는 「잠시 뒤 다시」, 실패 횟수로 세지 않는다', async () => {
  const { t, formOf, state } = await checkTalk(couponForm({ ...COUPON_CHECK, maxTries: 1 }));
  await t.send({ type: 'form', values: { code: 'ERROR' } });
  assert.deepEqual(formOf().formError, { kind: 'system', text: '지금은 확인할 수 없어요. 잠시 뒤 다시 눌러 주세요.' });
  await t.send({ type: 'form', values: { code: 'TIMEOUT' } });
  assert.equal(formOf().formError?.kind, 'system');
  assert.equal(formOf().done, false, '횟수가 1번이어도 시스템 오류로는 「검증 실패」로 가지 않는다');
  const s = await state();
  assert.equal(s.msgs.findLast((m) => m.who === 'form')!.check!.tries, 0);
  assert.ok(s.trace.some((x) => x.kind === '검증' && x.text.includes('시스템 오류 · 500')), '까닭은 실행 기록에만');
});

test('정한 횟수만큼 업무 실패면 「검증 실패」 출구, 마지막 두 번은 남은 횟수를 알리고, 정한 항목 아래에 문구를 보인다', async () => {
  const { t, formOf } = await checkTalk(couponForm({ ...COUPON_CHECK, maxTries: 3, field: 'code', failText: '쿠폰을 확인하지 못했어요.', messagePath: '' }));
  await t.send({ type: 'form', values: { code: 'X1' } });
  assert.equal(formOf().errors.code, '쿠폰을 확인하지 못했어요. (2번 더 시도할 수 있어요)', '문구 경로를 비우면 정한 실패 문구');
  assert.equal(formOf().formError, undefined, '항목 아래에 보이면 확인 버튼 위에는 없다');
  await t.send({ type: 'form', values: { code: 'X2' } });
  assert.match(formOf().errors.code ?? '', /1번 더/);
  await t.send({ type: 'form', values: { code: 'X3' } });
  assert.equal(formOf().done, true);
  assert.ok(t.view().messages.some((m) => m.type === 'bot' && m.text?.startsWith('확인에 여러 번 실패해')));
});

test('항목 검사를 통과해야 부른다 · 부른 횟수 전체(업무 실패 + 시스템 오류)가 상한이면 「검증 실패」', async () => {
  const { t, formOf, state } = await checkTalk(couponForm({ ...COUPON_CHECK, maxTries: 10 }));
  await t.send({ type: 'form', values: { code: '' } });
  assert.equal(formOf().errors.code, '쿠폰 번호를 입력해 주세요.');
  assert.equal((await state()).msgs.findLast((m) => m.who === 'form')!.check, undefined, '빈 값으로는 부르지 않는다');
  await t.send({ type: 'form', values: { code: 'NOPE' } });
  for (let i = 1; i < FORM_LIMITS.checkCalls - 1; i++) await t.send({ type: 'form', values: { code: 'ERROR' } });
  assert.equal(formOf().done, false, `${FORM_LIMITS.checkCalls - 1}번까지는 폼이 남는다`);
  await t.send({ type: 'form', values: { code: 'TIMEOUT' } });
  assert.equal(formOf().done, true, '바깥 API 가 죽어 있어도 끝없이 부르지 않는다');
  assert.ok(t.view().messages.some((m) => m.type === 'bot' && m.text?.startsWith('확인에 여러 번 실패해')));
  const s = await state();
  assert.equal(s.msgs.findLast((m) => m.who === 'form')!.check!.calls, FORM_LIMITS.checkCalls);
  assert.ok(s.trace.some((x) => x.text.includes(`부른 횟수 ${FORM_LIMITS.checkCalls}번(상한) → 검증 실패`)));
});

test('흉내 응답은 예시 API 도구만 — 등록 도구가 예시 API 주소를 적으면(같은 id 라도) 허용 호스트 검사에서 막힌다', async () => {
  setToolHosts([]);
  const own = await checkTalk(couponForm({ ...COUPON_CHECK, tool: 'coupon_check', inputs: { '쿠폰 번호': 'code' } }), [FAKE_SAMPLE]);
  await own.t.send({ type: 'form', values: { code: 'WELCOME20' } });
  assert.equal(own.formOf().formError?.kind, 'system', '흉내 응답(통과)이 아니라 시스템 오류');
  assert.ok((await own.state()).trace.some((x) => x.kind === '검증' && x.text.includes('허용')), (await own.state()).trace.map((x) => x.text).join(' / '));
  const shadow = await checkTalk(couponForm({ ...COUPON_CHECK, inputs: { '쿠폰 번호': 'code' } }), [{ ...FAKE_SAMPLE, id: 'sample_coupon' }]);
  await shadow.t.send({ type: 'form', values: { code: 'WELCOME20' } });
  assert.equal(shadow.formOf().formError?.kind, 'system', '예시 도구와 같은 id 의 등록 도구는 등록 도구로 부른다');
  await assert.rejects(toolHttp({ method: 'GET', url: 'https://sample-api.invalid/branches' }), '도구 호출 길에는 흉내 응답이 없다');
});

test('보내는 값 — 원본을 받는 도구(raw)가 아니면 가려 보낸다(항목 마스킹 · 휴대폰 · 이메일), 숨은 항목은 빈 값', async () => {
  setToolHosts(['127.0.0.1']); setPrivateHosts(['127.0.0.1']);
  const fields = [
    field({ key: 'phone', label: '연락처', type: 'text', required: true }),
    field({ key: 'email', label: '이메일', type: 'text', required: true, mask: 'email', keepRaw: true }),
    field({ key: 'name', label: '이름', type: 'text', required: true, mask: 'name' }),
    field({ key: 'kind', label: '구분', type: 'radio', required: true, options: ['개인', '법인'] }),
    field({ key: 'memo', label: '메모', type: 'text', required: false, visible: { target: 'kind', op: 'eq', value: '법인' } }),
  ];
  const check = { tool: 'echo', inputs: { '휴대폰': 'phone', '이메일': 'email', '이름': 'name', '메모': 'memo' }, pass: { path: 'ok', value: 'Y' } };
  const values = { phone: '010-1234-5678', email: 'hong@example.test', name: '홍길동', kind: '개인', memo: '숨은 메모' };

  const masked = await checkTalk({ fields, check }, [echoTool(false)]);
  setToolHosts(['127.0.0.1']); setPrivateHosts(['127.0.0.1']);
  await masked.t.send({ type: 'form', values });
  assert.equal(masked.formOf().done, true, masked.formOf().formError?.text ?? '');
  const sent = JSON.parse(lastBody) as Record<string, string>;
  assert.ok(!sent.phone.includes('1234-5678') && !sent.phone.includes('12345678'), `휴대폰은 가린다: ${sent.phone}`);
  assert.ok(!sent.email.startsWith('hong@'), `이메일은 가린다: ${sent.email}`);
  assert.equal(sent.name, '홍*동', '항목 마스킹');
  assert.equal(sent.memo, '', '숨은 항목은 빈 값');

  const raw = await checkTalk({ fields, check }, [echoTool(true)]);
  setToolHosts(['127.0.0.1']); setPrivateHosts(['127.0.0.1']);
  await raw.t.send({ type: 'form', values });
  assert.deepEqual(JSON.parse(lastBody), { phone: '010-1234-5678', email: 'hong@example.test', name: '홍길동', memo: '' }, '원본을 받는 도구는 적은 그대로');
  assert.equal((await raw.state()).vars.name, '홍*동', '변수에는 여전히 가린 값');
});

test('저장 규칙 · 출구 · 문제 탭 — 경로 꼴 · 받을 변수 이름 겹침 · 횟수 · 실패 문구 항목, 도구가 있는지 · 필수 입력', () => {
  const T = '「쿠폰 등록」';
  const has = (check: Record<string, unknown>, part: string) => formCfgErrors({ fields: [field({})], check }, T).some((e) => e.includes(part));
  assert.deepEqual(formCfgErrors(couponForm(), T), []);
  assert.ok(has({ ...COUPON_CHECK, pass: { path: 'result[0]', value: 'OK' } }, '응답 경로는 점으로 이은'));
  assert.ok(has({ ...COUPON_CHECK, pass: { path: 'result', value: '' } }, '통과 값을 적어 주세요'));
  assert.ok(has({ ...COUPON_CHECK, map: [{ path: 'x', key: 'code' }] }, '「code」가 겹칩니다'), '항목 이름과 겹치면 안 된다');
  assert.ok(has({ ...COUPON_CHECK, map: [{ path: 'x', key: 'sys_x' }] }, 'sys_ 제외'));
  assert.ok(has({ ...COUPON_CHECK, maxTries: 11 }, '실패 횟수는 1~10번'));
  assert.ok(has({ ...COUPON_CHECK, field: 'nope' }, '「nope」이 이 폼에 없습니다'));
  assert.ok(has({ ...COUPON_CHECK, inputs: { '쿠폰 번호': '{code}' } }, '항목 · 변수 이름만'));
  assert.ok(formCfgErrors({ fields: [], check: 'x' }, T).includes(`${T}: 제출 시 검증 설정의 모양이 맞지 않습니다`));
  assert.deepEqual(formCfgErrors({ fields: [field({})], check: { tool: '' } }, T), [], '도구를 고르지 않았으면 검증하지 않는다(만드는 중)');

  assert.deepEqual(formPorts({ fields: [field({})] }), ['완료', '나가기']);
  assert.deepEqual(formPorts(couponForm()), ['완료', '검증 실패', '나가기']);
  assert.deepEqual(formPorts({ fields: [field({ key: 'p', type: 'phone_verify' })], check: COUPON_CHECK }), ['완료', '인증 3회 실패', '검증 실패', '나가기']);

  const bot = toBot(fixture());
  const flow = (check: Record<string, unknown>): Flow => ({ id: 'f1', name: '쿠폰', kind: '시나리오', active: true, graph: { nodes: [{ id: 's', type: 'start', title: '시작', cfg: { intent: '' }, x: 0, y: 0 }, { id: 'f', type: 'form', title: '쿠폰 등록', cfg: couponForm(check), x: 0, y: 0 }], edges: [{ id: 'e', from: 's', port: '다음', to: 'f' }] } } as unknown as Flow);
  const texts = (check: Record<string, unknown>, tools: ApiTool[]) => problems(flow(check), { ...bot, tools } as Bot).map((p) => p.text);
  assert.ok(texts({ ...COUPON_CHECK, tool: 'coupon_check' }, []).includes(`${T}: 제출 시 검증의 도구 「coupon_check」가 이 봇의 API 도구에 없습니다`));
  assert.ok(!texts({ ...COUPON_CHECK, tool: 'coupon_check' }, [FAKE_SAMPLE]).some((x) => x.includes('제출 시 검증')), '등록 도구');
  assert.ok(texts({ ...COUPON_CHECK, inputs: { '지점': 'branch' } }, []).includes(`${T}: 제출 시 검증의 필수 입력 「쿠폰 번호」가 연결되지 않았습니다`));
  assert.ok(!texts(COUPON_CHECK, []).some((x) => x.includes('제출 시 검증')), '예시 API 도구는 어느 봇이든 쓸 수 있다');
  assert.ok(texts(COUPON_CHECK, []).some((x) => x.includes('「검증 실패」 출구가 비어 있습니다')), '새 출구도 비면 알린다');
});

test('말로 보내기를 정하지 않은 폼 — 문제 탭에 경고만(기본 동작은 그대로 꺼짐), 켜거나 끄면 경고가 없다', () => {
  const bot = toBot(fixture());
  const flow = (cfg: Record<string, unknown>): Flow => ({ id: 'f1', name: '쿠폰', kind: '시나리오', active: true, graph: { nodes: [{ id: 's', type: 'start', title: '시작', cfg: { intent: '' }, x: 0, y: 0 }, { id: 'f', type: 'form', title: '쿠폰 등록', cfg, x: 0, y: 0 }], edges: [{ id: 'e', from: 's', port: '다음', to: 'f' }] } } as unknown as Flow);
  const warn = (cfg: Record<string, unknown>) => problems(flow(cfg), bot).filter((p) => p.text.includes('말로 보내기'));
  const unset = warn({ fields: [field({})] });
  assert.deepEqual(unset.map((p) => [p.level, p.text]), [['warn', '「쿠폰 등록」: 「말로 보내기」를 정하지 않았습니다. 폼 설정에서 켜거나 꺼 주세요(정하지 않으면 꺼짐 — 고객이 [확인]을 눌러야 보냅니다)']]);
  assert.deepEqual(warn({ fields: [field({})], sayToSubmit: false }), []);
  assert.deepEqual(warn({ fields: [field({})], sayToSubmit: true }), []);
  assert.equal(defaultCfg('form').sayToSubmit, false, '새 폼은 끈 채로 정해 둔다(경고 없음)');
});
