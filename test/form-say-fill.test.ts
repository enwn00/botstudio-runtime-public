// E-1d — 폼을 기다리는 동안 칸 값만 든 말이 같은 슬롯을 가진 다른 흐름 인텐트로 나뉘어도 흐름 전환보다 칸 채우기가 먼저다.
// 시연 봇(재고 · 발주 상담)의 모양을 실명 없이 옮긴 작은 봇: 두 흐름의 시작 인텐트가 같은 슬롯(emp_no · phone4)을 가진다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, serve, talk } from './helpers.ts';
import { toBot, type Snapshot } from '../src/snapshot.ts';
import { problems } from '../src/engine/rules.ts';
import type { Flow } from '../src/engine/types.ts';

const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
const SLOTS = [{ name: 'emp_no', entity: 'emp_e' }, { name: 'phone4', entity: 'phone4_e' }];

function orderBot(): Snapshot {
  const snap = fixture();
  const form = { id: 'o2', type: 'form', title: '본인 확인', cfg: { sayToSubmit: false, fields: [
    { key: 'emp_no', label: '사번', type: 'text', required: true, visible: null },
    { key: 'phone4', label: '휴대폰 뒤 4자리', type: 'text', required: true, visible: null },
  ] } };
  const order = {
    id: 'f_order', name: '발주 요청 현황', kind: '일반', active: true, ver: 1,
    graph: { nodes: [{ id: 'o0', type: 'start', title: '시작', cfg: { intent: '발주 요청 현황' } }, form, { id: 'o9', type: 'end', title: '끝', cfg: { text: '' } }], edges: [e('a1', 'o0', '다음', 'o2'), e('a2', 'o2', '완료', 'o9')] },
  };
  const stock = {
    id: 'f_stock', name: '재고 점검 · 발주', kind: '일반', active: true, ver: 1,
    graph: { nodes: [{ id: 's0', type: 'start', title: '시작', cfg: { intent: '재고 점검 · 발주' } }, { id: 's1', type: 'message', title: '안내', cfg: { text: '재고 점검을 시작할게요.' } }, { id: 's9', type: 'end', title: '끝', cfg: { text: '' } }], edges: [e('b1', 's0', '다음', 's1'), e('b2', 's1', '다음', 's9')] },
  };
  const entities = [
    { id: 'emp_e', name: '사번', desc: '', type: 'regex', pattern: '[A-Z]{2}\\d{4}', values: [] },
    { id: 'phone4_e', name: '휴대폰 뒤 4자리', desc: '', type: 'regex', pattern: '(?<!\\d)\\d{4}(?!\\d)', values: [] },
  ];
  const intents = [
    { name: '재고 점검 · 발주', examples: ['재고 점검', '재고 발주', 'CC2041 1234 재고 점검'], slots: SLOTS, answer: '' },
    { name: '발주 요청 현황', examples: ['발주 요청 현황', '발주 요청한 거 어떻게 됐어요'], slots: SLOTS, answer: '' },
  ];
  return { ...snap, intro: { ...snap.intro, use: false }, flows: [order, stock, ...snap.flows.filter((f) => f.kind === '폴백' || f.kind === '상담사')], entities, intents, knowledge: { docs: [], chunks: [] } } as unknown as Snapshot;
}

async function atForm() {
  const { app, store } = await serve(orderBot());
  const t = await talk(app);
  await t.say('발주 요청 현황');
  assert.equal(t.last().type, 'form', t.raw());
  return { t, store };
}

test('E-1d — 폼 대기 중 「CC2041 1234」가 다른 흐름 인텐트로 나뉘어도 전환을 묻지 않고 하던 폼 칸을 채운다', async () => {
  const { t, store } = await atForm();
  await t.say('CC2041 1234');
  const form = t.last();
  assert.ok(form.type === 'form' && !form.done, t.raw());
  assert.deepEqual(form.type === 'form' && form.values, { emp_no: 'CC2041', phone4: '1234' }, t.raw());
  assert.ok(!t.botTexts().some((x) => x.includes('재고 점검')), t.raw());
  const trace = (await store.session(t.id))!.state.trace;
  assert.ok(trace.some((x) => x.kind === '나누기' && x.text.includes('#재고 점검 · 발주(다른 흐름)') && x.text.includes('폼 칸 emp_no=CC2041')), JSON.stringify(trace.slice(-4)));
});

test('E-1d — 물음꼴이거나 칸 값 말고 다른 내용이 있는 말은 지금처럼 흐름 전환으로 본다', async () => {
  for (const said of ['CC2041 1234 재고 점검', 'CC2041 1234 재고 점검할 수 있어?']) {
    const { t } = await atForm();
    await t.say(said);
    assert.ok(!t.botTexts().some((x) => x.includes('채웠어요')), `${said}: 칸을 채우지 않아야 함 ${t.raw()}`);
    assert.ok(t.botTexts().some((x) => x.includes('재고 점검')), `${said}: 지금처럼 전환을 물음 ${t.raw()}`);
  }
});

