// 시연 봇 회귀(4-8 명세 9장 19문장) 중 규칙으로 판정하는 문장 — 광고 대행 상담 시연 봇의 고르는 구조를 실명 없이 옮긴 작은 봇.
// 상담 시나리오는 시작하자마자 인사 흐름의 분야 · 목표 · 신청 버튼으로 넘어간다(시연 봇과 같은 모양 — y3 · y4 의 원인).
// 보기에는 만드는 사람이 넣을 설정(엔터티 값 · 동의어 · 대답 표시 · 그 외 먼저)을 넣었다. 문서는 낱말이 겹치게 만든 가짜 안내다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, serve, talk } from './helpers.ts';
import { createHash } from 'node:crypto';
import type { Snapshot } from '../src/snapshot.ts';
import { echoMasked } from '../src/engine/engine.ts';

const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
const msg = (id: string, text: string) => ({ id, type: 'message', title: id, cfg: { text } });
const ent = (id: string, name: string, values: Record<string, string[]>) => ({ id, name, desc: '', type: 'list', pattern: '', values: Object.entries(values).map(([value, synonyms]) => ({ value, synonyms })) });

const ASK_FIELD = '어떤 광고를 맡기고 싶으세요?';
const ASK_GOAL = '광고로 가장 먼저 얻고 싶은 게 뭔가요?';
const ASK_COND = '업종과 월 예산을 알려 주세요.';
const CONTACT = '연락처를 남겨 주세요.';
const NOT_NOW = '알겠어요. 직접 문의는 대표 메일로 하시면 돼요.';
const GOAL_ELSE = '목표를 잘 못 알아들었어요. 버튼을 눌러 주세요.';

