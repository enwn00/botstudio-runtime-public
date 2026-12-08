// 추론(낱말 단위) 테스트 — 관계없는 말을 알아듣지 않는지, 같은 말의 활용은 알아듣는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ENTITY_ONLY_CONF, extractEntities, scoreIntents, tokens, wordSim } from '../src/engine/nlu.ts';
import { toBot } from '../src/snapshot.ts';
import { fixture, serve, talk } from './helpers.ts';

test('첫 글자와 둘째 글자의 첫소리만 같은 낱말은 다른 말이다', () => {
  assert.equal(wordSim('가구', '가격'), 0);
  assert.equal(wordSim('가게', '가격'), 0);
  assert.equal(wordSim('가가가', '가격'), 0);
});

test('같은 말의 활용은 닮은 말로 본다', () => {
  assert.equal(wordSim('바꿀', '바꾸'), 0.7);
  assert.equal(wordSim('바꿔', '바꾸'), 0.7, 'ㅜ → ㅝ');
  assert.equal(wordSim('알려', '알리'), 0.7, 'ㅣ → ㅕ');
  assert.equal(wordSim('예약한', '예약'), 0.85);
});

test('엔터티를 지우고 남은 조사는 낱말로 세지 않는다', () => {
  const bot = toBot(fixture());

  assert.deepEqual(tokens('강남점 대회의실 내일 오후 2시에 예약하고 싶어요', bot.entities), ['예약']);
});

test('확신도가 같으면 발화의 엔터티를 슬롯으로 더 많이 받는 인텐트가 먼저다', () => {
  const bot = toBot(fixture());

  const [first, second] = scoreIntents('8인실 예약 돼요?', bot.intents, bot.entities);

  assert.equal(first.conf, second.conf);
  assert.equal(first.intent.name, '회의실 예약');
});

test('가벼운 낱말(안 · 돼)만 겹친 예문은 되묻기 기준 아래로 낮춘다', () => {
  const intents = [{ id: 'i1', name: '계정', examples: [{ text: '로그인이 안 돼요', trained: true }], slots: [] }] as unknown as Parameters<typeof scoreIntents>[1];
  const [hit] = scoreIntents('로그인 안 돼요', intents, []);
  assert.ok(hit.conf >= 0.9, `같은 핵심 낱말이면 그대로 높다: ${hit.conf}`);
  const [miss] = scoreIntents('단순변심 안 돼요', intents, []);
  assert.ok(miss.conf < 0.4, `안 · 돼만 겹치면 되묻기 기준 아래다: ${miss.conf}`);
});

test('목록 엔터티는 띄어쓰기를 무시하고 잡는다 — 잡은 자리 · 글자는 원문 그대로', () => {
  const ents = [{ id: 'sort', name: '정렬', desc: '', type: 'list' as const, values: [{ value: '싼 순', synonyms: ['낮은 가격순'] }], pattern: '' }];
  for (const said of ['낮은 가격 순으로 정렬', '낮은가격순으로', '낮은  가격순 😀']) {
    const [f] = extractEntities(said, ents);
    assert.equal(f?.value, '싼 순', said);
    assert.equal(said.slice(f.s, f.e).replace(/\s+/g, ''), '낮은가격순', said);
  }
  assert.deepEqual(tokens('낮은 가격 순으로 보여줘', ents), ['보여줘']);
});

test('엔터티만 말한 문장 — 낱말이 남지 않으면 말한 봇 엔터티를 슬롯으로 받는 인텐트를 고르고, 기본 엔터티만으로는 고르지 않는다', () => {
  const bot = toBot(fixture());
  assert.deepEqual(tokens('강남점 대회의실 있나요', bot.entities), []);
  const [first] = scoreIntents('강남점 대회의실 있나요', bot.intents, bot.entities);
  assert.equal(first.conf, ENTITY_ONLY_CONF);
  const own = new Set(extractEntities('강남점 대회의실', bot.entities).map((g) => g.entity).filter((id) => !id.startsWith('sys.')));
  assert.ok([...own].every((id) => first.intent.slots.some((slot) => slot.entity === id)), first.intent.name);
  for (const said of ['내일', '3명', '내일 오후 2시']) assert.equal(scoreIntents(said, bot.intents, bot.entities)[0].conf, 0, said);
  assert.ok(scoreIntents('강남점 예약하고 싶어요', bot.intents, bot.entities)[0].example !== '' && !scoreIntents('강남점 예약하고 싶어요', bot.intents, bot.entities)[0].example.startsWith('(엔터티만'), '낱말이 남으면 예전처럼 예시와 견준다');
});