// E-4c — 말로 채우는 칸이 있는데 시작 인텐트에 같은 이름의 슬롯이 하나도 없으면 안내(공개를 막지 않음)
test('E-4c — 칸 key 와 같은 이름의 슬롯이 시작 인텐트에 없으면 안내, 하나라도 있거나 모듈 · 말로 못 채우는 칸뿐이면 없다', () => {
  const bot = toBot(orderBot());
  const order = bot.flows.find((f) => f.id === 'f_order')!;
  const notes = (b: typeof bot, f: Flow) => problems(f, b).filter((p) => p.text.includes('말로 칸을 채울 수 없습니다'));
  assert.deepEqual(notes(bot, order), [], '슬롯 이름 = 칸 key');

  const renamed = { ...bot, intents: bot.intents.map((it) => (it.name === '발주 요청 현황' ? { ...it, slots: it.slots.map((sl) => ({ ...sl, name: `x_${sl.name}` })) } : it)) };
  assert.deepEqual(notes(renamed, order).map((p) => [p.level, p.node, p.text]), [['info', 'o2', '「본인 확인」: 시작 인텐트 「발주 요청 현황」에 칸 key 와 같은 이름의 슬롯이 없어 고객이 말로 칸을 채울 수 없습니다. 말로도 받으려면 그 인텐트에 슬롯을 더하고 슬롯 이름을 칸 key(emp_no · phone4)와 같게 하세요']]);
  const noSlots = { ...bot, intents: bot.intents.map((it) => ({ ...it, slots: [] })) };
  assert.equal(notes(noSlots, order).length, 1, '슬롯이 하나도 없는 인텐트(B 봇 모양)');

  const module = { ...order, kind: '모듈', graph: { ...order.graph, nodes: order.graph.nodes.map((n) => (n.type === 'start' ? { ...n, cfg: {} } : n)) } } as Flow;
  assert.deepEqual(notes(noSlots, module), [], '모듈은 부르는 흐름마다 달라 보지 않는다');
  const phoneOnly = { ...order, graph: { ...order.graph, nodes: order.graph.nodes.map((n) => (n.type === 'form' ? { ...n, cfg: { ...n.cfg, fields: [{ key: 'p', label: '휴대폰', type: 'phone_verify', required: true, visible: null }] } } : n)) } } as Flow;
  assert.deepEqual(notes(noSlots, phoneOnly), [], '말로 채우지 않는 칸뿐');
});

// F-4c — 가림 칸(원본 보관 꺼짐)은 말로 채우지 않고 직접 넣으라고 알린다. 채워 두면 가린 모양만 남아 제출 때 「다시 입력」에 걸린다
function maskedBot(): Snapshot {
  const snap = orderBot() as unknown as { flows: { id: string; graph: { nodes: { type: string; cfg: { fields?: Record<string, unknown>[] } }[] } }[] };
  const form = snap.flows.find((f) => f.id === 'f_order')!.graph.nodes.find((n) => n.type === 'form')!;
  form.cfg.fields = form.cfg.fields!.map((f) => (f.key === 'emp_no' ? { ...f, mask: 'name' } : f));
  return snap as unknown as Snapshot;
}

test('F-4c — 말로 채울 때 가림 칸은 비워 두고 직접 넣으라고 알리며, 다른 칸은 채운다. 그 뒤 [확인]은 다시 입력에 걸리지 않는다', async () => {
  const { app, store } = await serve(maskedBot());
  const t = await talk(app);
  await t.say('발주 요청 현황');
  await t.say('CC2041 1234');
  const form = t.last();
  assert.deepEqual(form.type === 'form' && form.values, { phone4: '1234' }, t.raw());
  assert.equal(t.botTexts().at(-1), '말씀하신 「1234」를 채웠어요. 사번은 가려서 다루는 칸이라 칸에 직접 넣어 주세요. 확인하고 보내 주세요.');
  const trace = (await store.session(t.id))!.state.trace;
  assert.ok(trace.some((x) => x.kind === '나누기' && x.text.includes('emp_no(가림 칸 · 직접 입력)')), JSON.stringify(trace.slice(-3)));
  await t.send({ type: 'form', values: { emp_no: 'CC2041', phone4: '1234' } });
  const done = t.view().messages.findLast((m) => m.type === 'form');
  assert.ok(done && done.type === 'form' && done.done && !Object.keys(done.errors).length, t.raw());
});

test('F-4c — 가림 칸 값만 말하면 칸을 채우지 않고 직접 넣으라는 안내와 함께 폼을 다시 붙인다', async () => {
  const { app } = await serve(maskedBot());
  const t = await talk(app);
  await t.say('발주 요청 현황');
  await t.say('CC2041');
  assert.equal(t.botTexts().at(-1), '말씀하신 사번은 가려서 다루는 칸이라 칸에 직접 넣어 주세요.', t.raw());
  const form = t.last();
  assert.ok(form.type === 'form' && !form.done && !form.values.emp_no, t.raw());
});

test('F-4d ③ — 폼 가림 칸과 이름이 같은 슬롯은 가려서 넣어, 폼을 그만둬도 변수에 원문이 남지 않는다', async () => {
  const { app, store } = await serve(maskedBot());
  const t = await talk(app);
  await t.say('발주 요청 현황 CC2041');
  const vars = (await store.session(t.id))!.state.vars;
  assert.ok(vars.emp_no && vars.emp_no !== 'CC2041', JSON.stringify(vars));
  await t.send({ type: 'form_exit' });
  assert.notEqual((await store.session(t.id))!.state.vars.emp_no, 'CC2041');
});
