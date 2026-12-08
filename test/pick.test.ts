// 자유 발화로 분기 고르기(4-8-a) — 규칙(다듬기 · 정확 일치 · 동의어 · 엔터티 · 부정 · 순서 말 · 짧은 대답 · 물음꼴)과,
// 버튼을 기다리는 중의 말이 그 규칙으로 보기를 고르는지 · 「그 외 먼저」 · 인사 메뉴로 넘어온 시나리오(y3 · y4)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, serve, talk } from './helpers.ts';
import { isQuestion, matchOption, ordinal, ordinalIndex, shortAnswer, exitAnswer, submitAnswer, tidy, type ChoiceOption } from '../src/engine/pick.ts';
import type { Snapshot } from '../src/snapshot.ts';

const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });

test('다듬기 — 문장부호 · 말끝을 떼고, 「A 말고 B」는 A 를 지운다', () => {
  assert.equal(tidy('카드로 할게요!').text, '카드');
  assert.equal(tidy('  계좌이체요. ').text, '계좌이체');
  assert.equal(tidy('판매량이요').text, '판매량');
  assert.equal(tidy('요').text, '요', '말끝만 남으면 떼지 않는다');
  assert.deepEqual(tidy('카드 말고 계좌이체요'), { text: '계좌이체', dropped: '카드' });
  assert.deepEqual(tidy('카드 아니고 이체로 해 주세요'), { text: '이체', dropped: '카드' });
});

const PAY: ChoiceOption[] = [
  { label: '신용카드', syn: ['카드', '신카'] },
  { label: '체크카드' },
  { label: '계좌이체', syn: ['이체'] },
];

test('정확 일치 · 동의어 · 품기 — 긴 이름이 이기고, 맞는 보기가 둘이면 고르지 않는다', () => {
  assert.deepEqual(matchOption(PAY, '계좌 이체'), { how: 'exact', index: 2, by: '계좌이체' });
  assert.deepEqual(matchOption(PAY, '신카'), { how: 'syn', index: 0, by: '신카' });
  assert.deepEqual(matchOption(PAY, '체크카드로 결제'), { how: 'syn', index: 1, by: '체크카드' }, '「카드」는 「체크카드」에 품기므로 체크카드');
  assert.deepEqual(matchOption(PAY, '카드랑 계좌이체 중에 뭐가 빨라'), { how: 'many', indexes: [0, 2] });
  assert.equal(matchOption(PAY, '현금'), null);
  const ents = [{ s: 0, e: 3, entity: 'branch', value: '강남점', text: '강남역' }];
  assert.deepEqual(matchOption([{ label: '서울 남쪽', entity: { id: 'branch', value: '강남점' } }, { label: '경기' }], '강남역이요', ents), { how: 'entity', index: 0, by: '@branch=강남점' });
});

test('순서 말 — 말 전체가 그 꼴일 때만, 숫자만 친 말은 숫자 이름 보기가 없을 때만', () => {
  for (const [said, n] of [['두 번째', 2], ['2번째', 2], ['3번', 3], ['1번 거', 1], ['첫째', 1], ['셋째 거', 3], ['열 번째', 10], ['맨 위에 거', 1], ['처음 거', 1], ['2', 2]] as const) assert.equal(ordinal(tidy(said).text), n, said);
  assert.equal(ordinal(tidy('마지막 거요').text), 'last');
  assert.equal(ordinal('2', true), null, '보기 이름에 숫자뿐인 것이 있으면 순서가 아니다');
  assert.equal(ordinal(tidy('두 번째 상품 환불돼요?').text), null);
});

