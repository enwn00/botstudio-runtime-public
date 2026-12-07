// 미리보기(관리자 테스트 탭) — 공개 전 초안을 고객 대화와 같은 엔진으로 돌리고, 실행 기록을 함께 돌려준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { ClassifyResult, Input, PreviewView } from '../src/conversation.ts';
import type { Snapshot } from '../src/snapshot.ts';
import type { TestContext, Turn } from '../src/bot-test.ts';
import { SECRET, dayAfter, fixture, serve, shownCode } from './helpers.ts';
import { shownVars } from '../src/engine/engine.ts';

const headers = { 'x-internal-secret': SECRET };

/** 미리보기 스냅샷 — 설계 서비스가 관리자의 초안으로 만든다. 릴리스 번호가 없다. */
function draft(change?: (s: Snapshot) => void): Omit<Snapshot, 'release'> {
  const s: Partial<Snapshot> = fixture();
  change?.(s as Snapshot);
  delete s.release;
  return s as Omit<Snapshot, 'release'>;
}

async function startPreview(app: FastifyInstance, body: Record<string, unknown>) {
  const res = await app.inject({ method: 'POST', url: '/internal/preview/sessions', headers, payload: body });
  if (res.statusCode !== 201) throw new Error(`${res.statusCode} ${res.body}`);
  const started = res.json() as PreviewView & { sessionId: string };
  const send = async (input: Input, toolResults?: Record<string, string>) => {
    const r = await app.inject({ method: 'POST', url: `/internal/preview/sessions/${started.sessionId}/input`, headers, payload: { input, ...(toolResults ? { toolResults } : {}) } });
    if (r.statusCode !== 200) throw new Error(`${r.statusCode} ${r.body}`);
    return r.json() as PreviewView;
  };
  return { started, send };
}

test('미리보기는 시작 인사 흐름부터 돌리고 실행 기록 · 변수를 함께 돌려준다', async () => {
  const { app } = await serve();
  const { started } = await startPreview(app, { snapshot: draft() });

  assert.ok(started.messages.some((m) => m.type === 'bot'), '시작 인사가 나온다(인트로를 쓰는 봇이어도 테스트 탭은 인사 흐름을 돌린다)');
  assert.equal(started.debug.trace[0].kind, '시작');
  assert.equal(started.debug.vars.sys_channel, '웹 채팅');
});

test('고른 흐름부터 시작할 수 있고, 지나간 노드(via)와 지금 노드(at)가 보인다', async () => {
  const { app } = await serve();
  const { started, send } = await startPreview(app, { snapshot: draft(), from: 'f_change' });

  assert.equal(started.debug.at?.flow, 'f_change');
  assert.equal(started.wait?.type, 'form');
  const after = await send({ type: 'text', text: '상담사' });
  assert.ok(after.messages.some((m) => m.type === 'bot' && m.via), '봇 말에 지나간 노드가 붙는다');
});

test('시험 상황(도구 결과)을 바꾸면 다음 입력부터 쓴다', async () => {
  const { app } = await serve();
  const { send } = await startPreview(app, { snapshot: draft(), from: 'f_change', toolResults: {} });

  // 미리보기도 고객 대화와 같다 — 인증번호를 새로 만들어 폼에 실어 주고, 테스트 탭이 그것을 보여 준다
  await send({ type: 'check_code', field: 'phone', code: shownCode(await send({ type: 'send_code', field: 'phone', phone: '01012345678' }))! });
  const failed = await send({ type: 'form', values: { member_type: '개인', member_name_input: '홍길동', phone: '01012345678' } }, { member_find: '대상 없음' });

  assert.equal(failed.debug.toolResults.member_find, '대상 없음');
  assert.ok(failed.debug.trace.some((t) => t.kind === '출구' && t.text.includes('대상 없음')), '회원 찾기가 「대상 없음」 출구로 나간다');
});

