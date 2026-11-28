// 미리보기(관리자 테스트 탭) — 공개 전 초안을 고객 대화와 같은 엔진으로 돌리고, 실행 기록을 함께 돌려준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { ClassifyResult, Input, PreviewView } from '../src/conversation.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { SECRET, dayAfter, fixture, serve, shownCode } from './helpers.ts';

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