test('짧은 대답 · 물음꼴', () => {
  for (const t of ['네', '넵', '네 진행해 주세요', '이대로 신청해 주세요', '좋아요']) assert.equal(shortAnswer(t), 'yes', t);
  for (const t of ['아니요', '다음에 할게요', '나중에요', '괜찮아요', '됐어요']) assert.equal(shortAnswer(t), 'no', t);
  for (const t of ['판매량이요', '네 그런데 수수료는 얼마나 드나요 알려 주세요']) assert.equal(shortAnswer(t), null, t);
  // 폼을 그만두는 말(시연 요청 21)
  for (const t of ['그냥 안 할래요', '그만할게요', '안 할게요', '취소해 주세요', '나갈게요', '그만']) assert.ok(exitAnswer(t), t);
  for (const t of ['그만두면 어떻게 돼요', '취소 수수료 있어요?', '안 해 본 건데요', '아니요']) assert.ok(!exitAnswer(t), t);
  // 임자말이 붙은 그만두는 말(x04) — 분명한 그만두는 말만, 「안 해요」 · 물음꼴은 아니다
  for (const t of ['본인인증은 안 할게요', '인증은 그만할게요', '저는 안 할래요', '아니요 이건 취소할게요']) assert.ok(exitAnswer(t), t);
  for (const t of ['결제는 안 해요', '본인인증은 안 할게요?', '배달은 안 와요', '포인트는 그만 쓸게요']) assert.ok(!exitAnswer(t), t);
  // 부정만 남는 대답(시연 요청 22)
  for (const t of ['그거 말고요', '그건 아니고요', '이거 말고', '그거 빼고요']) assert.equal(shortAnswer(t), 'no', t);
  for (const t of ['카드 말고 계좌이체요', '그거 말고 다른 거요']) assert.equal(shortAnswer(t), null, t);
  for (const t of ['수수료는 얼마예요?', '주차 되나요', '어떻게 하나요', '얼마']) assert.ok(isQuestion(t), t);
  for (const t of ['판매량이요', '우선 브랜드를 알리고 싶어요', '이대로 신청해 주세요']) assert.ok(!isQuestion(t), t);
});

/**
 * 시작 인사 = 버튼 하나(cfg) → 보기마다 「→ 보기」 안내 → 끝. withElse 면 「그 외」 출구도 잇는다.
 * 「회의실 예약」 시나리오는 시작하자마자 인사 메뉴로 넘어간다(y3 · y4 — 다른 시나리오에서 이동해 온 시작 흐름)
 */
function snapWith(cfg: { options: ChoiceOption[]; elseFirst?: boolean }, withElse = false): Snapshot {
  const snap = fixture();
  const nodes: Record<string, unknown>[] = [{ id: 'w1', type: 'start', title: '대화 시작', cfg: {} }, { id: 'w2', type: 'choice', title: '고르기', cfg: { text: '무엇으로 하실까요?', saveTo: 'picked', ...cfg } }, { id: 'w9', type: 'end', title: '끝', cfg: { text: '' } }];
  const edges = [e('we1', 'w1', '다음', 'w2')];
  cfg.options.forEach((o, i) => { nodes.push({ id: `m${i}`, type: 'message', title: o.label, cfg: { text: `→ ${o.label}` } }); edges.push(e(`eo${i}`, 'w2', o.label, `m${i}`), e(`ee${i}`, `m${i}`, '다음', 'w9')); });
  if (withElse) { nodes.push({ id: 'mx', type: 'message', title: '그 외', cfg: { text: '그 외로 왔어요' } }); edges.push(e('eox', 'w2', '그 외', 'mx'), e('eex', 'mx', '다음', 'w9')); }
  const welcome = { id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1, graph: { nodes, edges } };
  const booking = {
    id: 'f_booking', name: '회의실 예약', kind: '일반', active: true, ver: 1,
    graph: { nodes: [{ id: 'b1', type: 'start', title: '시작', cfg: { intent: '회의실 예약' } }, { id: 'b2', type: 'jump', title: '메뉴로', cfg: { flow: 'f_welcome' } }], edges: [e('be1', 'b1', '다음', 'b2')] },
  };
  const flows = snap.flows.filter((f) => f.id !== 'f_welcome' && f.id !== 'f_booking');
  return { ...snap, intro: { ...snap.intro, use: false }, flows: [welcome, booking, ...flows] } as unknown as Snapshot;
}