function demoBot(): Snapshot {
  const snap = fixture();
  const fields = ['국내', '해외', '재대행', '매체&제휴', '리테일(쿠팡애즈)'];
  const goals = ['인지도', '앱 설치', '매출(구매)', '리드(문의 · 가입)'];
  const welcome = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'w0', type: 'start', title: '대화 시작', cfg: {} },
        { id: 'wf', type: 'choice', title: '광고 분야', cfg: { text: ASK_FIELD, saveTo: 'ad_field', elseFirst: true, options: fields.map((label) => ({ label, entity: { id: 'ad_field_e', value: label } })) } },
        { id: 'wg', type: 'choice', title: '광고 목표', cfg: { text: ASK_GOAL, saveTo: 'ad_goal', elseFirst: true, options: goals.map((label) => ({ label, entity: { id: 'ad_goal_e', value: label }, ...(label === '매출(구매)' ? { syn: ['판매량'] } : label === '리드(문의 · 가입)' ? { syn: ['상담 문의', '문의'] } : {}) })) } },
        msg('mg', GOAL_ELSE), msg('mc', ASK_COND),
        { id: 'wa', type: 'choice', title: '신청할지', cfg: { text: '이 조건으로 상담을 신청할까요?', saveTo: 'apply_pick', elseFirst: true, options: [{ label: '상담 신청', answer: 'yes' }, { label: '조건 바꾸기', syn: ['다시', '바꿔'] }, { label: '여기까지', answer: 'no' }] } },
        msg('ma', CONTACT), msg('mn', NOT_NOW), { id: 'w9', type: 'end', title: '끝', cfg: { text: '' } },
      ],
      edges: [
        e('a0', 'w0', '다음', 'wf'), ...fields.map((f, i) => e(`af${i}`, 'wf', f, 'wg')),
        ...goals.map((g, i) => e(`ag${i}`, 'wg', g, 'mc')), e('ag9', 'wg', '그 외', 'mg'), e('amg', 'mg', '다음', 'wg'),
        e('amc', 'mc', '다음', 'wa'), e('aa1', 'wa', '상담 신청', 'ma'), e('aa2', 'wa', '조건 바꾸기', 'wf'), e('aa3', 'wa', '여기까지', 'mn'),
        e('ama', 'ma', '다음', 'w9'), e('amn', 'mn', '다음', 'w9'),
      ],
    },
  };
  const consult = {
    id: 'f_consult', name: '광고 대행 상담', kind: '일반', active: true, ver: 1,
    graph: { nodes: [{ id: 'c0', type: 'start', title: '시작', cfg: { intent: '광고 대행 상담' } }, msg('c1', '광고 대행 상담을 시작할게요.'), { id: 'c2', type: 'jump', title: '질문으로', cfg: { flow: 'f_welcome' } }], edges: [e('c01', 'c0', '다음', 'c1'), e('c12', 'c1', '다음', 'c2')] },
  };
  const entities = [
    ent('ad_field_e', '광고 분야', { 국내: ['한국', '국내 광고'], 해외: ['글로벌', '미국', '일본'], 재대행: ['다른 대행사', '대행사인데'], '매체&제휴': ['매체 제휴', '제휴'], '리테일(쿠팡애즈)': ['리테일', '쿠팡', '오픈마켓'] }),
    ent('ad_goal_e', '광고 목표', { 인지도: ['브랜딩', '브랜드 알리', '알리고'], '앱 설치': ['설치', '다운로드'], '매출(구매)': ['매출', '구매', '판매'], '리드(문의 · 가입)': ['리드', '회원가입', '문의 수'] }),
  ];
  const intents = [{ name: '광고 대행 상담', examples: ['광고 대행 상담', '광고 대행 맡기고 싶어요', '광고 대행 문의하려고요'], slots: [], answer: '' }];
  // 낱말이 겹치는 가짜 안내 — 버튼 대기 중 말이 이 문서로 빠지지 않아야 한다
  const docs = [
    { id: 'd_price', title: '판매 · 요금 안내', text: '판매량 · 요금 안내는 상담 신청 때 따로 알려 드려요. 이대로 신청하시면 담당자가 연락드려요.' },
    { id: 'd_brand', title: '브랜드 광고 사례', text: '브랜드를 알리고 싶은 고객사의 사례예요. 우선 노출을 넓히고 상담 문의를 많이 받는 순서로 진행했어요.' },
    { id: 'd_next', title: '다음 단계', text: '다음에 할게요 하셔도 괜찮아요. 목표를 바꿔서 다시 보고 싶으면 언제든 처음부터 다시 볼 수 있어요.' },
  ];
  return {
    ...snap, intro: { ...snap.intro, use: false }, flows: [welcome, consult, ...snap.flows.filter((f) => f.kind === '폴백' || f.kind === '상담사')], entities, intents,
    knowledge: { docs: docs.map(({ id, title }) => ({ id, title, ver: 1 })), chunks: docs.map(({ id, title, text }) => ({ id: `${id}#1`, doc: id, heading: title, text, hash: createHash('sha256').update(text).digest('hex') })) },
  } as unknown as Snapshot;
}

type Turn = string | { choice: string };
const CASES: { id: string; turns: Turn[]; expect: string }[] = [
  { id: 'y3', turns: ['광고 대행 상담', '저희가 대행사인데 다른 대행사에 맡기려고요'], expect: ASK_GOAL },
  { id: 'y4', turns: ['광고 대행 상담', '오픈마켓 광고요'], expect: ASK_GOAL },
  { id: 'z1', turns: ['광고 대행 상담', { choice: '해외' }, '판매량이요'], expect: ASK_COND },
  { id: 'z3', turns: ['광고 대행 상담', { choice: '국내' }, '상담 문의를 많이 받고 싶어요'], expect: ASK_COND },
  { id: 'z4', turns: ['광고 대행 상담', { choice: '국내' }, '우선 브랜드를 알리고 싶어요'], expect: ASK_COND },
  { id: 'z2', turns: ['광고 대행 상담', { choice: '해외' }, '앱 깔게 하는 거요'], expect: GOAL_ELSE },
  { id: 'p1', turns: ['광고 대행 상담', { choice: '국내' }, { choice: '인지도' }, '이대로 신청해 주세요'], expect: CONTACT },
  { id: 'p2', turns: ['광고 대행 상담', { choice: '국내' }, { choice: '인지도' }, '목표를 바꿔서 다시 보고 싶어요'], expect: ASK_FIELD },
  { id: 'p3', turns: ['광고 대행 상담', { choice: '국내' }, { choice: '인지도' }, '다음에 할게요'], expect: NOT_NOW },
  // 부정만 남는 대답은 「아니요」(시연 요청 22) — 문서로 빠지지 않는다
  { id: 'p4', turns: ['광고 대행 상담', { choice: '국내' }, { choice: '인지도' }, '그거 말고요'], expect: NOT_NOW },
];