test('새 예약이 「예약 불가 시간」으로 돌아오면 안내하고, 낸 값이 채워진 폼으로 돌아간다', async () => {
  const { app } = await serve();
  const { send } = await startPreview(app, { snapshot: draft(), from: 'f_booking', toolResults: { reservation_create: '예약 불가 시간' } });
  // 미리보기도 고객 대화와 같다 — 인증번호를 새로 만들어 폼에 실어 주고, 테스트 탭이 그것을 보여 준다
  await send({ type: 'check_code', field: 'phone', code: shownCode(await send({ type: 'send_code', field: 'phone', phone: '01012345678' }))! });
  await send({ type: 'form', values: { member_type: '개인', member_name_input: '홍길동', phone: '01012345678' } });
  const given = { branch: '강남점', room_type: '소회의실', want_date: '모레', want_time: '오전 10시' };

  const full = await send({ type: 'form', values: given });

  const bot = full.messages.filter((m) => m.type === 'bot').at(-1)!;
  assert.equal(bot.type === 'bot' && bot.text, '그 시간은 이미 찼어요. 다른 날짜나 시간으로 다시 적어 주세요.');
  const form = full.messages.at(-1)!;
  assert.equal(form.type === 'form' && form.title, '예약 정보');
  assert.deepEqual(form.type === 'form' && form.values, { ...given, want_date: dayAfter(2), want_time: '10:00' }, '지점과 회의실을 다시 고르게 하지 않고, 날짜와 시간은 읽은 값으로 채워져 있다');
  assert.equal(full.debug.vars.new_reservation_no, undefined, '예약번호는 생기지 않았다');
});

test('시나리오를 만든 사람에게 하는 경고를 원문 그대로 보여 준다', async () => {
  const { app } = await serve();
  const noStart = draft((s) => { s.flows.find((f) => f.id === 'f_booking')!.graph.nodes = []; });
  const { started } = await startPreview(app, { snapshot: noStart, from: 'f_booking' });

  assert.deepEqual(started.messages.at(-1), { index: 0, type: 'notice', text: '시작 노드가 없어요.', tone: 'err' });
});

test('꺼 둔 시나리오는 미리보기에서도 인텐트로 시작하지 않는다', async () => {
  const { app } = await serve();
  const off = draft((s) => { s.flows.find((f) => f.id === 'f_booking')!.active = false; });
  const res = await app.inject({ method: 'POST', url: '/internal/preview/classify', headers, payload: { snapshot: off, texts: ['회의실 예약하고 싶어요'] } });
  const [r] = (res.json() as { results: ClassifyResult[] }).results;

  assert.equal(r.intent, '회의실 예약');
  assert.equal(r.flowId, undefined);
});

test('여러 문장을 한 번에 나눠 본다 — 인텐트 · 후보 · 뽑은 값 · 문서 · 상담사', async () => {
  const { app } = await serve();
  const res = await app.inject({ method: 'POST', url: '/internal/preview/classify', headers, payload: { snapshot: draft(), texts: ['강남점 예약 바꾸고 싶어요', '취소 수수료 있어요?', '상담사 연결해 주세요', '오늘 점심 뭐 먹지'] } });
  assert.equal(res.statusCode, 200);
  const [change, doc, handoff, none] = (res.json() as { results: ClassifyResult[] }).results;

  assert.equal(change.kind, 'intent');
  assert.equal(change.flowId, 'f_change');
  assert.ok(change.candidates.length >= 1);
  assert.deepEqual(change.entities.map((e) => e.name), ['지점']);
  assert.equal(doc.kind, 'doc');
  assert.equal(handoff.kind, 'handoff');
  assert.equal(none.kind, 'none');
});

test('미리보기는 고객에게 나가는 릴리스를 바꾸지 않는다', async () => {
  const { app } = await serve();
  await startPreview(app, { snapshot: draft((s) => { s.name = '초안 이름'; }) });

  const bot = await app.inject({ method: 'GET', url: '/v1/bots/b1' });
  assert.equal(bot.json().name, fixture().name);
  assert.equal(bot.json().release, fixture().release);
});

