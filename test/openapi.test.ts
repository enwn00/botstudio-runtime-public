// 대화 API 의 계약 — 실제 응답이 서비스가 내주는 문서(GET /v1/openapi.json)의 스키마와 맞는지 본다.
// 스키마는 고객용 응답에 없어야 하는 것(실행 기록 · 어디서 나온 답인지 · 변수)을 받지 않으므로, 그런 값이 새어 나가도 여기서 걸린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import { buildApp } from '../src/app.ts';
import { openapi } from '../src/openapi.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { SECRET, fixture, serve, testKnowledge } from './helpers.ts';

const ajv = new Ajv2020({ strict: false, allErrors: true });
ajv.addSchema(openapi, 'contract');
const pointer = (part: string) => part.replaceAll('~', '~0').replaceAll('/', '~1');
const compiled = new Map<string, ValidateFunction>();
/** 문서에 적힌 응답 스키마로 검사한다. 문서에 그 응답이 없으면 실패한다 */
function assertMatches(path: keyof typeof openapi.paths, method: 'get' | 'post' | 'delete', response: { statusCode: number; json: () => unknown; body: string }) {
  const operation = (openapi.paths[path] as Record<string, { responses: Record<string, unknown> }>)[method];
  assert.ok(operation, `${method.toUpperCase()} ${path} 가 문서에 없다`);
  assert.ok(String(response.statusCode) in operation.responses, `${method.toUpperCase()} ${path} 의 ${response.statusCode} 응답이 문서에 없다: ${response.body.slice(0, 200)}`);
  const key = `#/paths/${pointer(path)}/${method}/responses/${response.statusCode}/content/${pointer('application/json')}/schema`;
  let validate = compiled.get(key);
  if (!validate) { validate = ajv.compile({ $ref: `contract${key}` }); compiled.set(key, validate); }
  const ok = validate(response.json());
  assert.ok(ok, `${method.toUpperCase()} ${path} ${response.statusCode} 응답이 문서와 다르다: ${ajv.errorsText(validate.errors)}\n${response.body.slice(0, 400)}`);
}

test('서비스가 계약 문서를 내주고, 문서의 주소는 모두 실제로 있다', async () => {
  const { app } = await serve();

  const served = await app.inject({ method: 'GET', url: '/v1/openapi.json' });

  assert.equal(served.statusCode, 200);
  assert.deepEqual(served.json(), JSON.parse(JSON.stringify(openapi)));
  for (const [path, operations] of Object.entries(openapi.paths)) {
    for (const method of Object.keys(operations)) {
      assert.ok(app.hasRoute({ method: method.toUpperCase() as 'GET', url: path.replaceAll(/\{(\w+)\}/g, ':$1') }), `${method.toUpperCase()} ${path} 가 서비스에 없다`);
    }
  }
});

test('봇 목록 · 봇 정보 · 상태의 응답이 문서와 같다', async () => {
  const { app } = await serve();

  assertMatches('/v1/bots', 'get', await app.inject({ method: 'GET', url: '/v1/bots' }));
  assertMatches('/v1/bots/{botId}', 'get', await app.inject({ method: 'GET', url: '/v1/bots/b1' }));
  assertMatches('/v1/bots/{botId}', 'get', await app.inject({ method: 'GET', url: '/v1/bots/none' }));
  assertMatches('/health', 'get', await app.inject({ method: 'GET', url: '/health' }));
});

test('공개 데모 안내를 켜면 봇 정보에 notice 가 붙고, 그 모양도 문서에 있다', async () => {
  const store = new MemoryStore();
  const app = buildApp({ store, internalSecret: SECRET, knowledge: testKnowledge(store), demoNotice: '포트폴리오 데모입니다.' });
  await app.inject({ method: 'PUT', url: '/internal/bots/b1/releases/1', headers: { 'x-internal-secret': SECRET }, payload: { ...fixture(), release: 1 } });

  const info = await app.inject({ method: 'GET', url: '/v1/bots/b1' });

  assert.equal(info.json().notice, '포트폴리오 데모입니다.');
  assertMatches('/v1/bots/{botId}', 'get', info);
});