for (const c of CASES) {
  test(`시연 봇 회귀 ${c.id} — ${c.turns.map((t) => (typeof t === 'string' ? t : `[${t.choice}]`)).join(' → ')}`, async () => {
    const { app } = await serve(demoBot());
    const t = await talk(app);
    for (const turn of c.turns) await (typeof turn === 'string' ? t.say(turn) : t.choose(turn.choice));
    const texts = t.botTexts();
    assert.ok(texts.slice(-3).includes(c.expect), `${c.id}: 「${c.expect}」 기대 · 마지막 답 ${JSON.stringify(texts.slice(-3))}`);
  });
}

/**
 * 흐름 안 구조(시연 봇 A+) — 분야 · 목표 질문이 상담 시나리오 안에 있고, 보기에는 엔터티를 잇지 않았다.
 * 인텐트 「광고 대행 상담」의 슬롯 이름이 버튼의 저장 이름(ad_field · ad_goal)과 같다 — 같은 시나리오 인텐트로 나뉜 말을 슬롯 값으로 답한다(명세 9-3)
 */
function insideBot(): Snapshot {
  const base = demoBot();
  const welcome = base.flows.find((f) => f.id === 'f_welcome')!;
  const plain = (n: { id: string; type: string; cfg: Record<string, unknown> }) => (n.type === 'choice' ? { ...n, cfg: { ...n.cfg, elseFirst: false, options: (n.cfg.options as { label: string }[]).map(({ label }) => ({ label })) } } : n);
  const nodes = welcome.graph.nodes.filter((n) => n.id !== 'w0').map((n) => plain(n as never));
  const consult = {
    id: 'f_consult', name: '광고 대행 상담', kind: '일반', active: true, ver: 1,
    graph: { nodes: [{ id: 'c0', type: 'start', title: '시작', cfg: { intent: '광고 대행 상담' } }, msg('c1', '광고 대행 상담을 시작할게요.'), ...nodes], edges: [e('c01', 'c0', '다음', 'c1'), e('c1f', 'c1', '다음', 'wf'), ...welcome.graph.edges.filter((x) => x.from !== 'w0')] },
  };
  const menu = { id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1, graph: { nodes: [{ id: 'w0', type: 'start', title: '대화 시작', cfg: {} }, msg('w1', '무엇을 도와드릴까요?'), { id: 'w9', type: 'end', title: '끝', cfg: { text: '' } }], edges: [e('a0', 'w0', '다음', 'w1'), e('a1', 'w1', '다음', 'w9')] } };
  const intents = [{ name: '광고 대행 상담', examples: ['광고 대행 상담', '광고 대행 맡기고 싶어요', '해외 광고 맡기고 싶어요', '매출 올리는 광고 대행', '국내 광고 대행 문의'], slots: [{ name: 'ad_field', entity: 'ad_field_e' }, { name: 'ad_goal', entity: 'ad_goal_e' }], answer: '' }];
  return { ...base, flows: [menu, consult, ...base.flows.filter((f) => f.kind === '폴백' || f.kind === '상담사')], intents } as unknown as Snapshot;
}

const INSIDE: { id: string; turns: Turn[]; expect: string }[] = [
  { id: 'A+ 분야', turns: ['광고 대행 상담', '글로벌이요'], expect: ASK_GOAL },
  { id: 'A+ 목표', turns: ['광고 대행 상담', { choice: '국내' }, '매출이요'], expect: ASK_COND },
  { id: 'A+ 둘 다', turns: ['광고 대행 상담', '해외고 매출 올리는 광고요'], expect: ASK_GOAL },
];
for (const c of INSIDE) {
  test(`흐름 안 구조 ${c.id} — ${c.turns.map((t) => (typeof t === 'string' ? t : `[${t.choice}]`)).join(' → ')}`, async () => {
    const { app } = await serve(insideBot());
    const t = await talk(app);
    for (const turn of c.turns) await (typeof turn === 'string' ? t.say(turn) : t.choose(turn.choice));
    const texts = t.botTexts();
    assert.ok(texts.slice(-3).includes(c.expect), `${c.id}: 「${c.expect}」 기대 · 마지막 답 ${JSON.stringify(texts.slice(-3))}`);
    assert.ok(!texts.some((x) => x.startsWith('지금 「')), t.raw());
  });
}

