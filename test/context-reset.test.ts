// 값 초기화(4-CTX) — 값 설정 여러 줄 · 비우기 범위 · 들어갈 때 비우기 · 실행 기록 · 검사 문장. 명세 docs/값_초기화_명세.md 7절의 서버 · 엔진 몫
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, serve, talk } from './helpers.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { SWITCH_REPLIES } from '../src/engine/engine.ts';
import { botVarUsage, evalRow, setLines, varsProduced, varsUsed } from '../src/engine/rules.ts';
import type { Bot, Flow, GNode } from '../src/engine/types.ts';

const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
const ent = (id: string, name: string, values: Record<string, string[]>) => ({ id, name, desc: '', type: 'list', pattern: '', values: Object.entries(values).map(([value, synonyms]) => ({ value, synonyms })) });
const ASK_COLOR = '어떤 색으로 할까요?', ASK_AGAIN = '다시 할까요?', DONE = '주문을 받았어요.';
type Line = Record<string, unknown>;
const setNode = (id: string, lines: Line[] | null, old?: { key: string; value: string }) => ({ id, type: 'set', title: id, cfg: lines ? { lines } : old });

/** 코트 주문 — 색(슬롯 · 버튼)을 받은 뒤 값 설정을 지나 끝 말. middle 은 시작과 끝 말 사이의 노드들(차례로 「다음」으로 잇는다) */
function coatBot({ middle = [] as Record<string, unknown>[], extraFlows = [] as Record<string, unknown>[], hide = false } = {}): Snapshot {
  const base = fixture();
  const ids = ['n0', ...middle.map((n) => String(n.id)), 'nd'];
  const flow = {
    id: 'f_coat', name: '코트 주문', kind: '일반', active: true, ver: 1,
    graph: {
      nodes: [{ id: 'n0', type: 'start', title: '시작', cfg: { intent: '코트 주문' } }, ...middle, { id: 'nd', type: 'message', title: '끝 말', cfg: { text: DONE } }],
      edges: ids.slice(1).map((to, i) => e(`x${i}`, ids[i], middle[i - 1]?.type === 'module' ? '완료' : '다음', to)),
    },
  };
  const entities = [{ ...ent('color_e', '색상', { 빨강: ['레드'], 파랑: ['블루'] }), ...(hide ? { echoHide: true } : {}) }];
  const intents = [
    { name: '코트 주문', examples: ['코트 주문할래요', '코트 사고 싶어요', '빨강 코트 주문'], slots: [{ name: 'color', entity: 'color_e' }], answer: '' },
    { name: '환불 문의', examples: ['환불 문의할래요', '환불하고 싶어요'], slots: [], answer: '' },
  ];
  const refund = { id: 'f_ref', name: '환불 문의', kind: '일반', active: true, ver: 1, graph: { nodes: [{ id: 'r0', type: 'start', title: '시작', cfg: { intent: '환불 문의' } }, { id: 'r1', type: 'message', title: '안내', cfg: { text: '환불 안내예요.' } }], edges: [e('y0', 'r0', '다음', 'r1')] } };
  return { ...base, flows: [...base.flows.filter((f) => f.kind !== '일반'), flow, refund, ...extraFlows], entities, intents } as unknown as Snapshot;
}

async function go(snap: Snapshot, said = '레드 코트 주문할래요') {
  const { app, store } = await serve(snap);
  const t = await talk(app);
  await t.say(said);
  const st = (await store.session(t.id))!.state;
  return { t, store, trace: st.trace, vars: st.vars };
}
const userKeys = (vars: Record<string, unknown>) => Object.keys(vars).filter((k) => !k.startsWith('sys_')).sort();