const OPTS: ChoiceOption[] = [
  { label: '신용카드', syn: ['카드'] },
  { label: '계좌이체' },
  { label: '서울 남쪽', entity: { id: 'branch', value: '강남점' } },
  { label: '경기' },
];

async function asked(cfg: Parameters<typeof snapWith>[0], said: string, withElse = false) {
  const { app } = await serve(snapWith(cfg, withElse));
  const t = await talk(app);
  assert.equal(t.view().wait?.type, 'choice', t.raw());
  const v = await t.say(said);
  return { t, v, last: t.botTexts().at(-1) };
}

test('버튼 대기 — 정확 일치 · 동의어 · 부정 · 엔터티로 고른다', async () => {
  assert.equal((await asked({ options: OPTS }, '계좌 이체요')).last, '→ 계좌이체');
  assert.equal((await asked({ options: OPTS }, '카드로 할게요')).last, '→ 신용카드');
  assert.equal((await asked({ options: OPTS }, '카드 말고 계좌이체요')).last, '→ 계좌이체', '지금까지는 먼저 든 「카드」를 골랐다');
  const { t, last } = await asked({ options: OPTS }, '테헤란로점이요');
  assert.equal(last, '→ 서울 남쪽', '엔터티 동의어(테헤란로점 → 강남점)로 고른다');
  assert.ok(t.view().messages.filter((m) => m.type === 'user').length === 1, '고객 말풍선은 친 말 하나뿐이다(보기 이름을 다시 남기지 않음)');
});

test('버튼 대기 — 맞는 보기가 둘이면 그 둘만 되묻는다', async () => {
  const { v, last } = await asked({ options: OPTS }, '카드랑 계좌이체 중에 뭐가 빨라요?');
  assert.equal(last, '「신용카드」와 「계좌이체」 중 어느 것을 말씀하신 걸까요?');
  assert.equal(v.wait?.type, 'confirm');
  const m = v.messages.at(-1);
  assert.ok(m?.type === 'bot' && JSON.stringify(m).includes('"계좌이체"') && JSON.stringify(m).includes('"둘 다 아니에요"') && !JSON.stringify(m).includes('"경기"'), JSON.stringify(m));
});

test('보기 되묻기 — 후보 버튼은 그 보기로, 「둘 다 아니에요」는 보기 전체 다시, 다른 말은 버튼 대기에서 다시 본다', async () => {
  const a = await asked({ options: OPTS }, '카드랑 계좌이체 중에 뭐가 빨라요?');
  await a.t.choose('계좌이체');
  assert.equal(a.t.botTexts().at(-1), '→ 계좌이체');
  const b = await asked({ options: OPTS }, '카드랑 계좌이체 중에 뭐가 빨라요?');
  const back = await b.t.choose('둘 다 아니에요');
  assert.equal(b.t.botTexts().at(-1), '아래에서 골라 주세요.');
  assert.equal(back.wait?.type, 'choice');
  const c = await asked({ options: OPTS }, '카드랑 계좌이체 중에 뭐가 빨라요?');
  await c.t.say('카드 말고 계좌이체요');
  assert.equal(c.t.botTexts().at(-1), '→ 계좌이체');
});

test('버튼 대기 — 순서 말 · 범위 밖 · 숫자 이름', async () => {
  assert.equal((await asked({ options: OPTS }, '두 번째요')).last, '→ 계좌이체');
  assert.equal((await asked({ options: OPTS }, '마지막 거')).last, '→ 경기');
  const out = await asked({ options: OPTS }, '5번');
  assert.equal(out.last, '1번부터 4번까지 있어요. 몇 번째를 고르실까요?');
  assert.equal(out.v.wait?.type, 'choice', '새 문의로 보내지 않고 그대로 기다린다');
  assert.equal((await asked({ options: [{ label: '1' }, { label: '2' }, { label: '3' }] }, '2')).last, '→ 2');
  assert.equal((await asked({ options: [{ label: '10' }, { label: '20' }, { label: '30' }] }, '2')).v.wait?.type, 'choice', '숫자 이름 보기가 있으면 「2」는 두 번째가 아니다');
  assert.notEqual((await asked({ options: OPTS }, '두 번째 상품 환불돼요?')).last, '→ 계좌이체', '뒤에 다른 말이 붙으면 순서 말이 아니다');
});

