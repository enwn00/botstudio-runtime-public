// 봇 낱말의 자모 단위 오타 맞추기(engine/typo.ts) — 오타를 동의어로 하나하나 넣지 않아도 엔터티 · 인텐트 · 버튼 보기를 알아듣는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, serve, talk } from './helpers.ts';
import { DEFAULT_TYPO, fixTypos, setTypoLimits, typoClose, typoDistance } from '../src/engine/typo.ts';
import { classify } from '../src/engine/rules.ts';
import { withBot } from '../src/engine/context.ts';
import { toBot, type Snapshot } from '../src/snapshot.ts';
import type { Bot } from '../src/engine/types.ts';

/** 음식 배달 봇 — 메뉴 엔터티와 배달 문의 예문만 */
const food = (more: string[] = []): Bot => ({
  id: 'food', name: '배달', desc: '', channels: [], created: null, contexts: [], flows: [], history: [], evals: [], nlu: { ok: 0.6, ask: 0.4 },
  entities: [
    { id: 'menu', name: '메뉴', desc: '', type: 'list', pattern: '', values: ['치킨', '떡볶이', '피자', '국밥', '냉장고', '안경', ...more].map((value) => ({ value, synonyms: [] })) },
    { id: 'order_no', name: '주문번호', desc: '', type: 'regex', pattern: 'A\\d{4}', values: [] },
  ],
  intents: [{ name: '배달 문의', desc: '', slots: [{ name: 'menu', entity: 'menu' }], answer: '', examples: [{ text: '치킨을 시켰는데 안 와요', trained: true }, { text: '주문한 음식이 아직 안 왔어요', trained: true }] }],
} as unknown as Bot);

test('자모 거리 — 헷갈리는 자모 · 받침 빠짐 · 이웃 글자 맞바꿈은 1, 그 밖의 자모 바뀜은 2', () => {
  for (const [a, b] of [['킨치', '치킨'], ['치낀', '치킨'], ['떡복이', '떡볶이'], ['냉고장', '냉장고'], ['핏자', '피자'], ['국빱', '국밥']]) assert.equal(typoDistance(a, b), 1, `${a} ↔ ${b}`);
  assert.equal(typoDistance('안녕', '안경'), 2, 'ㄴ ↔ ㄱ 은 헷갈리는 짝이 아니다');
  assert.equal(typoDistance('배송지', '배송비'), 2);
  assert.equal(typoDistance('비빌번호', '비밀번호'), 2);
  assert.equal(typoDistance('소회의실', '대회의실'), 4);
  assert.equal(typoDistance('치킨', '치킨집'), Infinity, '글자 수가 다르면 견주지 않는다');
  assert.ok(typoClose('비빌번호', '비밀번호'), '네 글자 이상은 거리 2까지');
  assert.ok(!typoClose('배송지', '배송비'), '세 글자는 거리 1까지');
});

test('봇 낱말의 오타를 고친다 — 킨치 · 치낀 · 떡복이 · 냉고장, 조사는 받침에 맞춘다', () => {
  const bot = food();
  assert.deepEqual(fixTypos('킨치를 시켰는데 안와요', bot), { text: '치킨을 시켰는데 안와요', fixes: [{ from: '킨치', to: '치킨' }] });
  assert.equal(fixTypos('치낀이 안 와요', bot).text, '치킨이 안 와요');
  assert.equal(fixTypos('떡복이 주문했어요', bot).text, '떡볶이 주문했어요');
  assert.equal(fixTypos('냉고장 문의', bot).text, '냉장고 문의');
  assert.equal(fixTypos('핏자가 안 와요', bot).text, '피자가 안 와요');
});

test('건드리지 않는 것 — 뜻이 다른 짧은 낱말 · 봇 낱말 그대로 · 숫자 · 가린 표시 · 엔터티 자리', () => {
  const bot = food();
  for (const t of ['안녕하세요', '안녕', '치킨 시켰어요', '3명이 먹을 거예요 2시간 전에', '010-1234-5678 로 연락 주세요', '[휴대폰 번호] 로 연락', '주문번호 A1234 확인', '자기 전에 시켰어요']) {
    assert.deepEqual(fixTypos(t, bot).fixes, [], t);
  }
});