test('옛 모양 { key, value } — 지금과 똑같이 넣고, 빈 값이면 빈 글자를 넣는다(시험 1)', async () => {
  const { vars, trace, t } = await go(coatBot({ middle: [setNode('s1', null, { key: 'memo', value: '{color} 코트' }), setNode('s2', null, { key: 'color', value: '' })] }));
  assert.equal(t.botTexts().at(-1), DONE);
  assert.equal(vars.memo, '빨강 코트');
  assert.equal(vars.color, '', '옛 비우기 노드는 빈 글자');
  assert.ok(trace.some((x) => x.kind === '값' && x.text === 'memo = 빨강 코트'));
  assert.deepEqual(setLines({ key: 'a', value: '' }), [{ op: 'set', key: 'a', value: '' }]);
});

test('여러 줄 — 위에서 아래로 실행하고, 아래 줄은 위 줄 값을 읽는다(시험 2)', async () => {
  const { vars, trace } = await go(coatBot({ middle: [setNode('s1', [{ op: 'set', key: 'a', value: 'x' }, { op: 'set', key: 'b', value: '{a}-y' }, { op: 'set', key: 'old_color', value: '{color}' }, { op: 'clear', keys: ['color'] }, { op: 'set', key: 'a', value: '{b}!' }])] }));
  assert.equal(vars.a, 'x-y!');
  assert.equal(vars.b, 'x-y');
  assert.equal(vars.old_color, '빨강', '옮겨 두고 → 비우기');
  assert.ok(!('color' in vars), '비우면 변수에서 없앤다');
  assert.deepEqual(trace.filter((x) => x.kind === '값' || x.kind === '비움').map((x) => `${x.kind} · ${x.text}`), ['값 · a = x', '값 · b = x-y', '값 · old_color = 빨강', '비움 · 고른 값 1개(color)', '값 · a = x-y!']);
});

test('비우기 ① 고른 이름 — 딸린 이름(_label · _count · _id · _from_iso · _to_iso)도 빈다. 없는 이름이면 「비울 값 없음」(시험 3 · 7)', async () => {
  const made = ['pick', 'pick_label', 'pick_count', 'pick_id', 'pick_from_iso', 'pick_to_iso', 'picker'].map((key) => ({ op: 'set', key, value: 'v' }));
  const { vars, trace } = await go(coatBot({ middle: [setNode('s1', made), setNode('s2', [{ op: 'clear', keys: ['pick'] }, { op: 'clear', keys: ['zzz'] }])] }));
  assert.deepEqual(userKeys(vars), ['color', 'picker'], '이름이 비슷한 다른 변수(picker)는 남는다');
  const notes = trace.filter((x) => x.kind === '비움').map((x) => x.text);
  assert.deepEqual(notes, ['고른 값 6개(pick, pick_label, pick_count 외 3)', '비울 값 없음']);
});

test('비우기 ② 이 흐름 값 · ③ 시스템 값 빼고 전부 — 남길 이름(과 딸린 이름)은 남고, sys_ 는 늘 남는다(시험 3)', async () => {
  const fill = setNode('s1', [{ op: 'set', key: 'a', value: '1' }, { op: 'set', key: 'keep', value: 'k' }, { op: 'set', key: 'keep_label', value: 'K' }]);
  const flowRun = await go(coatBot({ middle: [fill, setNode('s2', [{ op: 'clear', scope: 'flow', keep: ['keep'] }])] }));
  assert.deepEqual(userKeys(flowRun.vars), ['keep', 'keep_label']);
  assert.equal(flowRun.vars.sys_channel, '웹 채팅');
  assert.equal(flowRun.trace.find((x) => x.kind === '비움')?.text, '이 흐름 값 2개(color, a)');
  const allRun = await go(coatBot({ middle: [fill, setNode('s2', [{ op: 'clear', scope: 'all', keep: ['a'] }])] }));
  assert.deepEqual(userKeys(allRun.vars), ['a']);
  assert.ok(Object.keys(allRun.vars).some((k) => k.startsWith('sys_')), 'sys_ 는 남는다');
  assert.equal(allRun.trace.find((x) => x.kind === '비움')?.text, '시스템 값 빼고 전부 3개(color, keep, keep_label)');
});

