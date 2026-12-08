// 이탈 질문 복귀 — 시나리오가 무언가를 기다리는 자리에서 고객이 지식 질문 · 다른 시나리오의 말 · 엉뚱한 말을 했을 때
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SECRET, fixture, serve, talk } from './helpers.ts';
import { SWITCH_REPLIES } from '../src/engine/engine.ts';

const ASK = /^하시던 「(.+)」[은는] 그만두고 「(.+)」(으로|로) 넘어갈까요\?$/;
const formOf = (v: { messages: { type: string; index: number }[] }) => v.messages.filter((m) => m.type === 'form').at(-1);

test('입력 폼 도중 다른 시나리오의 말 — 바로 버리지 않고 넘어갈지 묻는다. 아니라고 하면 하던 폼으로 돌아온다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('예약 변경할게요');
  assert.equal(t.view().wait?.type, 'form');
  const asked = await t.say('회의실 예약하고 싶어요');
  const q = t.last();
  assert.equal(asked.wait?.type, 'confirm');
  assert.ok(q.type === 'bot' && ASK.test(q.text), t.raw());
  assert.deepEqual(q.type === 'bot' && q.replies, SWITCH_REPLIES);
  assert.ok(!/abandoned":true/.test(t.raw()), '묻는 동안 폼은 접지 않는다');
  const back = await t.choose(SWITCH_REPLIES[1]);
  assert.equal(back.wait?.type, 'form');
  assert.ok(t.botTexts().includes('이어서 입력해 주세요.'), t.raw());
  assert.equal(back.wait?.index, formOf(back)!.index, '하던 폼을 맨 아래로 다시 붙인다');
});

test('넘어가기로 하면 하던 폼을 접고 새 시나리오를 처음 한 말로 시작한다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('예약 변경할게요');
  await t.say('회의실 예약하고 싶어요');
  const moved = await t.say('네');
  assert.equal(moved.wait?.type, 'form');
  assert.ok(moved.messages.some((m) => m.type === 'form' && m.abandoned), '하던 폼은 접혔다');
  const rec = await app.inject({ method: 'GET', url: `/internal/sessions/${t.id}`, headers: { 'x-internal-secret': SECRET } });
  const trace = (rec.json() as { trace: { kind: string; text: string }[] }).trace;
  assert.ok(trace.some((x) => x.kind === '흐름' && x.text.includes('회의실 예약')), JSON.stringify(trace.slice(-6)));
});

test('모듈 안의 폼에서도 묻고, 아니라고 하면 모듈 안 그 자리로 돌아온다(부른 시나리오로 돌아갈 자리를 잃지 않는다)', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('회의실 예약하고 싶어요');
  const inModule = formOf(t.view())!.index;
  await t.say('예약 변경할게요');
  assert.deepEqual(ASK.exec(t.botTexts().at(-1)!)?.slice(1, 3), ['회의실 예약', '예약 변경'], '모듈(본인 확인) 이름이 아니라 고객이 시작한 바깥 시나리오 이름으로 묻는다');
  const back = await t.say('아니요');
  assert.equal(back.wait?.type, 'form');
  assert.notEqual(back.wait?.index, inModule, '폼을 맨 아래로 옮겼다');
  const rec = await app.inject({ method: 'GET', url: `/internal/sessions/${t.id}`, headers: { 'x-internal-secret': SECRET } });
  assert.ok(!(rec.json() as { trace: { kind: string }[] }).trace.some((x) => x.kind === '중단'), '하던 것을 버리지 않았다');
});

test('묻는 중에 다른 질문을 하면 그 질문에 답하고 하던 단계로 돌아온다. 묻는 중에 하던 폼을 내도 이어 가는 것으로 본다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('예약 변경할게요');
  await t.say('회의실 예약하고 싶어요');
  const answered = await t.say('가가가가');
  assert.equal(answered.wait?.type, 'form', t.raw());
  assert.ok(t.botTexts().includes('이어서 입력해 주세요.'), t.raw());

  const t2 = await talk(app);
  await t2.say('예약 변경할게요');
  await t2.say('회의실 예약하고 싶어요');
  const submitted = await t2.send({ type: 'form', values: {} });
  assert.equal(submitted.wait?.type, 'form', '빈 폼이라 검증에 걸려 폼을 다시 기다린다(409 가 아니다)');
});