test('버튼 대기 — 짧은 대답은 대답 표시 보기로, 없으면 문서 대신 보기를 다시', async () => {
  const yn: ChoiceOption[] = [{ label: '신청하기', answer: 'yes' }, { label: '조건 바꾸기' }, { label: '다음에 할게요', answer: 'no' }];
  assert.equal((await asked({ options: yn }, '네 진행해 주세요')).last, '→ 신청하기');
  assert.equal((await asked({ options: yn }, '나중에요')).last, '→ 다음에 할게요');
  const plain = await asked({ options: OPTS }, '네');
  assert.equal(plain.last, '아래에서 골라 주세요.');
  assert.equal(plain.v.wait?.type, 'choice');
  assert.equal((await asked({ options: OPTS }, '네', true)).last, '그 외로 왔어요', '「그 외」가 있으면 그리로');
});

test('그 외 먼저 — 물음꼴이 아닌 못 고른 말은 「그 외」로, 물음꼴 · 상담사는 지금처럼', async () => {
  assert.equal((await asked({ options: OPTS, elseFirst: true }, '판매량이요', true)).last, '그 외로 왔어요');
  assert.notEqual((await asked({ options: OPTS, elseFirst: true }, '주차 되나요?', true)).last, '그 외로 왔어요');
  const h = await asked({ options: OPTS, elseFirst: true }, '상담사 연결해 주세요', true);
  assert.notEqual(h.last, '그 외로 왔어요', h.t.raw());
  assert.equal((await asked({ options: OPTS, elseFirst: true }, '판매량이요')).v.wait?.type, 'choice', '「그 외」 선이 없으면 쓰이지 않는다');
});

test('y3 · y4 — 다른 시나리오에서 넘어온 인사 메뉴는 시나리오 중간이다(되묻지 않고, 같은 시나리오는 채운 값으로 다시 시작)', async () => {
  const { app } = await serve(snapWith({ options: OPTS }));
  const t = await talk(app);
  await t.say('회의실 예약하고 싶어요');
  assert.equal(t.view().wait?.type, 'choice', t.raw());
  // 확신 구간의 같은 시나리오 — 지금까지처럼 그 시나리오를 다시 시작한다(값을 채운 질문은 건너뛰는 봇이 이 길로 다음 질문에 간다)
  await t.say('회의실 예약하고 싶어요');
  assert.equal(t.view().wait?.type, 'choice');
  assert.ok(!t.botTexts().some((x) => x.startsWith('혹시 「')), t.raw());
  // 되묻기 구간의 말(인사 메뉴에서 바로 하면 「혹시 「예약 변경」을 도와드릴까요?」) — 시나리오 중간이므로 되묻지 않는다
  await t.say('시간 좀 바꿀 수 있을까요');
  assert.ok(!t.botTexts().some((x) => x.startsWith('혹시 「')), t.raw());
  assert.equal(t.view().wait?.type, 'choice');
});

test('인사 메뉴에서 바로 기다리는 것은 지금처럼 새 문의다(되묻기 구간이면 되묻는다)', async () => {
  const { app } = await serve(snapWith({ options: OPTS }));
  const t = await talk(app);
  await t.say('시간 좀 바꿀 수 있을까요');
  assert.equal(t.botTexts().at(-1), '혹시 「예약 변경」을 도와드릴까요?', t.raw());
});