// 9-5 — 입력 폼을 기다리는 중 같은 시나리오의 인텐트로 나뉜 말로 빈 칸을 채운다(제출은 고객이)
function formBot(hide: string[] = []): Snapshot {
  const base = insideBot();
  const consult = base.flows.find((f) => f.id === 'f_consult')!;
  const field = (f: Record<string, unknown>) => ({ required: true, visible: null, ...f, ...(hide.includes(String(f.key)) ? { echoHide: true } : {}) });
  const form = { id: 'mc', type: 'form', title: '조건', cfg: { fields: [
    field({ key: 'industry', label: '업종', type: 'radio', choices: [['beauty', '뷰티'], ['food', '식품'], ['fashion', '패션']].map(([value, label]) => ({ value, label })) }),
    field({ key: 'budget', label: '월 예산', type: 'text' }),
    field({ key: 'phone', label: '휴대폰', type: 'phone_verify' }),
  ] } };
  const graph = consult.graph as { nodes: { id: string }[]; edges: { id: string; from: string; port: string; to: string }[] };
  graph.nodes = graph.nodes.map((n) => (n.id === 'mc' ? form : n));
  graph.edges = graph.edges.map((x) => (x.from === 'mc' ? { ...x, port: '완료' } : x));
  const entities = [...(base.entities as unknown[]), ent('industry_e', '업종', { beauty: ['뷰티', '화장품'], food: ['식품', '먹거리'], fashion: ['패션', '의류'] }), ent('budget_e', '월 예산', { '월 1,000만 원': ['월 천만 원', '천만 원'] })];
  const intents = (base.intents as { name: string; examples: string[]; slots: { name: string; entity: string }[] }[]).map((it) => ({
    ...it,
    examples: [...it.examples, '뷰티 광고 대행 맡기고 싶어요', '월 천만 원 광고 대행', '식품 광고 대행이요'],
    slots: [...it.slots, { name: 'industry', entity: 'industry_e' }, { name: 'budget', entity: 'budget_e' }, { name: 'phone', entity: 'sys.phone' }],
  }));
  return { ...base, entities, intents } as unknown as Snapshot;
}

async function atForm(hide: string[] = []) {
  const { app, store } = await serve(formBot(hide));
  const t = await talk(app);
  await t.say('광고 대행 상담');
  await t.choose('국내');
  await t.choose('매출(구매)');
  assert.equal(t.last().type, 'form', t.raw());
  return { t, store };
}

test('폼 칸 채우기 — 기다리는 중 「뷰티고 월 천만 원이요」 → 업종 · 예산이 채워진 폼이 다시 나오고 제출은 고객이 한다', async () => {
  const { t, store } = await atForm();
  await t.say('뷰티 광고 대행이고 월 천만 원이요');
  const form = t.last();
  assert.ok(form.type === 'form' && !form.done, t.raw());
  assert.deepEqual(form.type === 'form' && form.values, { industry: 'beauty', budget: '월 1,000만 원' });
  assert.ok(t.botTexts().includes('말씀하신 「뷰티」 · 「월 1,000만 원」을 채웠어요. 확인하고 보내 주세요.'), t.raw());
  const trace = (await store.session(t.id))!.state.trace;
  assert.ok(trace.some((x) => x.kind === '나누기' && x.text.includes('폼 칸 industry=beauty, budget=월 1,000만 원')));
});

