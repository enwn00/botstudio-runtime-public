// 값이 있으면 건너뛰기(skipIfSet) · 한 말의 여러 값으로 함께 채우기 — 명세 2-4 · 2-5
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, serve, talk } from './helpers.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { tokensOf } from '../src/engine/rules.ts';

const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
const ent = (id: string, name: string, values: Record<string, string[]>) => ({ id, name, desc: '', type: 'list', pattern: '', values: Object.entries(values).map(([value, synonyms]) => ({ value, synonyms })) });
const ASK_COLOR = '어떤 색으로 할까요?', ASK_SIZE = '사이즈는요?', DONE = '주문을 받았어요.';

function coatBot({ skip = { color: true, size: true }, sizeFirst = false } = {}): Snapshot {
  const base = fixture();
  const colors = ['빨강', '파랑'], sizes = ['S', 'M', 'L'];
  const color = { id: 'nc', type: 'choice', title: '색', cfg: { text: ASK_COLOR, saveTo: 'color', skipIfSet: skip.color, options: colors.map((v) => ({ label: v, entity: { id: 'color_e', value: v } })) } };
  const size = { id: 'ns', type: 'choice', title: '사이즈', cfg: { text: ASK_SIZE, saveTo: 'size', skipIfSet: skip.size, options: sizes.map((v) => ({ label: v, entity: { id: 'size_e', value: v } })) } };
  const [first, second] = sizeFirst ? [size, color] : [color, size];
  const portsOf = (n: typeof color) => n.cfg.options.map((o) => o.label);
  const flow = {
    id: 'f_coat', name: '코트 주문', kind: '일반', active: true, ver: 1,
    graph: {
      nodes: [{ id: 'n0', type: 'start', title: '시작', cfg: { intent: '코트 주문' } }, first, second, { id: 'nd', type: 'message', title: '끝 말', cfg: { text: DONE } }],
      edges: [e('x0', 'n0', '다음', first.id), ...portsOf(first).map((p, i) => e(`x1${i}`, first.id, p, second.id)), ...portsOf(second).map((p, i) => e(`x2${i}`, second.id, p, 'nd'))],
    },
  };
  const entities = [ent('color_e', '색상', { 빨강: ['레드', '빨간'], 파랑: ['블루'], 초록: ['그린'] }), ent('size_e', '사이즈', { S: ['스몰'], M: ['미디엄'], L: ['라지', 'L 사이즈'] })];
  const intents = [{ name: '코트 주문', examples: ['코트 주문할래요', '코트 사고 싶어요', '빨강 코트 주문', '코트 L 사이즈 주문'], slots: [{ name: 'color', entity: 'color_e' }, { name: 'size', entity: 'size_e' }], answer: '' }];
  return { ...base, flows: [...base.flows.filter((f) => f.kind !== '일반'), flow], entities, intents } as unknown as Snapshot;
}

async function run(snap: Snapshot, turns: string[]) {
  const { app, store } = await serve(snap);
  const t = await talk(app);
  for (const x of turns) await t.say(x);
  return { t, trace: (await store.session(t.id))!.state.trace, vars: (await store.session(t.id))!.state.vars };
}

test('건너뛰기 — 슬롯으로 색이 들어온 채 시작하면 색 노드는 묻지 않고 확인 문구만 말하고 빨강 출구로 간다', async () => {
  const { t } = await run(coatBot(), ['레드 코트 주문할래요']);
  const texts = t.botTexts();
  assert.ok(texts.includes('「빨강」으로 진행할게요.'), t.raw());
  assert.ok(!texts.includes(ASK_COLOR), t.raw());
  assert.equal(texts.at(-1), ASK_SIZE);
});

test('건너뛰기 — 값이 없으면 묻고, 값이 보기 밖이면 묻고, 스위치를 끈 노드는 값이 있어도 묻는다', async () => {
  assert.equal((await run(coatBot(), ['코트 주문할래요'])).t.botTexts().at(-1), ASK_COLOR);
  const out = await run(coatBot(), ['그린 코트 주문할래요']);
  assert.equal(out.t.botTexts().at(-1), ASK_COLOR);
  assert.ok(out.trace.some((x) => x.kind === '건너뛰기' && x.text === '건너뛰지 않음 · 값 「초록」이 보기에 없음'));
  assert.equal((await run(coatBot({ skip: { color: false, size: true } }), ['레드 코트 주문할래요'])).t.botTexts().at(-1), ASK_COLOR);
});