test('미리보기도 내부 비밀이 있어야 받고, 모양이 틀리거나 없는 대화면 사람이 읽을 문장으로 답한다', async () => {
  const { app } = await serve();

  const noSecret = await app.inject({ method: 'POST', url: '/internal/preview/sessions', payload: { snapshot: draft() } });
  assert.equal(noSecret.statusCode, 401);

  const badSnapshot = await app.inject({ method: 'POST', url: '/internal/preview/sessions', headers, payload: { snapshot: { botId: 'b1' } } });
  assert.equal(badSnapshot.statusCode, 422);
  assert.equal(badSnapshot.json().message, '미리보기 스냅샷의 모양이 맞지 않습니다.');

  const badFlow = await app.inject({ method: 'POST', url: '/internal/preview/sessions', headers, payload: { snapshot: draft(), from: 'nope' } });
  assert.equal(badFlow.statusCode, 422);

  const gone = await app.inject({ method: 'POST', url: '/internal/preview/sessions/pnope/input', headers, payload: { input: { type: 'text', text: '안녕' } } });
  assert.equal(gone.statusCode, 404);

  const tooMany = await app.inject({ method: 'POST', url: '/internal/preview/classify', headers, payload: { snapshot: draft(), texts: Array(101).fill('안녕') } });
  assert.equal(tooMany.statusCode, 422);
});

/* ── 봇 테스트(흐름 지도 · 편집기 위쪽 막대의 「테스트 대화」) ── */
type TestView = PreviewView & { turn: Turn; context: TestContext };

test('봇 테스트는 시작 변수 · 테스트 입력값을 받아, 저장 변수와 시스템 값을 나눠 돌려준다', async () => {
  const { app } = await serve();
  const { started } = await startPreview(app, { snapshot: draft(), vars: { member_no: 'M-1', grade: 3 }, caller: '01012345678', customerId: 'C-9', startCode: 'event' });
  const { context, turn } = started as unknown as TestView;

  assert.deepEqual(context.saved, { member_no: 'M-1', grade: '3' });
  const sys = Object.fromEntries(context.system.map((v) => [v.key, v.value]));
  assert.equal(sys.sys_caller, '01012345678');
  assert.equal(sys.sys_customer_id, 'C-9');
  assert.equal(sys.sys_start_code, 'event');
  assert.equal(sys.sys_channel, '웹 채팅');
  assert.ok(context.system.every((v) => v.label && v.when), '시스템 값마다 이름과 「언제 정해지나」가 있다');
  assert.match(context.note, /저장하거나 바꿀 수 없/);
  assert.equal(turn.input, null, '대화를 열 때는 입력이 없다');
  assert.equal(turn.path[0].type, 'start', '시작 인사 흐름의 시작 노드부터 지나간다');
  assert.ok(turn.flows.length >= 1);
});

test('시작 변수에 sys_ 이름이나 틀린 이름을 넣으면 막는다', async () => {
  const { app } = await serve();
  const sys = await app.inject({ method: 'POST', url: '/internal/preview/sessions', headers, payload: { snapshot: draft(), vars: { sys_channel: '카카오톡' } } });
  assert.equal(sys.statusCode, 422);
  assert.match(sys.json().message, /sys_ 로 시작하는 이름은 시스템 값/);
  const bad = await app.inject({ method: 'POST', url: '/internal/preview/sessions', headers, payload: { snapshot: draft(), vars: { 'Member No': '1' }, caller: 123 } });
  assert.equal(bad.statusCode, 422);
  assert.equal(bad.json().errors.length, 2);
});