test('관계없는 말은 간편 답변으로 답하지 않고 모른다고 안내한다', async () => {
  for (const said of ['가구 있어요?', '가게 있어요?', '가가가가']) {
    const { app } = await serve();
    const t = await talk(app);

    await t.say(said);

    assert.equal(t.botTexts().at(-1), '죄송해요, 그 부분은 제가 정확히 안내해 드리기 어려워요. 다르게 물어봐 주시거나 「상담사」라고 하시면 연결해 드릴게요.', `「${said}」`);
  }
});

test('지점 · 회의실 · 날짜 · 시간을 말하며 예약하겠다고 하면 예약 변경이 아니라 회의실 예약으로 알아듣는다', async () => {
  const { app, store } = await serve();
  const t = await talk(app);

  const started = await t.say('강남점 대회의실 내일 오후 2시에 예약하고 싶어요');

  assert.notEqual(started.wait?.type, 'confirm');
  const vars = (await store.session(t.id))!.state.vars;
  assert.deepEqual([vars.branch, vars.room_type, vars.want_date, vars.want_time], ['강남점', '대회의실', '내일', '오후 2시']);
});

/** 기본 엔터티만으로 뽑은 것 — [엔터티, 말한 그대로] */
const system = (text: string, entity: string) => extractEntities(text, []).filter((f) => f.entity === entity).map((f) => f.text);
const systemValues = (text: string, entity: string) => extractEntities(text, []).filter((f) => f.entity === entity).map((f) => f.value);

test('걸리는 시간(「2시간」 · 「한 시간」)은 시각으로 뽑지 않는다 — 시각 슬롯에 엉뚱한 값이 들어가면 되묻지도 않는다', () => {
  assert.deepEqual(system('여의도에서 3명이 2시간 쓸 건데 얼마예요', 'sys.time'), []);
  assert.deepEqual(systemValues('여의도에서 3명이 2시간 쓸 건데 얼마예요', 'sys.number'), ['3', '2']);
  assert.deepEqual(system('2시간 쓸 건데 오후 3시부터요', 'sys.time'), ['오후 3시']);
  assert.deepEqual(system('24시간 여나요', 'sys.time'), []);
  assert.deepEqual(system('한 시간만 쓸게요', 'sys.time'), []);
  assert.deepEqual(system('오후 두 시간 정도요', 'sys.time'), []);
});

test('시각은 숫자 · 한글 · 때를 붙인 말 어느 쪽으로 말해도 뽑는다', () => {
  assert.deepEqual(system('이번 주 토요일 오전 열한시', 'sys.time'), ['오전 열한시']);
  assert.deepEqual(system('두 시 반에 가도 되나요', 'sys.time'), ['두 시 반']);
  assert.deepEqual(system('밤 10시까지 하나요', 'sys.time'), ['밤 10시']);
  assert.deepEqual(system('새벽 6시 30분에 열어요?', 'sys.time'), ['새벽 6시 30분']);
  assert.deepEqual(system('정오에 갈게요', 'sys.time'), ['정오']);
  assert.deepEqual(system('14:30 이나 10시 반', 'sys.time'), ['14:30', '10시 반']);
});

test('한글로 쓴 시는 다른 낱말의 끝과 이어지면 시각으로 보지 않는다', () => {
  assert.deepEqual(system('가능한 시간 알려 주세요', 'sys.time'), []);
  assert.deepEqual(system('편한 시에 오세요', 'sys.time'), []);
  assert.deepEqual(system('비슷한 시기에 또 갈게요', 'sys.time'), []);
  assert.deepEqual(system('수정오류가 있어요', 'sys.time'), []);
});

test('날짜는 어제 · 글피 · 다음 달 며칠도 뽑는다', () => {
  assert.deepEqual(system('어제 예약한 거 취소돼요?', 'sys.date'), ['어제']);
  assert.deepEqual(system('글피로 바꿔 주세요', 'sys.date'), ['글피']);
  assert.deepEqual(system('다음 달 3일에 갈게요', 'sys.date'), ['다음 달 3일']);
  assert.deepEqual(system('다음 주 금요일 11월 20일', 'sys.date'), ['다음 주 금요일', '11월 20일']);
  assert.deepEqual(system('다음 달 3일에 갈게요', 'sys.number'), [], '날짜로 잡은 숫자를 다시 세지 않는다');
});