test('폼 칸 채우기 — 말풍선에서 가림 칸은 안내에 값 대신 칸 이름만, 실행 기록에도 값을 남기지 않는다(시연 요청 26)', async () => {
  const mixed = await atForm(['budget']);
  await mixed.t.say('뷰티 광고 대행이고 월 천만 원이요');
  assert.ok(mixed.t.botTexts().includes('말씀하신 「뷰티」 · 월 예산을 채웠어요. 확인하고 보내 주세요.'), mixed.t.raw());
  const all = await atForm(['industry', 'budget']);
  await all.t.say('뷰티 광고 대행이고 월 천만 원이요');
  const form = all.t.last();
  assert.deepEqual(form.type === 'form' && form.values, { industry: 'beauty', budget: '월 1,000만 원' }, '값은 그대로 채운다');
  assert.ok(all.t.botTexts().includes('업종 · 월 예산을 채웠어요. 확인하고 보내 주세요.'), all.t.raw());
  assert.ok(!all.t.botTexts().some((x) => x.includes('뷰티') || x.includes('1,000만')), all.t.raw());
  const trace = (await all.store.session(all.t.id))!.state.trace;
  assert.ok(trace.some((x) => x.kind === '나누기' && x.text.includes('폼 칸 industry=●●●●, budget=●●●●')), JSON.stringify(trace.slice(-3)));
});

test('엔터티의 말풍선에서 가림 — 고객이 친 말풍선에서 그 값만 가리고, 슬롯 · 폼 칸에는 원래 값을 쓴다(시연 요청 25)', async () => {
  const snap = formBot() as unknown as { entities: { id: string; echoHide?: boolean }[] };
  snap.entities.find((e) => e.id === 'budget_e')!.echoHide = true;
  const { app, store } = await serve(snap as unknown as Snapshot);
  const t = await talk(app);
  await t.say('광고 대행 상담');
  await t.choose('국내');
  await t.choose('매출(구매)');
  await t.say('뷰티 광고 대행이고 월 천만 원이요');
  const mine = t.view().messages.filter((m) => m.type === 'user').map((m) => (m as { text: string }).text);
  assert.equal(mine.at(-1), '뷰티 광고 대행이고 ●●●●이요', t.raw());
  const form = t.last();
  assert.deepEqual(form.type === 'form' && form.values, { industry: 'beauty', budget: '월 1,000만 원' }, t.raw());
  // 저장된 대화(관리자 대화 기록)에도 가린 말풍선만 남는다
  const saved = JSON.stringify((await store.session(t.id))!.state.msgs);
  assert.ok(!saved.includes('천만'), saved.slice(0, 400));
  // 켜지 않은 엔터티는 그대로
  const plain = await atForm();
  await plain.t.say('뷰티 광고 대행이고 월 천만 원이요');
  assert.ok(plain.t.view().messages.some((m) => m.type === 'user' && (m as { text: string }).text.includes('월 천만 원')));
});

test('엔터티의 말풍선에서 가림 — 실행 기록(관리자 디버그 · 미리보기 응답 · 저장된 대화)에도 그 값을 ●●●● 로 남긴다', async () => {
  const snap = formBot() as unknown as { entities: { id: string; echoHide?: boolean }[] };
  snap.entities.find((e) => e.id === 'budget_e')!.echoHide = true;
  const { app, store } = await serve(snap as unknown as Snapshot);
  const t = await talk(app);
  await t.say('광고 대행 상담');
  await t.choose('국내');
  await t.choose('매출(구매)');
  await t.say('뷰티 광고 대행이고 월 천만 원이요');
  const form = t.last();
  assert.deepEqual(form.type === 'form' && form.values, { industry: 'beauty', budget: '월 1,000만 원' }, '폼 칸 값은 그대로');
  const state = (await store.session(t.id))!.state;
  const trace = JSON.stringify(state.trace);
  assert.ok(!trace.includes('천만') && !trace.includes('1,000만'), trace.slice(-600));
  assert.ok(trace.includes('●●●●'), trace.slice(-600));
  assert.ok(trace.includes('beauty'), '가리지 않은 엔터티 값은 그대로');
  // 고객 말 원문(도구에 넘기는 값)은 그대로
  assert.equal(state.vars.sys_utterance, '뷰티 광고 대행이고 월 천만 원이요');
});