test('제출 검증에 걸린 뒤에도 같다 — 다른 시나리오면 묻고, 엉뚱한 말이면 답하지 않고 폼으로 돌아온다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('예약 변경할게요');
  await t.send({ type: 'form', values: {} });
  assert.equal(t.view().wait?.type, 'form');
  await t.say('회의실 예약하고 싶어요');
  assert.ok(ASK.test(t.botTexts().at(-1)!), t.raw());
  await t.say('아니에요');
  const odd = await t.say('가가가가');
  assert.equal(odd.wait?.type, 'form');
  assert.ok(t.botTexts().at(-1) === '이어서 입력해 주세요.', t.raw());
});

test('모듈 안에서 바깥 시나리오의 말을 다시 하면 묻지 않고 하던 자리를 이어 간다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('회의실 예약하고 싶어요');
  const inModule = t.view().wait;
  const again = await t.say('회의실 예약하고 싶어요');
  assert.notEqual(again.wait?.type, 'confirm', t.raw());
  assert.equal(again.wait?.type, inModule?.type);
  assert.ok(t.botTexts().some((x) => x.includes('지금 「회의실 예약」')), t.raw());
});

test('상담사 연결 · 같은 시나리오의 말은 묻지 않는다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('예약 변경할게요');
  const same = await t.say('예약 바꾸고 싶어요');
  assert.equal(same.wait?.type, 'form');
  assert.ok(t.botTexts().some((x) => x.startsWith('지금 「예약 변경」')), t.raw());
  const handoff = await t.say('상담사 연결해 주세요');
  assert.notEqual(handoff.wait?.type, 'confirm');
});

test('고객용 이름이 있으면 넘어갈지 묻는 말에 그 이름을, 없으면 시나리오 이름을 쓴다(고칠목록 E-1)', async () => {
  const snap = fixture();
  snap.flows = snap.flows.map((f) => (f.name === '회의실 예약' ? { ...f, customerName: ' 회의실 잡기 ' } : f.name === '예약 변경' ? { ...f, customerName: '' } : f));
  const { app } = await serve(snap);
  const t = await talk(app);
  await t.say('예약 변경할게요');
  await t.say('회의실 예약하고 싶어요');
  assert.deepEqual(ASK.exec(t.botTexts().at(-1)!)?.slice(1, 3), ['예약 변경', '회의실 잡기'], '빈 고객용 이름은 시나리오 이름으로');
});

/** 「회의실 예약」 첫 단계를 지점 목록으로 바꾼 봇 — 목록 대기 중 다른 시나리오의 말로 전환 확인을 띄운다 */
function listFirst() {
  const snap = fixture() as unknown as { flows: { name: string; graph: { nodes: { id: string; type: string }[]; edges: { id: string; from: string; port: string; to: string }[] } }[] };
  const g = snap.flows.find((f) => f.name === '회의실 예약')!.graph;
  const start = g.nodes.find((n) => n.type === 'start')!;
  const first = g.edges.find((x) => x.from === start.id)!;
  g.nodes.push({ id: 'zl', type: 'list', title: '지점', cfg: { from: 'manual', fields: [{ key: 'name', label: '지점', type: 'text' }], rows: [{ name: '강남점' }, { name: '판교점' }], layout: 'vertical', cols: 2, max: 0, html: '<b>{name}</b>', css: '', title: '지점을 골라 주세요', pick: 'next' } } as never);
  g.edges.push({ id: 'zl1', from: 'zl', port: '고름', to: first.to });
  first.to = 'zl';
  return snap as unknown as ReturnType<typeof fixture>;
}

test('전환 확인 중 물음꼴은 목록 항목 이름이 들어 있어도 고르지 않고 질문으로 본다(E-1c)', async () => {
  const { app } = await serve(listFirst());
  const t = await talk(app);
  await t.say('회의실 예약하고 싶어요');
  assert.equal(t.view().wait?.type, 'list', t.raw());
  await t.say('예약 변경할게요');
  assert.equal(t.view().wait?.type, 'confirm', t.raw());
  await t.say('강남점 회의실 요금은 얼마예요?');
  const list = t.view().messages.find((m) => m.type === 'list') as { chosen?: number | null } | undefined;
  assert.equal(list?.chosen ?? null, null, `물음꼴로는 고르지 않는다 ${t.raw()}`);
  // 물음꼴이 아니면 지금처럼 항목 이름으로 고른다
  const p = await talk(app);
  await p.say('회의실 예약하고 싶어요');
  await p.say('예약 변경할게요');
  await p.say('강남점이요');
  const picked = p.view().messages.find((m) => m.type === 'list') as { chosen?: number | null } | undefined;
  assert.equal(picked?.chosen, 0, p.raw());
});