test('숫자는 값은 숫자만, 자리는 단위까지 — 남은 단위가 낱말로 세어져 다른 인텐트와 맞지 않는다', async () => {
  assert.deepEqual(extractEntities('3명이 2 시간 쓸게요', []).map((f) => [f.text, f.value]), [['3명', '3'], ['2 시간', '2']]);
  const bot = toBot(fixture());
  assert.deepEqual(tokens('3명이 2시간 예약하고 싶어요', bot.entities), ['예약']);
  // 새로 예약하면서 걸리는 시간을 말한 문장 — 「시간」이 남으면 「예약한 시간을 바꾸고 싶어요」와 맞아 예약 변경이 된다
  const top = scoreIntents('여의도점 중회의실 내일 2시간 예약하고 싶어요', bot.intents, bot.entities)[0];
  assert.equal(top.intent.name, '회의실 예약');
});

test('엔터티가 겹치면 엔터티 순서가 아니라 긴 낱말이 이긴다', () => {
  const ents = [
    { id: 'e_period', name: '기간', type: 'list', values: [{ value: '이번 달', synonyms: ['11월'] }] },
    { id: 'e_month', name: '정산 월', type: 'list', values: [{ value: '11월분', synonyms: [] }] },
  ] as unknown as Parameters<typeof extractEntities>[1];
  assert.deepEqual(extractEntities('11월분 정산 보여줘', ents).map((g) => [g.entity, g.value]), [['e_month', '11월분']]);
  assert.deepEqual(extractEntities('11월 주문', ents).map((g) => [g.entity, g.value]), [['e_period', '이번 달']]);
});

test('휴대폰 · 사업자등록번호는 더 긴 숫자의 일부를 잡지 않는다', () => {
  const ids = (t: string) => extractEntities(t, []).filter((g) => g.entity === 'sys.bizno' || g.entity === 'sys.phone').map((g) => g.entity);
  assert.deepEqual(ids('주문번호 2026120300101'), []);
  assert.deepEqual(ids('01012345678901'), []);
  // 영문이 붙은 주문번호(M2612070001 · 2612070001A · A01012345678)도 한 덩어리 ID 로 본다
  assert.deepEqual(ids('주문 M2612070001 · 2612070001A · A01012345678'), []);
  assert.deepEqual(ids('번호는1234567890 이에요'), ['sys.bizno'], '한글이 붙은 것은 그대로 잡는다');
  assert.deepEqual(ids('123-45-67890 · 010-1234-5678'), ['sys.bizno', 'sys.phone']);
});

test('숫자 정규식 엔터티는 연도 · 날짜 자리를 잡지 않는다(고칠목록 E-6b)', () => {
  const ents = [{ id: 'phone4', name: '휴대폰 뒤 4자리', desc: '', type: 'regex', pattern: '(?<![0-9A-Za-z])\\d{4}(?![0-9])', values: [] }] as unknown as Parameters<typeof extractEntities>[1];
  const got = (t: string) => extractEntities(t, ents).filter((g) => g.entity === 'phone4').map((g) => g.value);
  assert.deepEqual(got('2026년 12월 실적 알려줘, 뒷자리는 1234'), ['1234']);
  for (const t of ['2026년 실적', '2026 년 실적', '2026-12-01 주문', '2026.12.1 이후', '2026/12 정산']) assert.deepEqual(got(t), [], t);
  assert.deepEqual(got('2026'), ['2026'], '홀로 쓴 숫자는 그대로 잡는다');
  assert.deepEqual(got('2012-3456'), ['2012', '3456'], '월로 읽히지 않으면 연도로 보지 않는다');
  const two = [{ id: 'n2', name: '두 자리', desc: '', type: 'regex', pattern: '\\d{2}', values: [] }] as unknown as Parameters<typeof extractEntities>[1];
  assert.deepEqual(extractEntities('12월 1일~7일 건 중 35', two).filter((g) => g.entity === 'n2').map((g) => g.value), ['35'], '날짜 · 기간 자리와 겹치는 숫자는 뺀다');
  const code = [{ id: 'code', name: '매체 코드', desc: '', type: 'regex', pattern: 'AD\\d{4}', values: [] }] as unknown as Parameters<typeof extractEntities>[1];
  assert.deepEqual(extractEntities('AD2026년', code).map((g) => g.value), ['AD2026'], '숫자만이 아닌 정규식은 그대로');
});