test('비우기 ② 모듈 안 — 그 모듈이 만드는 값만 비우고, 부른 시나리오에서 넘어온 값은 남는다(시험 4)', async () => {
  const mod = {
    id: 'f_mod', name: '메모 모듈', kind: '모듈', active: true, ver: 1,
    graph: { nodes: [{ id: 'm0', type: 'start', title: '시작', cfg: {} }, setNode('ms', [{ op: 'set', key: 'inner', value: '안' }, { op: 'clear', scope: 'flow' }]), { id: 'me', type: 'end', title: '끝', cfg: { result: '완료' } }], edges: [e('z0', 'm0', '다음', 'ms'), e('z1', 'ms', '다음', 'me')] },
  };
  const { vars, trace } = await go(coatBot({ middle: [setNode('s1', [{ op: 'set', key: 'outer', value: '바깥' }, { op: 'set', key: 'inner', value: '' }]), { id: 'call', type: 'module', title: '모듈 부르기', cfg: { module: 'f_mod' } }], extraFlows: [mod] }));
  assert.equal(vars.outer, '바깥');
  assert.equal(vars.color, '빨강', '부른 시나리오의 슬롯도 남는다');
  assert.ok(!('inner' in vars));
  assert.equal(trace.find((x) => x.kind === '비움')?.text, '이 흐름 값 1개(inner)');
});

/** 들어갈 때 비우기 — 색 노드(값이 있으면 묻지 않기)에 「color」 비우기. 다시 하기 선으로 색 노드에 돌아온다 */
function againBot(): Snapshot {
  const snap = coatBot();
  const f = snap.flows.find((x) => x.id === 'f_coat')!;
  f.graph = {
    nodes: [
      { id: 'n0', type: 'start', title: '시작', cfg: { intent: '코트 주문' } },
      { id: 'nc', type: 'choice', title: '색', clear: { keys: ['color'] }, cfg: { text: ASK_COLOR, saveTo: 'color', skipIfSet: true, options: ['빨강', '파랑'].map((v) => ({ label: v, entity: { id: 'color_e', value: v } })) } },
      setNode('ns', [{ op: 'set', key: 'memo', value: '{color} 코트' }]),
      { id: 'nq', type: 'choice', title: '다시', cfg: { text: ASK_AGAIN, options: [{ label: '다시' }, { label: '끝' }] } },
      { id: 'nd', type: 'message', title: '끝 말', cfg: { text: DONE } },
    ],
    edges: [e('x0', 'n0', '다음', 'nc'), e('x1', 'nc', '빨강', 'ns'), e('x2', 'nc', '파랑', 'ns'), e('x3', 'ns', '다음', 'nq'), e('x4', 'nq', '다시', 'nc'), e('x5', 'nq', '끝', 'nd')],
  } as unknown as Flow['graph'];
  return snap;
}

test('들어갈 때 비우기 — 선으로 같은 노드에 들어올 때마다 비우고 다시 묻는다. 「비어 있음」 조건은 참(시험 5 · 6)', async () => {
  const { app, store } = await serve(againBot());
  const t = await talk(app);
  await t.say('레드 코트 주문할래요');
  assert.equal(t.botTexts().at(-1), ASK_COLOR, '시작 다음 노드에 두면 시작 슬롯도 비운다(명세 3절)');
  await t.choose('빨강');
  assert.equal(t.botTexts().at(-1), ASK_AGAIN);
  await t.choose('다시');
  assert.equal(t.botTexts().at(-1), ASK_COLOR, '값이 있으면 묻지 않기가 다시 묻는다');
  const st = (await store.session(t.id))!.state;
  assert.ok(!('color' in st.vars));
  assert.equal(st.vars.memo, '빨강 코트', '고르지 않은 값은 남는다');
  assert.ok(evalRow({ target: 'color', op: 'empty', value: '' }, st.vars));
  const entered = st.trace.filter((x) => x.kind === '들어갈 때 비움').map((x) => x.text);
  assert.deepEqual(entered, ['고른 값 1개(color)', '고른 값 1개(color)']);
  // 그 노드 기록 앞에 둔다 — 비움 다음에 색 노드의 기록(출구 · 건너뛰기)이 온다
  const at = st.trace.findLastIndex((x) => x.kind === '들어갈 때 비움');
  assert.ok(st.trace.slice(0, at).some((x) => x.kind === '출구' && x.text === '다시 → 다시'));
});