test('되묻기는 관리용 인텐트 이름 대신 시나리오의 고객용 이름을 보여 준다', async () => {
  const snap = snapWith({ options: OPTS });
  const named = { ...snap, flows: snap.flows.map((f: any) => f.graph.nodes.some((n: any) => n.type === 'start' && n.cfg.intent === '예약 변경') ? { ...f, customerName: '예약 바꾸기' } : f) } as unknown as Snapshot;
  const { app } = await serve(named);
  const t = await talk(app);
  await t.say('시간 좀 바꿀 수 있을까요');
  assert.equal(t.botTexts().at(-1), '혹시 「예약 바꾸기」를 도와드릴까요?', t.raw());
});

test('보기 칸 검사 — 동의어 개수 · 글자 수 · 겹침, 없는 엔터티 값 · 같은 값 두 번, 설명 길이, 대답 표시', async () => {
  const { choiceCfgErrors } = await import('../src/engine/rules.ts');
  const ents = fixture().entities;
  const T = '버튼 선택 「결제」';
  assert.deepEqual(choiceCfgErrors({ options: OPTS }, T, ents), []);
  assert.deepEqual(choiceCfgErrors({ options: [{ label: 'a' }] }, T, ents), [], '옛 설정(칸 없음)은 그대로');
  const errs = choiceCfgErrors({
    options: [
      { label: '신용카드', syn: ['카드', ...Array.from({ length: 10 }, (_, i) => `말${i}`)] },
      { label: '체크카드', syn: ['카 드', 'x'.repeat(31)], answer: 'yes' },
      { label: '강남', entity: { id: 'branch', value: '강남점' }, answer: 'yes' },
      { label: '강남2', entity: { id: 'branch', value: '강남점' }, desc: 'ㄱ'.repeat(101) },
      { label: '없는 값', entity: { id: 'branch', value: '부산점' }, answer: 'maybe' },
    ],
  }, T, ents);
  assert.deepEqual(errs, [
    `${T} 보기 「신용카드」의 동의어는 10개까지입니다`,
    `${T} 보기 「체크카드」의 동의어 「${'x'.repeat(31)}」: 1~30자로 적어 주세요`,
    `${T}: 「네」로 받는 보기는 하나만 둘 수 있습니다`,
    `${T}: 두 보기에 같은 엔터티 값(@지점=강남점)을 이었습니다`,
    `${T} 보기 「강남2」의 설명은 100자까지입니다`,
    `${T} 보기 「없는 값」: 봇에 없는 엔터티 값(@지점=부산점)을 이었습니다`,
    `${T} 보기 「없는 값」의 대답 표시는 「네」 · 「아니요」 중 하나만 고를 수 있습니다`,
    `${T}: 「신용카드」 · 「체크카드」 보기에 같은 말(「카드」)이 들어 있습니다`,
  ]);
});

test('그 외 먼저 — 켜졌는데 「그 외」 선이 없으면 경고(공개는 막지 않음)', async () => {
  const { problems } = await import('../src/engine/rules.ts');
  const T = '「고르기」: 「그 외」 출구가 비어 있어 「못 고른 말은 그 외로」 설정이 쓰이지 않습니다';
  const of = (snap: Snapshot) => problems(snap.flows[0] as never, { contexts: [], tools: [], ...snap } as never).filter((p) => p.text === T);
  assert.deepEqual(of(snapWith({ options: OPTS, elseFirst: true })).map((p) => p.level), ['warn']);
  assert.equal(of(snapWith({ options: OPTS, elseFirst: true }, true)).length, 0);
  assert.equal(of(snapWith({ options: OPTS })).length, 0);
});

test('새 버튼 노드는 그 외 먼저를 켠 채 만든다', async () => {
  const { defaultCfg } = await import('../src/engine/catalog.ts');
  assert.equal((defaultCfg('choice') as { elseFirst?: boolean }).elseFirst, true);
});