test('echoMasked — 가림을 켠 엔터티 자리만 가리고 기본 엔터티(전화 …)는 그대로 둔다', () => {
  const ents = [{ id: 'order', name: '주문번호', desc: '', type: 'regex', pattern: 'AD\\d+', values: [], echoHide: true }] as unknown as Parameters<typeof echoMasked>[1];
  assert.equal(echoMasked('010-1234-5678 AD1001', ents), '010-1234-5678 ●●●●');
  assert.equal(echoMasked('010-1234-5678 AD1001', []), '010-1234-5678 AD1001');
});

test('echoMasked — 숫자 4자리 가림이 기간 · 날짜 말과 연도는 가리지 않는다(고칠목록 E-6)', () => {
  const ents = [{ id: 'phone4_e', name: '휴대폰 뒤 4자리', desc: '', type: 'regex', pattern: '(?<![0-9A-Za-z])\\d{4}(?![0-9])', values: [], echoHide: true }] as unknown as Parameters<typeof echoMasked>[1];
  for (const t of ['우리 매체 이번 달 실적 합계 알려줘', '이번 달은?', '지난주 · 올해 · 최근 7일', '2026년 12월 실적', '2026-12-01 주문', '2026.12.1 이후', '2026/12 정산']) assert.equal(echoMasked(t, ents), t, t);
  assert.equal(echoMasked('뒤 4자리는 1234 예요', ents), '뒤 4자리는 ●●●● 예요');
  assert.equal(echoMasked('2026', ents), '●●●●', '연도 꼴이어도 홀로 쓴 숫자는 가린다');
  assert.equal(echoMasked('2012-3456', ents), '●●●●-●●●●', '월로 읽히지 않으면 연도로 보지 않는다');
});

test('폼 칸 채우기 — 이미 든 칸은 덮어쓰지 않고, 휴대폰 인증 칸은 채우지 않는다', async () => {
  const { t } = await atForm();
  await t.say('뷰티 광고 대행 맡기고 싶어요');
  await t.say('식품 광고 대행이요 010-1234-5678');
  const form = t.last();
  assert.ok(form.type === 'form' && !form.done, t.raw());
  assert.deepEqual(form.type === 'form' && form.values, { industry: 'beauty' }, '업종은 그대로 · 휴대폰은 비어 있음');
  assert.ok(!t.botTexts().at(-1)?.startsWith('말씀하신 「식품」'), t.raw());
});

test('폼 칸 채우기 — 대화로 미리 채운 칸은 말로 다시 바꿀 수 있다', async () => {
  const { app } = await serve(formBot());
  const t = await talk(app);
  await t.say('뷰티 광고 대행 맡기고 싶어요');
  await t.choose('국내');
  await t.choose('매출(구매)');
  const before = t.last();
  assert.deepEqual(before.type === 'form' && before.values, { industry: 'beauty' }, t.raw());
  await t.say('식품 광고 대행이요');
  const form = t.last();
  assert.deepEqual(form.type === 'form' && form.values, { industry: 'food' }, t.raw());
  assert.ok(t.botTexts().includes('말씀하신 「식품」을 채웠어요. 확인하고 보내 주세요.'), t.raw());
});

test('말로 보내기 — 켜 두면 칸이 다 찼을 때 「네 보내 주세요」로 내고, 빈 칸이 있으면 폼을 다시 붙인다. 꺼져 있으면 지금처럼', async () => {
  const on = (): Snapshot => {
    const snap = formBot() as unknown as { flows: { id: string; graph: { nodes: { id: string; cfg: Record<string, unknown> }[] } }[] };
    const form = snap.flows.find((f) => f.id === 'f_consult')!.graph.nodes.find((n) => n.id === 'mc')!;
    form.cfg.fields = (form.cfg.fields as { key: string }[]).filter((f) => f.key !== 'phone');
    form.cfg.sayToSubmit = true;
    return snap as unknown as Snapshot;
  };
  const go = async (snap: Snapshot) => {
    const { app } = await serve(snap);
    const t = await talk(app);
    await t.say('광고 대행 상담'); await t.choose('국내'); await t.choose('매출(구매)');
    return t;
  };
  const sent = await go(on());
  await sent.say('뷰티 광고 대행이고 월 천만 원이요');
  await sent.say('네 보내 주세요');
  assert.ok(sent.view().messages.some((m) => m.type === 'form' && m.done), sent.raw());
  const half = await go(on());
  await half.say('뷰티 광고 대행 맡기고 싶어요');
  await half.say('네 보내 주세요');
  const form = half.last();
  assert.ok(form.type === 'form' && !form.done, half.raw());
  assert.ok(half.botTexts().includes('아직 채우지 않았거나 확인이 필요한 칸이 있어요. 확인하고 보내 주세요.'));
  const off = await go(formBot());
  await off.say('뷰티 광고 대행이고 월 천만 원이요');
  await off.say('네 보내 주세요');
  assert.ok(!off.view().messages.some((m) => m.type === 'form' && m.done), '꺼져 있으면 보내지 않는다');
});