test('턴마다 입력 · 낱말 · 인텐트 · 엔터티 · 말 모양 · 지나간 노드와 고른 출구를 돌려준다', async () => {
  const { app } = await serve();
  const { send } = await startPreview(app, { snapshot: draft() });

  const changed = await send({ type: 'text', text: '예약 바꾸고 싶어요' }) as unknown as TestView;
  assert.deepEqual(changed.turn.input, { type: 'text', text: '예약 바꾸고 싶어요' });
  const nlu = changed.turn.nlu!;
  assert.ok(nlu.tokens.length > 0);
  assert.equal(nlu.intents[0].intent, '예약 변경');
  assert.equal(nlu.result.kind, 'intent');
  assert.equal(nlu.belowThreshold, false);
  assert.ok(changed.turn.flows.includes('f_change'), '지나간 흐름에 예약 변경이 있다');
  assert.ok(changed.turn.path.every((w) => w.flowName && w.title && w.port), '지나간 노드마다 흐름 이름 · 노드 이름 · 나간 출구가 있다');
  assert.equal(changed.turn.path.at(-1)!.port, '기다림');
  assert.ok(changed.turn.trace.length > 0 && changed.turn.trace.length < changed.debug.trace.length, '실행 기록은 이번 턴에 더해진 줄만');

  const odd = await send({ type: 'text', text: '오늘 점심 뭐 먹지' }) as unknown as TestView;
  assert.equal(odd.turn.nlu!.belowThreshold, true, '기준에 못 미치면 화면이 「예문 추가」를 띄울 수 있다');
});

test('보기를 누른 턴은 낱말 분석 없이 고른 출구가 남는다', async () => {
  const { app } = await serve();
  const { started, send } = await startPreview(app, { snapshot: draft() });
  const menu = started.messages.find((m) => m.type === 'bot' && m.replies?.length);
  assert.ok(menu && menu.type === 'bot');

  const picked = await send({ type: 'choice', label: menu.replies![0] }) as unknown as TestView;
  assert.equal(picked.turn.nlu, null);
  assert.equal(picked.turn.path[0].port, menu.replies![0], '보기를 기다리던 노드가 고른 보기 출구로 나간다');
});

test('봇 테스트 창을 닫으면 미리보기 대화를 지운다', async () => {
  const { app } = await serve();
  const { started } = await startPreview(app, { snapshot: draft() });

  const closed = await app.inject({ method: 'DELETE', url: `/internal/preview/sessions/${started.sessionId}`, headers });
  assert.equal(closed.statusCode, 204);
  const after = await app.inject({ method: 'POST', url: `/internal/preview/sessions/${started.sessionId}/input`, headers, payload: { input: { type: 'text', text: '안녕' } } });
  assert.equal(after.statusCode, 404);
  assert.equal((await app.inject({ method: 'DELETE', url: `/internal/preview/sessions/${started.sessionId}`, headers })).statusCode, 204, '이미 지운 것을 다시 닫아도 된다');
  assert.equal((await app.inject({ method: 'DELETE', url: `/internal/preview/sessions/${started.sessionId}` })).statusCode, 401, '내부 비밀이 없으면 닫지 못한다');
});

test('가림 엔터티 값이 든 마지막 발화는 디버그 변수 표 · 시스템 값에서만 ●●●● 로 보인다', async () => {
  const { app } = await serve();
  const { send } = await startPreview(app, { snapshot: draft((s) => { (s.entities[0] as { echoHide?: boolean }).echoHide = true; }) });
  const after = await send({ type: 'text', text: '강남점 예약하고 싶어요' }) as unknown as TestView;
  assert.equal(after.debug.vars.sys_utterance, '●●●● 예약하고 싶어요');
  const sys = Object.fromEntries(after.context.system.map((v) => [v.key, v.value]));
  assert.equal(sys.sys_utterance, '●●●● 예약하고 싶어요');
  assert.ok(!JSON.stringify(after.debug.trace).includes('강남점'), '실행 기록 줄도 가린다');
});

test('shownVars — 사본만 가리고 변수 자체는 그대로 둔다', () => {
  const ents = [{ id: 'order', name: '주문번호', desc: '', type: 'regex', pattern: 'AD\\d+', values: [], echoHide: true }] as unknown as Parameters<typeof shownVars>[1];
  const vars = { sys_utterance: '주문 AD1001 취소', order_no: 'AD1001' };
  assert.deepEqual(shownVars(vars, ents), { sys_utterance: '주문 ●●●● 취소', order_no: 'AD1001' });
  assert.equal(vars.sys_utterance, '주문 AD1001 취소');
  assert.equal(shownVars(vars, []), vars, '가림 엔터티가 없으면 그대로');
});