/* ── 제안만(4-9): 흐름 끝의 버튼이 새 질문을 막지 않는다 ── */
function suggestSnap(suggest: boolean, cfg: Record<string, unknown> = {}): Snapshot {
  const snap = fixture();
  const opts = [{ label: '배송 조회' }, { label: '반품 신청', syn: ['반품'] }];
  const nodes: Record<string, unknown>[] = [
    { id: 'o1', type: 'start', title: '시작', cfg: { intent: '회의실 예약' } },
    { id: 'o2', type: 'message', title: '끝 안내', cfg: { text: '주문 조회를 마쳤어요.' } },
    { id: 'o3', type: 'choice', title: '제안', cfg: { text: '다른 것도 도와드릴까요?', options: opts, saveTo: 'next_pick', ...(suggest ? { suggest: true } : {}), ...cfg } },
    { id: 'o9', type: 'end', title: '끝', cfg: { text: '' } },
  ];
  const edges = [e('oe1', 'o1', '다음', 'o2'), e('oe2', 'o2', '다음', 'o3')];
  opts.forEach((o, i) => { nodes.push({ id: `om${i}`, type: 'message', title: o.label, cfg: { text: `→ ${o.label}` } }); edges.push(e(`oo${i}`, 'o3', o.label, `om${i}`), e(`oz${i}`, `om${i}`, '다음', 'o9')); });
  const order = { id: 'f_booking', name: '주문 조회', kind: '일반', active: true, ver: 1, graph: { nodes, edges } };
  const welcome = { id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1, graph: { nodes: [{ id: 'w1', type: 'start', title: '시작', cfg: {} }, { id: 'w2', type: 'jump', title: '주문 조회로', cfg: { flow: 'f_booking' } }], edges: [e('we1', 'w1', '다음', 'w2')] } };
  const flows = snap.flows.filter((f) => f.id !== 'f_welcome' && f.id !== 'f_booking');
  return { ...snap, intro: { ...snap.intro, use: false }, flows: [welcome, order, ...flows] } as unknown as Snapshot;
}
async function suggested(suggest: boolean, said: string) {
  const { app } = await serve(suggestSnap(suggest));
  const t = await talk(app);
  assert.equal(t.view().wait?.type, 'choice', t.raw());
  const v = await t.say(said);
  return { t, v, texts: t.botTexts(), last: t.botTexts().at(-1) };
}

test('제안만 — 다른 시나리오 확신이면 「넘어갈까요?」 없이 바로 시작, 끈 노드는 지금처럼 묻는다', async () => {
  const on = await suggested(true, '예약 변경할게요');
  assert.ok(!on.texts.some((x) => x.includes('넘어갈까요')), on.texts.join(' / '));
  assert.equal(on.v.wait?.type, 'form', '예약 변경 시나리오의 첫 폼을 기다린다');
  const off = await suggested(false, '예약 변경할게요');
  assert.match(off.last ?? '', /넘어갈까요/);
});

test('제안만 — 동의어로는 그 보기, 짧은 대답은 문서 없이 끝맺음, 다른 물음은 기다림 없이 답한다', async () => {
  assert.equal((await suggested(true, '반품이요')).last, '→ 반품 신청');
  const short = await suggested(true, '괜찮아요');
  assert.equal(short.last, '더 궁금하신 점이 있으면 편하게 물어봐 주세요.');
  assert.equal(short.v.wait, null);
  const doc = await suggested(true, '영업시간이 어떻게 돼요?');
  assert.notEqual(doc.v.wait?.type, 'choice');
  assert.ok(!doc.texts.slice(2).some((x) => x.includes('골라 주세요')), doc.texts.join(' / '));
  // 버린 제안 버튼은 더 이상 눌리지 않는다(화면에 replies 가 오지 않음)
  assert.ok(!JSON.stringify(doc.v.messages.find((m) => m.type === 'bot' && m.text === '다른 것도 도와드릴까요?')).includes('replies'));
});