test('대화 하나를 처음부터 끝까지 — 모든 응답이 문서와 같다(문서 답 · 입력 폼 · 인증 · 목록 · 시나리오 완료)', async () => {
  const { app } = await serve();
  const started = await app.inject({ method: 'POST', url: '/v1/bots/b1/sessions' });
  assertMatches('/v1/bots/{botId}/sessions', 'post', started);
  const url = `/v1/sessions/${started.json().sessionId}/input`;
  const send = async (payload: object) => {
    const response = await app.inject({ method: 'POST', url, payload });
    assertMatches('/v1/sessions/{sessionId}/input', 'post', response);
    return response;
  };

  const doc = await send({ type: 'text', text: '취소 수수료 있어요?' });
  assert.ok(doc.json().messages.at(-1).sources.length > 0, '문서 답에는 근거가 붙는다');
  await send({ type: 'text', text: '요금이 얼마예요' });
  const form = await send({ type: 'text', text: '예약 변경할게요' });
  assert.equal(form.json().wait.type, 'form');
  const sent = await send({ type: 'send_code', field: 'phone', phone: '01012345678' });
  // 인증번호가 실린 응답도 문서의 모양과 같아야 한다(send 가 검사한다)
  const code = sent.json().messages.findLast((m: { type: string }) => m.type === 'form').verify.phone.testCode as string;
  assert.match(code, /^\d{6}$/);
  await send({ type: 'check_code', field: 'phone', code });
  const list = await send({ type: 'form', values: { member_type: '개인', member_name_input: '홍길동', phone: '01012345678' } });
  assert.equal(list.json().wait.type, 'list');
  await send({ type: 'pick', index: 0 });
  // 폼을 기다리는 중에 다른 것을 물으면 문서로 답하고 하던 폼으로 돌아온다 — 그 응답도 문서와 같아야 한다
  const asked = await send({ type: 'text', text: '주차 되나요?' });
  assert.equal(asked.json().messages.findLast((m: { type: string }) => m.type === 'form').title, '바꿀 일시');
  const done = await send({ type: 'form', values: { new_date: '모레', new_start: '오후 2시' } });

  assert.equal(done.json().closed, true, '시나리오를 끝까지 마쳤다');
});

test('되물음의 보기와 상담사 연결의 응답도 문서와 같다', async () => {
  const { app } = await serve();
  const started = await app.inject({ method: 'POST', url: '/v1/bots/b1/sessions' });
  const url = `/v1/sessions/${started.json().sessionId}/input`;

  const asked = await app.inject({ method: 'POST', url, payload: { type: 'text', text: '시간 좀 바꿀 수 있을까요' } });
  const handoff = await app.inject({ method: 'POST', url, payload: { type: 'text', text: '상담사 연결해 주세요' } });

  assert.equal(asked.json().wait.type, 'confirm');
  assertMatches('/v1/sessions/{sessionId}/input', 'post', asked);
  assertMatches('/v1/sessions/{sessionId}/input', 'post', handoff);
});

