// E-1d — 폼을 기다리는 동안 칸 값만 든 말이 같은 슬롯을 가진 다른 흐름 인텐트로 나뉘어도 흐름 전환보다 칸 채우기가 먼저다.
// 시연 봇(재고 · 발주 상담)의 모양을 실명 없이 옮긴 작은 봇: 두 흐름의 시작 인텐트가 같은 슬롯(emp_no · phone4)을 가진다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, serve, talk } from './helpers.ts';
import type { Snapshot } from '../src/snapshot.ts';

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