test('제안만 — 설정 검사: 켜기 · 끄기만, 「그 외 먼저」 · 「그 외」 선과 함께면 경고', async () => {
  const { problems, choiceCfgErrors } = await import('../src/engine/rules.ts');
  assert.deepEqual(choiceCfgErrors({ options: [{ label: 'a' }], suggest: 'yes' }, 'T'), ['T: 「제안만」 설정은 켜기 · 끄기만 됩니다']);
  const W = '「제안」: 제안만인 노드에서는 「그 외 먼저」가 쓰이지 않습니다';
  const of = (snap: Snapshot) => problems(snap.flows[1] as never, { contexts: [], tools: [], ...snap } as never).filter((p) => p.text === W).map((p) => p.level);
  assert.deepEqual(of(suggestSnap(true, { elseFirst: true })), ['warn']);
  assert.deepEqual(of(suggestSnap(true)), []);
  assert.deepEqual(of(suggestSnap(false, { elseFirst: true })), []);
});

test('동의어도 말끝을 떼고, 낱말 사이 조사를 허용해 견준다', () => {
  const opts: ChoiceOption[] = [{ label: '해결됨', syn: ['됐어요'] }, { label: '모름', syn: ['기억 안'] }];
  assert.deepEqual(matchOption(opts, tidy('이제 됐어요').text), { how: 'syn', index: 0, by: '됐어요' });
  assert.deepEqual(matchOption(opts, tidy('됐어요').text), { how: 'syn', index: 0, by: '됐어요' });
  assert.deepEqual(matchOption(opts, tidy('기억이 안 나요').text), { how: 'syn', index: 1, by: '기억 안' });
  assert.equal(matchOption(opts, tidy('기억해요').text), null);
});

test('순서 말 — 「있는 거」 꼬리 · 맨/제일/가장 · 위에서/아래에서 n번째', () => {
  const o = (x: string) => ordinal(tidy(x).text);
  for (const [said, n] of [['맨 위에 있는 거요', 1], ['제일 위에 거', 1], ['가장 앞에 있는 거', 1], ['위에서 두 번째 거', 2], ['앞에서 세 번째요', 3], ['두 번째에 있는 거요', 2], ['3번째 걸로요', 3]] as const) assert.equal(o(said), n, said);
  for (const said of ['제일 아래 거요', '맨 끝에 있는 거', '가장 마지막 거요', '아래에서 첫 번째', '끝에서 1번째 거']) assert.equal(o(said), 'last', said);
  // 꾸밈 없는 위 · 아래 + 「거」(시연 요청 23)
  for (const said of ['위에 거요', '위에 있는 거', '앞에 거']) assert.equal(o(said), 1, said);
  for (const said of ['아래 거요', '밑에 있는 거']) assert.equal(o(said), 'last', said);
  for (const said of ['위로요', '앞으로', '위에요', '아래']) assert.equal(o(said), null, said);
  assert.equal(o('아래에서 두 번째 거요'), -2);
  assert.equal(o('끝에서 세 번째'), -3);
  assert.equal(o('아래에서 2'), null);
  assert.equal(o('위에서 두 번째 상품 환불돼요?'), null);
  assert.deepEqual([ordinalIndex(1, 4), ordinalIndex('last', 4), ordinalIndex(-2, 4), ordinalIndex(5, 4), ordinalIndex(-5, 4)], [0, 3, 2, -1, -1]);
});

test('보내기 말 — 긍정 짧은 대답과 「보내 · 제출해 주세요」', () => {
  for (const x of ['네 보내 주세요', '보내 주세요', '이대로 제출해 주세요', '네', '네 진행해 주세요', '접수해 줘']) assert.equal(submitAnswer(x), true, x);
  for (const x of ['아니요', '보내는 방법 알려 주세요', '문자로 보내 주실 수 있나요']) assert.equal(submitAnswer(x), false, x);
});

test('네 + 가리키는 말은 네(k10)', () => {
  for (const t of ['네 그 주문이요', '네 그거요', '네 이거 맞아요', '예 그걸로요', '네, 그 가게요']) assert.equal(shortAnswer(t), 'yes', t);
  for (const t of ['네 그 주문 취소해 주세요', '그 주문이요', '네 그런데 환불은요?']) assert.notEqual(shortAnswer(t), 'yes', t);
});