test('건너뛰기 — 확인 문구를 적어 두면 그 문구(변수 넣기 가능)를 말한다', async () => {
  const snap = coatBot();
  const n = (snap.flows.find((f) => f.id === 'f_coat')!.graph.nodes as { id: string; cfg: Record<string, unknown> }[]).find((x) => x.id === 'nc')!;
  n.cfg.skipText = '{color} 색으로 준비할게요.';
  assert.ok((await run(snap, ['레드 코트 주문할래요'])).t.botTexts().includes('빨강 색으로 준비할게요.'));
});

test('건너뛰기 — 문구의 {변수|조사}는 값의 받침에 맞는 조사를 붙인다', async () => {
  const snap = coatBot();
  const n = (snap.flows.find((f) => f.id === 'f_coat')!.graph.nodes as { id: string; cfg: Record<string, unknown> }[]).find((x) => x.id === 'nc')!;
  n.cfg.skipText = '{color|으로} 준비하고, {color|을} 기억할게요.';
  assert.ok((await run(snap, ['레드 코트 주문할래요'])).t.botTexts().includes('빨강으로 준비하고, 빨강을 기억할게요.'));
  const snap2 = coatBot();
  (snap2.flows.find((f) => f.id === 'f_coat')!.graph.nodes as { id: string; cfg: Record<string, unknown> }[]).find((x) => x.id === 'nc')!.cfg.skipText = '{color|로} 준비할게요.';
  assert.ok((await run(snap2, ['블루 코트 주문할래요'])).t.botTexts().includes('파랑으로 준비할게요.'));
  assert.deepEqual(tokensOf('{color|으로} · {size} · {x|뭐}'), ['color', 'size'], '조사 꼴도 변수로 읽고, 모르는 조사는 변수로 보지 않는다');
});

test('함께 채우기 — 색 노드에서 「빨강 L로 주세요」 → 색은 빨강, 사이즈 노드는 「「L」로 진행할게요.」로 지나간다', async () => {
  const { t, trace, vars } = await run(coatBot(), ['코트 주문할래요', '빨강 L로 주세요']);
  assert.equal(vars.color, '빨강');
  assert.equal(vars.size, 'L');
  assert.ok(t.botTexts().includes('「L」로 진행할게요.'), t.raw());
  assert.equal(t.botTexts().at(-1), DONE);
  assert.ok(trace.some((x) => x.kind === '함께 채움' && x.text === 'size=L(사이즈) · 같은 말에서'));
});

test('함께 채우기 — 시작 말에 두 값이 다 있으면 두 노드 모두 묻지 않는다', async () => {
  const { t } = await run(coatBot(), ['빨강 L 사이즈 코트 주문']);
  assert.ok(!t.botTexts().includes(ASK_COLOR) && !t.botTexts().includes(ASK_SIZE), t.raw());
  assert.equal(t.botTexts().at(-1), DONE);
});

test('함께 채우기 — 먼저 고른 값은 뒤 말이 덮어쓰지 않고, 스위치를 끈 노드는 채우지 않는다', async () => {
  const kept = await run(coatBot({ sizeFirst: true }), ['코트 주문할래요', 'M', '빨강이고 M으로요']);
  assert.equal(kept.vars.size, 'M');
  assert.equal(kept.vars.color, '빨강');
  // 고른 값과 다른 값(M 을 고른 뒤 L)은 덮어쓰지도 버리지도 않고 처음부터 다시 볼지 묻는다(QA B3)
  const asked = await run(coatBot({ sizeFirst: true }), ['코트 주문할래요', 'M', '빨강이고 L로요']);
  assert.equal(asked.vars.size, 'M');
  assert.equal(asked.t.botTexts().at(-1), '「L」로 「코트 주문」을 처음부터 다시 볼까요?', asked.t.raw());
  const off = await run(coatBot({ skip: { color: true, size: false } }), ['코트 주문할래요', '빨강 L로 주세요']);
  assert.equal(off.t.botTexts().at(-1), ASK_SIZE);
});

test('검사 — 건너뛰기 설정 값 · 문구 길이는 저장을 막고, 채우는 곳이 없거나 슬롯 이름이 다르면 경고한다', async () => {
  const { choiceCfgErrors, problems } = await import('../src/engine/rules.ts');
  assert.deepEqual(choiceCfgErrors({ options: [{ label: 'A' }], skipIfSet: 'yes', skipText: 'ㄱ'.repeat(201) }, '「색」'), [
    '「색」: 「이미 값이 있으면 묻지 않기」 설정은 켜기 · 끄기만 됩니다',
    '「색」: 건너뛸 때 문구는 200자까지입니다',
  ]);
  const warns = (snap: Snapshot) => problems(snap.flows.find((f) => f.id === 'f_coat') as never, { contexts: [], tools: [], ...snap } as never).filter((p) => p.level === 'warn').map((p) => p.text);
  assert.deepEqual(warns(coatBot()).filter((x) => x.includes('미리')), [], '슬롯 이름 = 저장 이름이면 경고 없음');
  const renamed = coatBot();
  (renamed.intents[0] as { slots: { name: string }[] }).slots[0].name = 'colour';
  assert.deepEqual(warns(renamed).filter((x) => x.includes('미리')), [
    '「색」: 이 값을 미리 채우는 곳이 없어 늘 묻게 됩니다',
    '「색」: 슬롯 「colour」와 저장 이름 「color」가 달라 미리 채워지지 않습니다',
  ]);
});