test('거절하는 응답(404 · 409 · 422 · 400 · 429)도 문서에 있고 모양이 같다', async () => {
  const store = new MemoryStore();
  const app = buildApp({ store, internalSecret: SECRET, knowledge: testKnowledge(store), rateLimit: { max: 7, windowMs: 60_000 } });
  await app.inject({ method: 'PUT', url: '/internal/bots/b1/releases/1', headers: { 'x-internal-secret': SECRET }, payload: { ...fixture(), release: 1 } });
  const started = await app.inject({ method: 'POST', url: '/v1/bots/b1/sessions' });
  const url = `/v1/sessions/${started.json().sessionId}/input`;

  const missingBot = await app.inject({ method: 'POST', url: '/v1/bots/none/sessions' });
  const missingSession = await app.inject({ method: 'POST', url: `/v1/sessions/${'0'.repeat(32)}/input`, payload: { type: 'text', text: '안녕' } });
  const notNow = await app.inject({ method: 'POST', url, payload: { type: 'form', values: { a: 'b' } } });
  const malformed = await app.inject({ method: 'POST', url, payload: { type: 'text' } });
  const broken = await app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json' }, payload: '{"type":' });
  let limited = await app.inject({ method: 'GET', url: '/v1/bots' });
  for (let i = 0; i < 8 && limited.statusCode !== 429; i++) limited = await app.inject({ method: 'GET', url: '/v1/bots' });

  assert.deepEqual([missingBot.statusCode, missingSession.statusCode, notNow.statusCode, malformed.statusCode, broken.statusCode, limited.statusCode], [404, 404, 409, 422, 400, 429]);
  assertMatches('/v1/bots/{botId}/sessions', 'post', missingBot);
  assertMatches('/v1/sessions/{sessionId}/input', 'post', missingSession);
  assertMatches('/v1/sessions/{sessionId}/input', 'post', notNow);
  assertMatches('/v1/sessions/{sessionId}/input', 'post', malformed);
  assertMatches('/v1/sessions/{sessionId}/input', 'post', broken);
  assertMatches('/v1/bots', 'get', limited);
  assert.ok(limited.headers['retry-after'], '429 에는 Retry-After 가 있다');
});

test('문서의 입력 스키마는 서비스가 받는 입력을 받고, 서비스가 거절하는 모양은 거절한다', () => {
  const input = ajv.compile({ $ref: 'contract#/components/schemas/Input' });

  for (const ok of [{ type: 'text', text: '안녕' }, { type: 'choice', label: '네' }, { type: 'form', values: { a: 'b' } }, { type: 'form_exit' }, { type: 'send_code', field: 'phone', phone: '010' }, { type: 'check_code', field: 'phone', code: '1' }, { type: 'pick', index: 0 }]) {
    assert.ok(input(ok), JSON.stringify(ok));
  }
  for (const bad of [{ type: 'text' }, { type: 'pick', index: 'a' }, { type: 'unknown' }, { type: 'form', values: { a: 1 } }, {}]) {
    assert.equal(input(bad), false, JSON.stringify(bad));
  }
});

test('대화 이어 보기 — 시작 응답(resumeToken)과 GET /v1/sessions/{id} 응답 · 404 가 문서와 같다', async () => {
  const { app } = await serve();
  const started = await app.inject({ method: 'POST', url: '/v1/bots/b1/sessions' });
  assertMatches('/v1/bots/{botId}/sessions', 'post', started);
  const { sessionId, resumeToken } = started.json() as { sessionId: string; resumeToken: string };
  assertMatches('/v1/sessions/{sessionId}', 'get', await app.inject({ method: 'GET', url: `/v1/sessions/${sessionId}`, headers: { 'x-resume-token': resumeToken } }));
  assertMatches('/v1/sessions/{sessionId}', 'get', await app.inject({ method: 'GET', url: `/v1/sessions/${sessionId}` }));
});

test('브라우저 이어 보기(CH-1) — 시작 · 입력 · 이어 보기 · 다시 인증 · 끊기의 응답이 문서와 같다', async () => {
  const base = fixture();
  const phone = { key: 'phone', label: '휴대폰', type: 'phone_verify', required: true, visible: null };
  const flow = { id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1, graph: { nodes: [{ id: 'a', type: 'start', title: '시작', cfg: {} }, { id: 'f', type: 'form', title: '확인', cfg: { title: '확인', desc: '', fields: [phone] } }], edges: [{ id: 'p', from: 'a', port: '다음', to: 'f' }] } };
  const { app } = await serve({ ...base, intro: { ...base.intro, use: false }, skin: { ...base.skin, resume: { scope: 'browser', hours: 2 } }, flows: [flow] } as unknown as typeof base);
  const started = await app.inject({ method: 'POST', url: '/v1/bots/b1/sessions' });
  assertMatches('/v1/bots/{botId}/sessions', 'post', started);
  const { sessionId, resumeToken, browserToken } = started.json();
  const url = `/v1/sessions/${sessionId}`;
  const send = (payload: object) => app.inject({ method: 'POST', url: `${url}/input`, payload });
  assertMatches('/v1/sessions/{sessionId}/input', 'post', await send({ type: 'text', text: '안녕하세요' }));
  assertMatches('/v1/sessions/{sessionId}', 'get', await app.inject({ method: 'GET', url, headers: { 'x-browser-token': browserToken } }));
  const sent = (await send({ type: 'send_code', field: 'phone', phone: '01012345678' })).json();
  await send({ type: 'check_code', field: 'phone', code: sent.messages.at(-1).verify.phone.testCode });
  assertMatches('/v1/sessions/{sessionId}', 'get', await app.inject({ method: 'GET', url, headers: { 'x-browser-token': browserToken } }));
  const reauth = (payload: object) => app.inject({ method: 'POST', url: `${url}/reauth`, headers: { 'x-browser-token': browserToken }, payload });
  const step = await reauth({ type: 'send' });
  assertMatches('/v1/sessions/{sessionId}/reauth', 'post', step);
  const code = step.json().reauth.testCode;
  assertMatches('/v1/sessions/{sessionId}/reauth', 'post', await reauth({ type: 'check', code: code === '000000' ? '111111' : '000000' }));
  assertMatches('/v1/sessions/{sessionId}/reauth', 'post', await reauth({ type: 'check', code }));
  assertMatches('/v1/sessions/{sessionId}/reauth', 'post', await reauth({ type: 'nope' }));
  const del = await app.inject({ method: 'DELETE', url: `${url}/browser`, headers: { 'x-resume-token': resumeToken } });
  assert.equal(del.statusCode, 204);
  assertMatches('/v1/sessions/{sessionId}/browser', 'delete', await app.inject({ method: 'DELETE', url: `${url}/browser`, headers: { 'x-resume-token': 'x' } }));
  assertMatches('/v1/sessions/{sessionId}/reauth', 'post', await reauth({ type: 'send' }));
});