test('말로 보내기 — 말과 함께 온 화면 칸의 지금 값으로 검사 · 제출하고, 값이 없거나 꺼져 있으면 지금처럼(E-4b)', async () => {
  const on = (sayToSubmit: boolean): Snapshot => {
    const snap = formBot() as unknown as { flows: { id: string; graph: { nodes: { id: string; cfg: Record<string, unknown> }[] } }[] };
    const form = snap.flows.find((f) => f.id === 'f_consult')!.graph.nodes.find((n) => n.id === 'mc')!;
    form.cfg.fields = (form.cfg.fields as { key: string }[]).filter((f) => f.key !== 'phone');
    form.cfg.sayToSubmit = sayToSubmit;
    return snap as unknown as Snapshot;
  };
  const go = async (snap: Snapshot) => {
    const { app, store } = await serve(snap);
    const t = await talk(app);
    await t.say('광고 대행 상담'); await t.choose('국내'); await t.choose('매출(구매)');
    return Object.assign(t, { vars: async () => (await store.session(t.id))!.state.vars });
  };
  // 화면에서 월 예산 칸에 친 값(아직 [확인] 전)을 말과 함께 보낸다
  const typed = await go(on(true));
  await typed.send({ type: 'text', text: '네 보내 주세요', values: { industry: 'beauty', budget: '월 500만 원', nope: 'x' } });
  const done = typed.view().messages.find((m) => m.type === 'form');
  assert.ok(done?.type === 'form' && done.done, typed.raw());
  const vars = await typed.vars();
  assert.deepEqual([vars.industry, vars.budget, vars.nope], ['beauty', '월 500만 원', undefined], '화면 값으로 저장하고, 폼에 없는 칸은 버린다');
  // 화면 값으로도 빈 칸이 있으면 지금처럼 다시 붙인다
  const half = await go(on(true));
  await half.send({ type: 'text', text: '네 보내 주세요', values: { industry: 'beauty', budget: '' } });
  assert.ok(half.last().type === 'form' && !(half.last() as { done: boolean }).done, half.raw());
  assert.ok(half.botTexts().includes('아직 채우지 않았거나 확인이 필요한 칸이 있어요. 확인하고 보내 주세요.'));
  // 말로 보내기가 꺼져 있으면 값을 버리고 내지 않는다
  const off = await go(on(false));
  await off.send({ type: 'text', text: '네 보내 주세요', values: { industry: 'beauty', budget: '월 500만 원' } });
  const kept = off.view().messages.find((m) => m.type === 'form');
  assert.ok(kept?.type === 'form' && !kept.done, off.raw());
  assert.deepEqual(kept.type === 'form' && kept.values, {}, '꺼져 있으면 화면 값을 저장하지 않는다');
  // 보내기 말이 아니면 값을 버린다
  const other = await go(on(true));
  await other.send({ type: 'text', text: '뷰티 광고 대행 맡기고 싶어요', values: { industry: 'food', budget: '월 500만 원' } });
  const f2 = other.view().messages.find((m) => m.type === 'form');
  assert.deepEqual(f2?.type === 'form' && f2.values, { industry: 'beauty' }, other.raw());
});

test('말 입력의 values — 글자 값 묶음이 아니면 422', async () => {
  const { app } = await serve(formBot());
  const t = await talk(app);
  const bad = await app.inject({ method: 'POST', url: `/v1/sessions/${t.id}/input`, payload: { type: 'text', text: '네', values: { a: 1 } } });
  assert.equal(bad.statusCode, 422, bad.body);
});