test('못 알아들었을 때 흐름에서 시나리오로 넘어가면 첫 말의 엔터티로 슬롯을 채운다', async () => {
  const snap = coatBot() as unknown as { flows: { kind: string }[] };
  const fallback = {
    id: 'f_fb', name: '못 알아들었을 때', kind: '폴백', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'b1', type: 'start', title: '시작', cfg: { event: '인텐트로 분류되지 않은 발화' } },
        { id: 'b2', type: 'condition', title: '낱말', cfg: { branches: [{ name: '외투', rows: [{ target: 'sys_utterance', op: 'contains', value: '외투' }] }] } },
        { id: 'b3', type: 'jump', title: '주문으로', cfg: { flow: 'f_coat' } },
        { id: 'b4', type: 'message', title: '모름', cfg: { text: '모르겠어요.' } },
      ],
      edges: [e('y1', 'b1', '다음', 'b2'), e('y2', 'b2', '외투', 'b3'), e('y3', 'b2', '그 외', 'b4')],
    },
  };
  snap.flows = [...snap.flows.filter((f) => f.kind !== '폴백'), fallback];
  // 묻는 말로 둔다 — 슬롯 낱말을 말한 평서문은 이제 폴백을 거치지 않고 바로 시나리오로 간다(slotStatementIntent)
  const { t, trace } = await run(snap as unknown as Snapshot, ['외투를 블루 라지로 맞출 수 있을까요']);
  assert.ok(trace.some((x) => x.kind === '이동'), t.raw());
  assert.ok(t.botTexts().includes('「파랑」으로 진행할게요.') && t.botTexts().includes('「L」로 진행할게요.'), t.raw());
  assert.equal(t.botTexts().at(-1), DONE);
});

test('같은 시나리오 · 슬롯 값만 말함 — 「그 외 먼저」인 버튼 대기면 슬롯을 채운 채 그 외로 간다', async () => {
  const snap = coatBot({ skip: { color: false, size: true } }) as unknown as { flows: { id: string; graph: { nodes: { id: string; cfg: Record<string, unknown> }[]; edges: unknown[] } }[]; intents: { slots: unknown[] }[] };
  snap.intents[0].slots = [{ name: 'size', entity: 'size_e' }];
  const g = snap.flows.find((f) => f.id === 'f_coat')!.graph;
  g.nodes.find((n) => n.id === 'nc')!.cfg.elseFirst = true;
  g.nodes.push({ id: 'ne', type: 'message', title: '그 외', cfg: { text: '사이즈 {size} 먼저 받았어요.' } } as never);
  g.edges.push(e('xe', 'nc', '그 외', 'ne'));
  const { t, trace, vars } = await run(snap as unknown as Snapshot, ['코트 주문할래요', '라지']);
  assert.equal(vars.size, 'L');
  assert.equal(t.botTexts().at(-1), '사이즈 L 먼저 받았어요.', t.raw());
  assert.ok(trace.some((x) => x.text === '같은 시나리오 · 슬롯만 채움 → 그 외 먼저'));
});

test('같은 시나리오 · 다른 조건으로 다시 말함 — 처음부터 다시 볼지 묻고, 네면 새 값으로 다시 시작한다', async () => {
  const snap = coatBot();
  const asked = await run(snap, ['코트 주문할래요', '빨강', '파랑 코트 주문할래요']);
  assert.equal(asked.t.botTexts().at(-1), '「파랑」으로 「코트 주문」을 처음부터 다시 볼까요?', asked.t.raw());
  const again = await run(coatBot(), ['코트 주문할래요', '빨강', '파랑 코트 주문할래요', '네, 다시 볼게요']);
  assert.equal(again.vars.color, '파랑');
  assert.ok(again.t.botTexts().includes('「파랑」으로 진행할게요.'), again.t.raw());
  assert.equal(again.t.botTexts().at(-1), ASK_SIZE);
  const keep = await run(coatBot(), ['코트 주문할래요', '빨강', '파랑 코트 주문할래요', '아니요, 하던 것 할게요']);
  assert.equal(keep.vars.color, '빨강');
  assert.equal(keep.t.botTexts().at(-1), '이어서 골라 주세요.');
  const same = await run(coatBot(), ['코트 주문할래요', '빨강', '빨강 코트 주문할래요']);
  assert.equal(same.t.botTexts().at(-2), '지금 「코트 주문」을 도와드리고 있어요.', '값이 같으면 묻지 않는다');
});