test('같은 거리 후보가 둘 이상이면 고치지 않는다', () => {
  // 「삐자」는 피자(ㅃ↔ㅍ) · 비자(ㅃ↔ㅂ) 둘 다 거리 1
  const bot = food(['비자']);
  assert.deepEqual(fixTypos('삐자 주문', bot).fixes, []);
  assert.equal(fixTypos('삐자 주문', food()).text, '피자 주문', '후보가 하나면 고친다');
});

test('기준값은 설정으로 바꾼다 — 끄면 고치지 않고, 짧은 낱말 거리를 0 으로 하면 두 · 세 글자는 보지 않는다', () => {
  try {
    setTypoLimits({ on: false });
    assert.deepEqual(fixTypos('킨치 안 와요', food()).fixes, []);
    setTypoLimits({ maxShort: 0 });
    assert.deepEqual(fixTypos('킨치 안 와요', food()).fixes, []);
  } finally { setTypoLimits(DEFAULT_TYPO); }
});

test('발화 나누기 — 고친 말로 엔터티 · 인텐트를 고르고 판단 메모에 남긴다(엔터티 text 는 고객이 한 말)', async () => {
  const bot = toBot(fixture());
  const c = await withBot(bot, () => classify('판쿄점 회의실 예약 변경하고 싶어요', bot));
  assert.equal(c.kind, 'intent');
  const g = c.ents.find((x) => x.entity === 'branch');
  assert.equal(g?.value, '판교점');
  assert.equal(g?.text, '판쿄점');
  assert.ok(c.notes?.includes('오타 맞춤: 판쿄점 → 판교점'), JSON.stringify(c.notes));
  // 고칠 것이 없으면 메모도 없다
  const plain = await withBot(bot, () => classify('판교점 회의실 예약 변경하고 싶어요', bot));
  assert.ok(!plain.notes?.some((x) => x.startsWith('오타 맞춤')));
});

/** 시작 인사에서 메뉴 버튼(치킨 · 떡볶이 · 피자)을 기다리는 봇 */
function menuBot(): Snapshot {
  const snap = fixture();
  const menus = ['치킨', '떡볶이', '피자'];
  const welcome = {
    id: 'f_menu', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'm0', type: 'start', title: '대화 시작', cfg: {} },
        { id: 'mc', type: 'choice', title: '메뉴', cfg: { text: '어떤 메뉴가 안 왔나요?', saveTo: 'menu_pick', options: menus.map((label) => ({ label })) } },
        ...menus.map((m, i) => ({ id: `r${i}`, type: 'message', title: m, cfg: { text: `${m} 배달을 확인할게요.` } })),
        { id: 'm9', type: 'end', title: '끝', cfg: { text: '' } },
      ],
      edges: [{ id: 'a0', from: 'm0', port: '다음', to: 'mc' }, ...menus.flatMap((m, i) => [{ id: `a${i}`, from: 'mc', port: m, to: `r${i}` }, { id: `b${i}`, from: `r${i}`, port: '다음', to: 'm9' }])],
    },
  };
  return { ...snap, intro: { ...snap.intro, use: false }, flows: [welcome, ...snap.flows.filter((f) => f.kind === '폴백' || f.kind === '상담사')] } as unknown as Snapshot;
}

test('버튼 대기 중의 말 — 오타를 고쳐 보기를 고른다(실행 기록 「오타 맞춤」)', async () => {
  const { app, store } = await serve(menuBot());
  const t = await talk(app);
  await t.say('킨치요');
  const trace = (await store.session(t.id))!.state.trace.map((x) => `${x.kind} ${x.text}`);
  assert.ok(trace.includes('보기 오타 맞춤: 킨치 → 치킨'), trace.join('\n'));
  assert.equal(t.botTexts().at(-1), '치킨 배달을 확인할게요.', trace.join('\n'));
});