test('들어갈 때 비우기 — 중간 질문 뒤 하던 단계로 돌아올 때는 비우지 않는다(시험 5)', async () => {
  const { app, store } = await serve(againBot());
  const t = await talk(app);
  await t.say('코트 주문할래요');
  await t.choose('파랑');
  await t.choose('다시');
  await t.choose('빨강');
  assert.equal(t.botTexts().at(-1), ASK_AGAIN);
  const count = async () => (await store.session(t.id))!.state.trace.filter((x) => x.kind === '들어갈 때 비움').length;
  const before = await count();
  await t.say('환불 문의할래요');
  await t.choose(SWITCH_REPLIES[1]);
  assert.ok(t.botTexts().includes('이어서 골라 주세요.'), t.raw());
  assert.equal(await count(), before);
  assert.equal((await store.session(t.id))!.state.vars.color, '빨강');
});

test('실행 기록 — 가림 엔터티 값은 값 넣기 줄 · 비우기 줄에서도 원문으로 나오지 않는다(시험 7)', async () => {
  const { trace, vars } = await go(coatBot({ hide: true, middle: [setNode('s1', [{ op: 'set', key: 'memo', value: '{color} 코트' }, { op: 'clear', keys: ['memo'] }])] }));
  assert.equal(vars.color, '빨강', '값은 그대로');
  const text = JSON.stringify(trace);
  assert.ok(!text.includes('빨강'), text);
  assert.ok(trace.some((x) => x.kind === '값' && x.text === 'memo = ●●●● 코트'));
});

/* ── 쓰는 곳(시험 9) ── */
const ruleBot = (nodes: Record<string, unknown>[]): { bot: Bot } => {
  const flow = { id: 'f1', name: '흐름', kind: '일반', active: false, live: null, graph: { nodes: [{ id: 'n0', type: 'start', title: '시작', cfg: { intent: '문의' } }, ...nodes], edges: [] } } as unknown as Flow;
  return { bot: { id: 'b', name: '봇', intents: [], entities: [], contexts: [], flows: [flow], tools: [] } as unknown as Bot };
};

test('쓰는 곳 — 값 넣기 줄은 만드는 곳, 비우기 줄 · 들어갈 때 비우기의 이름은 쓰는 곳(쓰지 않는 변수 지우기가 지우지 않는다)(시험 9)', () => {
  const s = setNode('s', [{ op: 'set', key: 'a', value: '{b}' }, { op: 'clear', keys: ['c'] }, { op: 'clear', scope: 'flow', keep: ['d'] }]) as unknown as GNode;
  assert.deepEqual(varsProduced(s).map((v) => v.key), ['a']);
  assert.deepEqual(varsUsed(s), [{ key: 'b', where: '값' }, { key: 'c', where: '비우기' }, { key: 'd', where: '비우기 남길 이름' }]);
  const m = { id: 'm', type: 'message', title: '안내', cfg: { text: '' }, clear: { keys: ['e'] } } as unknown as GNode;
  assert.deepEqual(varsUsed(m), [{ key: 'e', where: '들어갈 때 비우기' }]);
  const { bot } = ruleBot([s, m] as unknown as Record<string, unknown>[]);
  const usage = botVarUsage(bot);
  assert.deepEqual(['c', 'd', 'e'].map((k) => usage[k]?.used), [['흐름 › s'], ['흐름 › s'], ['흐름 › 안내']]);
});