test('함께 채우기 — 버튼을 고른 뒤 남은 말로 하던 시나리오의 슬롯도 채운다(건너뛰기 버튼이 아니어도)', async () => {
  const snap = coatBot({ skip: { color: false, size: false } }) as unknown as { flows: { id: string; graph: { nodes: { id: string; type: string; title: string; cfg: Record<string, unknown> }[] } }[] };
  const g = snap.flows.find((f) => f.id === 'f_coat')!.graph;
  g.nodes = g.nodes.map((n) => (n.id === 'ns' ? { id: 'ns', type: 'message', title: '받은 사이즈', cfg: { text: '사이즈 {size}' } } : n));
  const { t, vars } = await run(snap as unknown as Snapshot, ['코트 주문할래요', '빨강 L로 주세요']);
  assert.equal(vars.color, '빨강');
  assert.equal(vars.size, 'L');
  assert.ok(t.botTexts().includes('사이즈 L'), t.raw());
});

test('보기와 맞는 말에 하던 조건과 다른 값이 섞이면 버리지 않고 처음부터 다시 볼지 묻는다(QA B3)', async () => {
  // 사이즈 M 으로 시작해 색을 기다리는 중 「빨강 라지로 주세요」 — 빨강은 보기와 맞지만 라지(L)는 하던 M 과 다르다
  const asked = await run(coatBot(), ['코트 미디엄 사이즈 주문할래요', '빨강 라지로 주세요']);
  assert.equal(asked.vars.size, 'M', asked.t.raw());
  assert.equal(asked.t.botTexts().at(-1), '「L」로 「코트 주문」을 처음부터 다시 볼까요?', asked.t.raw());
  const again = await run(coatBot(), ['코트 미디엄 사이즈 주문할래요', '빨강 라지로 주세요', '네, 다시 볼게요']);
  assert.deepEqual([again.vars.color, again.vars.size], ['빨강', 'L'], again.t.raw());
  assert.equal(again.t.botTexts().at(-1), DONE);
  // 빈 슬롯을 함께 채우는 것은 그대로(묻지 않음)
  const fill = await run(coatBot(), ['코트 주문할래요', '빨강 라지로 주세요']);
  assert.deepEqual([fill.vars.color, fill.vars.size], ['빨강', 'L']);
  assert.equal(fill.t.botTexts().at(-1), DONE, fill.t.raw());
});

test('보기 대기 중 슬롯 값만 말하면 넣은 조건을 말하고 하던 보기로 돌아온다, 하던 값과 다르면 다시 볼지 묻는다(QA T8)', async () => {
  const filled = await run(coatBot(), ['코트 주문할래요', '라지']);
  assert.equal(filled.vars.size, 'L');
  const texts = filled.t.botTexts();
  assert.match(texts.at(-2)!, /^말씀하신 「L」[을를] 조건에 넣었어요\.$/, filled.t.raw());
  assert.equal(texts.at(-1), '이어서 골라 주세요.');
  const changed = await run(coatBot(), ['코트 미디엄 사이즈 주문할래요', '라지']);
  assert.equal(changed.vars.size, 'M');
  assert.equal(changed.t.botTexts().at(-1), '「L」로 「코트 주문」을 처음부터 다시 볼까요?', changed.t.raw());
});

test('버튼 대기 중 보기에 이은 엔터티의 다른 값을 말하면 그 값을 채워 「그 외」로 간다(시연 요청 18)', async () => {
  const withElse = () => {
    const snap = coatBot();
    const flow = (snap.flows as unknown as { id: string; graph: { nodes: object[]; edges: object[] } }[]).find((f) => f.id === 'f_coat')!;
    flow.graph.nodes.push({ id: 'nx', type: 'message', title: '없는 색', cfg: { text: '{color} 색은 준비하지 않아요.' } });
    flow.graph.edges.push(e('xx', 'nc', '그 외', 'nx'));
    return snap;
  };
  const out = await run(withElse(), ['코트 주문할래요', '초록이요']);
  assert.equal(out.vars.color, '초록');
  assert.equal(out.t.botTexts().at(-1), '초록 색은 준비하지 않아요.', out.t.raw());
  // 물음꼴 · 보기와 맞는 값은 그대로
  assert.equal((await run(withElse(), ['코트 주문할래요', '빨강이요'])).vars.color, '빨강');
  const asked = await run(withElse(), ['코트 주문할래요', '초록도 있어요?']);
  assert.notEqual(asked.t.botTexts().at(-1), '초록 색은 준비하지 않아요.');
});
