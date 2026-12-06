// 대화 대조 테스트 — 엔진이 브라우저에 있을 때 화면으로 확인한 대화를 그대로 넣는다.
// 엔진을 고치거나 다른 곳으로 옮겼을 때 고객이 보는 말이 달라지지 않았는지 여기서 잡는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mockReservations } from '../src/engine/catalog.ts';
import { dayAfter, fixture, passBookingForm, passMemberForm, serve, shownCode, talk, verifyPhone, wrongCode, cardTexts } from './helpers.ts';

test('인트로를 쓰는 봇은 빈 대화로 시작한다', async () => {
  const { app } = await serve();
  const t = await talk(app);

  assert.deepEqual(t.view().messages, []);
  assert.equal(t.view().wait, null);
  assert.equal(t.view().ended, false);
});

test('확신이 부족한 말은 되묻고, 맞다고 하면 그 시나리오를 시작한다', async () => {
  const { app } = await serve();
  const t = await talk(app);

  const asked = await t.say('시간 좀 바꿀 수 있을까요');
  assert.deepEqual(asked.messages.at(-1), { index: 1, type: 'bot', text: '혹시 「예약 변경」을 도와드릴까요?', replies: ['네, 맞아요', '아니에요'] });
  assert.deepEqual(asked.wait, { type: 'confirm', index: 1 });

  const started = await t.choose('네, 맞아요');
  const form = started.messages.at(-1)!;
  assert.equal(form.type, 'form');
  assert.equal(form.type === 'form' && form.title, '회원 확인');
  assert.equal(started.wait?.type, 'form');
});

test('되물음에 아니라고 하면 못 알아들은 것으로 안내한다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('시간 좀 바꿀 수 있을까요');

  const answered = await t.choose('아니에요');

  assert.equal(t.botTexts().at(-1), '죄송해요, 그 부분은 제가 정확히 안내해 드리기 어려워요. 다르게 물어봐 주시거나 「상담사」라고 하시면 연결해 드릴게요.');
  assert.equal(answered.ended, true);
  assert.equal(answered.closed, false, '못 알아들었다고 한 번 답한 것은 「대화를 마쳤어요」가 아니다');
});

test('되물음 중에 상담사를 찾으면 되물음을 접고 상담사 연결로 간다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('시간 좀 바꿀 수 있을까요');

  const answered = await t.say('상담사 연결해 주세요');

  assert.equal(t.botTexts().at(-1), '상담사에게 연결할게요.');
  assert.notEqual(answered.wait?.type, 'confirm');
});

test('되물음 중에 다른 것을 물으면 그 말에 답한다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('시간 좀 바꿀 수 있을까요');

  await t.say('요금이 얼마예요');

  assert.match(t.botTexts().at(-1)!, /^회의실은 1시간에 소회의실\(4인\) 2만 원/);
});

test('「예 · 응」으로 시작할 뿐인 다른 말은 「네」로 듣지 않는다', async () => {
  for (const other of ['예전에 결제한 거 영수증 주세요', '응급 상황이에요', '맞춤 상담 되나요']) {
    const { app } = await serve();
    const t = await talk(app);
    await t.say('시간 좀 바꿀 수 있을까요');

    const answered = await t.say(other);

    assert.notEqual(answered.messages.at(-1)!.type, 'form', `「${other}」에 예약 변경을 시작하면 안 된다`);
  }
});

test('짧게 「네」 · 「넵 맞아요」라고 쳐도 맞다는 답으로 듣는다', async () => {
  for (const yes of ['네', '넵 맞아요', '예 부탁드려요', '맞아요!']) {
    const { app } = await serve();
    const t = await talk(app);
    await t.say('시간 좀 바꿀 수 있을까요');

    const started = await t.say(yes);

    assert.equal(started.wait?.type, 'form', `「${yes}」`);
  }
});

test('되물은 뒤 시작한 시나리오에도 처음 한 말에서 뽑은 값이 슬롯에 들어간다', async () => {
  // 2위 인텐트와 확신도가 붙어 있으면 슬롯을 채워도 올리지 않고 되묻는다 — 같은 예시를 가진 인텐트를 하나 더 둔 봇
  const snapshot = fixture();
  const change = snapshot.intents.find((it) => it.name === '예약 변경')!;
  snapshot.intents.push({ ...change, name: '예약 변경 문의' });
  const { app, store } = await serve(snapshot);
  const t = await talk(app);
  const asked = await t.say('강남점 시간 좀 바꿀 수 있을까요');
  assert.equal(asked.wait?.type, 'confirm');

  await t.choose('네, 맞아요');

  assert.equal((await store.session(t.id))!.state.vars.branch, '강남점');
});

test('슬롯으로 올리기 — 되묻기 구간이어도 봇이 만든 엔터티로 슬롯을 채운 말은 되묻지 않고 바로 시작한다', async () => {
  const { app, store } = await serve();
  const t = await talk(app);
  const started = await t.say('강남점 시간 좀 바꿀 수 있을까요');
  assert.notEqual(started.wait?.type, 'confirm', t.raw());
  const state = (await store.session(t.id))!.state;
  assert.equal(state.vars.branch, '강남점');
  assert.ok(state.trace.some((x) => x.kind === '나누기' && /되묻기 구간 0\.\d+ · 슬롯 1개 채움 → 바로 시작/.test(x.text)), JSON.stringify(state.trace));
});

test('갈 곳(시나리오 · 간편 답변)이 없는 인텐트는 되묻지 않는다', async () => {
  const snapshot = fixture();
  snapshot.flows = snapshot.flows.filter((f) => f.id !== 'f_booking'); // 「회의실 예약」 시나리오가 공개되지 않은 봇
  const { app } = await serve(snapshot);
  const t = await talk(app);

  const answered = await t.say('회의실 좀');

  assert.equal(answered.wait, null, '도울 수 없는 것을 「도와드릴까요?」 하고 묻지 않는다');
  // 문서(지식)로 넘어간다 — 요금표에 회의실 이야기가 있어 문서로 답한다(근거가 없으면 「못 알아들었을 때」 흐름)
  const last = answered.messages.at(-1)!;
  assert.equal(last.type === 'bot' && last.source, '요금표 › 회의실 요금');
});

test('시나리오가 없는 인텐트는 간편 답변으로 바로 답한다', async () => {
  const { app } = await serve();
  const t = await talk(app);

  await t.say('요금이 얼마예요');

  assert.equal(t.botTexts().at(-1), '회의실은 1시간에 소회의실(4인) 2만 원, 중회의실(8인) 3만 5천 원, 대회의실(16인) 6만 원이에요. 라운지 일일권은 1만 5천 원이고, 정기 회원은 회의실 요금을 10% 할인받아요.');
});

test('맞는 인텐트가 없으면 문서에서 찾아 근거와 함께 답한다', async () => {
  const { app } = await serve();
  const t = await talk(app);

  await t.say('취소 수수료 있어요?');

  const answer = t.view().messages.at(-1)!;
  assert.equal(answer.type, 'bot');
  assert.equal(answer.type === 'bot' && answer.source, '환불 규정 › 제2조 예약 변경 · 취소 수수료');
  assert.deepEqual(answer.type === 'bot' && answer.sources, ['환불 규정 › 제2조 예약 변경 · 취소 수수료'], '인용한 근거를 모두 내려 준다');
  assert.match(answer.type === 'bot' ? answer.text : '', /24시간 전까지는 수수료 없이/);
});

test('인텐트에도 문서에도 없으면 모른다고 안내한다', async () => {
  const { app } = await serve();
  const t = await talk(app);

  await t.say('오늘 점심 뭐 먹지?');

  assert.equal(t.botTexts().at(-1), '죄송해요, 그 부분은 제가 정확히 안내해 드리기 어려워요. 다르게 물어봐 주시거나 「상담사」라고 하시면 연결해 드릴게요.');
});

test('상담사를 찾으면 상담사 연결 흐름으로 간다', async () => {
  const { app } = await serve();
  const t = await talk(app);

  await t.say('상담사 연결해 주세요');

  assert.match(t.botTexts().at(-1)!, /상담사/);
});

test('발화에서 뽑은 값을 슬롯에 넣고, 모듈을 불렀다가 부른 자리로 돌아온다', async () => {
  const { app, store } = await serve();
  const t = await talk(app);

  const called = await t.say('판교점 대회의실 예약할래요');
  const form = called.messages.at(-1)!;
  assert.equal(form.type === 'form' && form.title, '회원 확인', '회의실 예약이 부른 「본인 확인」 모듈의 폼이 보여야 한다');

  const back = await passMemberForm(t);
  const booking = back.messages.at(-1)!;
  assert.equal(booking.type === 'form' && booking.title, '예약 정보', '모듈에서 돌아와, 부른 자리의 다음 노드로 간다');
  assert.deepEqual(booking.type === 'form' && booking.values, { branch: '판교점', room_type: '대회의실' }, '말한 지점과 회의실은 미리 채워져 있다');
  assert.deepEqual((await store.session(t.id))!.state.stack, [], '모듈에서 돌아온 뒤에는 돌아갈 자리가 남지 않는다');

  const finished = await passBookingForm(t);

  assert.deepEqual(t.botTexts().slice(-2), [`홍길동님, 예약을 접수했어요.\n판교점 대회의실 · ${dayAfter(1)} 14:00\n예약번호: R-2411-0112`, '이용해 주셔서 감사해요.']);
  assert.equal(finished.ended, true);
  assert.equal(finished.closed, true, '시나리오를 끝까지 마쳤다');
  const saved = (await store.session(t.id))!.state;
  assert.equal(saved.vars.branch, '판교점');
  assert.equal(saved.vars.room_type, '대회의실');
  assert.ok(saved.trace.some((line) => line.kind === '도구' && line.text === `회의실 예약 등록(회원번호=M-10023, 지점=판교점, 회의실 종류=대회의실, 이용일=${dayAfter(1)}, 시작 시간=14:00) → 성공`), '슬롯으로 받은 값이 도구의 입력으로 간다 — 날짜와 시간은 읽은 값으로');
});

test('폼을 띄울 때 대화에서 이미 받은 값을 미리 채운다 — 보기 밖의 값과 인증 항목은 채우지 않는다', async () => {
  const { app, store } = await serve();
  const t = await talk(app);
  // 「라운지」는 엔터티(회의실 종류)의 값이지만 이 폼의 보기에는 없다
  await t.say('여의도점 라운지 내일 오후 2시에 예약하고 싶어요');
  const verify = t.last();
  assert.deepEqual(verify.type === 'form' && verify.values, {}, '처음 보는 「회원 확인」 폼은 비어 있다');

  const back = await passMemberForm(t);

  const booking = back.messages.at(-1)!;
  assert.deepEqual(booking.type === 'form' && booking.values, { branch: '여의도점', want_date: '내일', want_time: '오후 2시' });
  const trace = (await store.session(t.id))!.state.trace;
  assert.ok(trace.some((line) => line.kind === '채움' && line.text.startsWith('지점=여의도점, 이용일=내일, 시작 시간=오후 2시')), '무엇을 채웠는지 실행 기록에 남는다');

  // 비워 둔 필수 항목은 그대로 걸린다 — 미리 채움이 검사를 건너뛰게 하지 않는다
  const rejected = await passBookingForm(t, {});
  const again = rejected.messages.at(-1)!;
  assert.deepEqual(again.type === 'form' && again.errors, { room_type: '하나를 골라 주세요.' });
});

test('날짜 · 시간 항목은 읽지 못하는 말 · 지난 날짜 · 오전인지 오후인지 모르는 시각을 받지 않고, 읽은 값으로 남긴다', async () => {
  const { app, store } = await serve();
  const t = await talk(app);
  await t.say('판교점 대회의실 예약할래요');
  await passMemberForm(t);
  const errorsOf = (v: Awaited<ReturnType<typeof passBookingForm>>) => { const form = v.messages.at(-1)!; return form.type === 'form' ? form.errors : null; };

  const unreadable = await passBookingForm(t, { want_date: 'ㅁㄴㅇ', want_time: '2시' });
  assert.deepEqual(errorsOf(unreadable), { want_date: '날짜를 알아볼 수 없어요. 「내일」 · 「12월 3일」처럼 적거나 달력에서 골라 주세요.', want_time: '오전인지 오후인지 함께 적어 주세요. 예: 오후 2시' });
  const past = await passBookingForm(t, { want_date: '어제', want_time: '25시' });
  assert.deepEqual(errorsOf(past), { want_date: '지난 날짜예요. 오늘이나 그 뒤로 적어 주세요.', want_time: '시간을 알아볼 수 없어요. 「오후 2시」 · 「14:30」처럼 적어 주세요.' });
  assert.equal((await store.session(t.id))!.state.vars.want_date, undefined, '받지 않은 값은 변수에 남기지 않는다');

  const accepted = await passBookingForm(t, { want_date: '모레', want_time: '오후 3시 반' });

  const mine = accepted.messages.filter((m) => m.type === 'user').at(-1)!;
  assert.equal(mine.type === 'user' && mine.text, `판교점 · 대회의실 · ${dayAfter(2)} · 15:30`, '어떻게 읽혔는지 고객이 본다');
  const vars = (await store.session(t.id))!.state.vars;
  assert.deepEqual([vars.want_date, vars.want_time], [dayAfter(2), '15:30']);
});

test('같은 대화에서 폼을 다시 만나면 앞서 낸 값은 채우고, 휴대폰 번호는 다시 받는다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('판교점 대회의실 예약할래요');
  await passMemberForm(t);
  await passBookingForm(t);

  await t.say('예약 변경할게요');

  const verify = t.last();
  assert.deepEqual(verify.type === 'form' && verify.values, { member_type: '개인', member_name_input: '홍길동' }, '가려서 저장한 휴대폰 번호는 채우지 않는다');
  assert.deepEqual(verify.type === 'form' && verify.verify, {}, '인증도 다시 받는다');
});

test('휴대폰 번호는 가려서 보여 주고 가려서 저장한다', async () => {
  const { app, store } = await serve();
  const t = await talk(app);
  await t.say('판교점 대회의실 예약할래요');

  const { code } = await verifyPhone(t);
  await t.send({ type: 'form', values: { member_type: '개인', member_name_input: '홍길동', phone: '01012345678' } });

  const mine = t.view().messages.filter((m) => m.type === 'user').at(-1)!;
  assert.equal(mine.type === 'user' && mine.text, '개인 · 홍길동 · 010-****-5678');
  const saved = (await store.session(t.id))!.state;
  assert.equal(saved.vars.phone, '010-****-5678');
  const secrets = new RegExp(`01012345678|1234-?5678|${code}`);
  assert.doesNotMatch(JSON.stringify(saved), secrets, '인증을 마친 뒤에는 대화 상태에 번호 원문도 인증번호도 남지 않는다');
  assert.doesNotMatch(t.raw(), secrets, '응답에도 내려가지 않는다');
});

test('인증번호는 받을 때마다 새로 만들고, 문자를 보내지 않는 동안은 화면에 보여 준 그 번호로만 통과한다', async () => {
  const { app, store } = await serve();
  const t = await talk(app);
  await t.say('예약 변경할게요');

  const first = shownCode(await t.send({ type: 'send_code', field: 'phone', phone: '01012345678' }));
  assert.match(first!, /^\d{6}$/, '응답의 폼에 인증번호가 실려 온다 — 고객 화면이 이것을 보여 준다');
  const state = () => store.session(t.id).then((row) => row!.state);
  const kept = (await state()).msgs.findLast((m) => m.who === 'form')!.verify!.phone;
  assert.equal(kept.shown, first, '보여 줄 원문은 인증을 마칠 때까지만 대화 상태에 둔다');
  assert.match(kept.code!, /^[0-9a-f]{32}$/, '견줄 때는 대조 값(HMAC)을 쓴다');
  assert.ok((await state()).trace.every((line) => !line.text.includes(first!)), '실행 기록(관리자의 대화 기록으로 나감)에는 인증번호를 적지 않는다');

  // 예전에는 늘 123456 이면 통과했다 — 이제 지금 만든 번호가 아니면 틀린 것이다
  const wrong = await t.send({ type: 'check_code', field: 'phone', code: first === '123456' ? '654321' : '123456' });
  const failed = wrong.messages.at(-1)!;
  assert.equal(failed.type === 'form' && failed.errors.phone, '인증번호가 맞지 않아요. 2번 더 시도할 수 있어요.', '남은 횟수를 함께 알린다');
  assert.equal(failed.type === 'form' && failed.verify.phone.left, 2);

  // 다시 받으면 앞의 번호는 못 쓴다
  const second = shownCode(await t.send({ type: 'send_code', field: 'phone', phone: '01012345678' }))!;
  if (second !== first) {
    const stale = await t.send({ type: 'check_code', field: 'phone', code: first! });
    const form = stale.messages.at(-1)!;
    assert.match(String(form.type === 'form' && form.errors.phone), /^인증번호가 맞지 않아요\./);
  }
  const passed = await t.send({ type: 'check_code', field: 'phone', code: shownCode(t.view())! });

  const done = passed.messages.at(-1)!;
  const doneVerify = done.type === 'form' ? done.verify.phone : undefined;
  assert.deepEqual([doneVerify?.sent, doneVerify?.ok, doneVerify?.testCode, doneVerify?.until], [true, true, undefined, undefined], '인증을 마치면 인증번호 · 유효 시각은 더 내려오지 않는다');
  const after = (await state()).msgs.findLast((m) => m.who === 'form')!.verify!.phone;
  assert.deepEqual([after.shown, after.code, after.until], [undefined, undefined, undefined]);
});

test('인증번호는 3분 뒤에 만료되고, 다섯 번까지만 받을 수 있다', async (context) => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('예약 변경할게요');
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-28T03:00:00Z') });

  const code = shownCode(await t.send({ type: 'send_code', field: 'phone', phone: '01012345678' }))!;
  context.mock.timers.tick(3 * 60_000 + 1000);
  const late = await t.send({ type: 'check_code', field: 'phone', code });

  const expired = late.messages.at(-1)!;
  assert.equal(expired.type === 'form' && expired.errors.phone, '인증번호가 만료됐어요. 다시 받아 주세요.');
  assert.equal(shownCode(late), undefined, '만료된 인증번호는 화면에서도 내린다');

  for (let i = 0; i < 4; i++) await t.send({ type: 'send_code', field: 'phone', phone: '01012345678' });
  const sixth = await t.send({ type: 'send_code', field: 'phone', phone: '01012345678' });
  const limited = sixth.messages.at(-1)!;
  assert.match(limited.type === 'form' ? limited.errors.phone : '', /^인증번호는 5번까지 받을 수 있어요/);
});

test('말로 한 휴대폰 번호도 입력 폼과 같은 모양으로 가려서 넣는다', async () => {
  const snapshot = fixture();
  snapshot.intents.find((i) => i.name === '인사')!.slots = [{ name: 'contact', entity: 'sys.phone' }];
  const { app, store } = await serve(snapshot);
  const t = await talk(app);

  await t.say('안녕하세요 010-1234-5678');

  const saved = (await store.session(t.id))!.state;
  assert.equal(saved.vars.contact, '010-****-5678');
  assert.deepEqual(saved.trace.filter((x) => x.kind === '엔터티' || x.kind === '슬롯').map((x) => x.text), ['@휴대폰 번호=010-****-5678', 'contact=010-****-5678'], '뽑은 값을 적는 실행 기록에도 가린 값만 남긴다');
});

test('인증번호만 받고 그만둔 폼에도 번호 원문이 남지 않는다', async () => {
  const { app, store } = await serve();
  const t = await talk(app);
  await t.say('예약 변경할게요');

  const sent = await t.send({ type: 'send_code', field: 'phone', phone: '010-1234-5678' });

  const form = sent.messages.at(-1)!;
  assert.equal(form.type === 'form' && form.values.phone, '010-****-5678');
  const v = form.type === 'form' ? form.verify.phone : undefined;
  assert.deepEqual([v?.sent, v?.ok, v?.testCode, v?.left], [true, false, shownCode(sent), 3]);
  assert.ok((v?.until ?? 0) > Date.now(), '유효 시각(남은 시간 표시용)');
  assert.doesNotMatch(JSON.stringify((await store.session(t.id))!.state), /01012345678|1234-?5678/);
});

test('인증번호를 받은 번호와 다른 번호를 내면 통과시키지 않고 다시 인증하게 한다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('예약 변경할게요');
  await verifyPhone(t, '01011112222');

  const rejected = await t.send({ type: 'form', values: { member_type: '개인', member_name_input: '김철수', phone: '01099998888' } });

  const form = rejected.messages.at(-1)!;
  assert.equal(form.type === 'form' && form.errors.phone, '인증한 번호와 달라요. 번호를 확인하고 다시 인증해 주세요.');
  const undone = form.type === 'form' ? form.verify.phone : undefined;
  assert.deepEqual([undone?.sent, undone?.ok, undone?.until], [false, false, undefined], '인증을 무른다');
  assert.equal(rejected.wait?.type, 'form');
});

test('인증하지 않은 번호 칸에 아무 글자나 내도 통과하지 않는다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('예약 변경할게요');
  await verifyPhone(t, '01011112222');

  const rejected = await t.send({ type: 'form', values: { member_type: '개인', member_name_input: '김철수', phone: '아무거나-글자' } });

  assert.equal(rejected.wait?.type, 'form');
  assert.doesNotMatch(t.raw(), /아무거나/, '낸 값을 그대로 돌려주지 않는다');
});

test('시나리오 중간에 다른 것을 물으면 문서로 답하고 하던 폼으로 돌아온다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('예약 변경할게요');

  const answered = await t.say('주차 되나요?');

  const [docAnswer, resume, form] = answered.messages.slice(-3);
  assert.equal(docAnswer.type === 'bot' && docAnswer.source, '이용 안내 › 주차');
  assert.equal(resume.type === 'bot' && resume.text, '이어서 입력해 주세요.');
  assert.equal(form.type, 'form');
  assert.deepEqual(answered.wait, { type: 'form', index: form.index });
});

test('필수 항목을 비우고 내면 항목마다 안내하고 폼에 머문다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('예약 변경할게요');

  const rejected = await t.send({ type: 'form', values: {} });

  const form = rejected.messages.at(-1)!;
  assert.equal(form.type === 'form' && form.errors.member_type, '하나를 골라 주세요.');
  assert.equal(form.type === 'form' && form.done, false);
  assert.equal(rejected.wait?.type, 'form');
});

test('보기에 없는 값을 내면 고르지 않은 것으로 보고, 조건부 필수 항목을 건너뛰게 두지 않는다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('예약 변경할게요');

  const rejected = await t.send({ type: 'form', values: { member_type: '외계인' } });

  const form = rejected.messages.at(-1)!;
  assert.equal(form.type === 'form' && form.errors.member_type, '하나를 골라 주세요.');
  assert.equal(form.type === 'form' && form.values.member_type, '', '보기 밖 값은 남기지 않는다');
  assert.equal(rejected.wait?.type, 'form', '회원 확인을 거치지 않고는 다음으로 가지 않는다');
});

test('고르는 항목은 보기 안의 값만 받는다 — 지점에 보기 밖 값을 내면 예약하지 않는다', async () => {
  const { app, store } = await serve();
  const t = await talk(app);
  await t.say('회의실 예약하고 싶어요');
  const booking = await passMemberForm(t);
  const form = booking.messages.at(-1)!;
  const field = form.type === 'form' ? form.fields.find((f) => (f.options || []).length > 0)! : null;
  assert.equal(field?.key, 'branch');

  const rejected = await passBookingForm(t, { branch: '부산점', room_type: '대회의실', want_date: '내일', want_time: '오후 2시' });

  const again = rejected.messages.at(-1)!;
  assert.equal(again.type === 'form' && again.errors.branch, '하나를 골라 주세요.');
  assert.equal(rejected.wait?.type, 'form');
  const vars = (await store.session(t.id))!.state.vars;
  assert.deepEqual([vars.branch, vars.new_reservation_no], [undefined, undefined]);
});

test('예약 변경: 말한 날짜 · 시간이 「바꿀 일시」 폼에 채워지고, 읽은 값이 한 값으로 묶여 도구로 간다', async () => {
  const { app, store } = await serve();
  const t = await talk(app);
  await t.say('예약을 내일 오후 3시로 바꾸고 싶어요');
  await passMemberForm(t);

  const picked = await t.send({ type: 'pick', index: 0 });

  const form = picked.messages.at(-1)!;
  assert.equal(form.type === 'form' && form.title, '바꿀 일시');
  assert.deepEqual(form.type === 'form' && form.values, { new_date: '내일', new_start: '오후 3시' }, '예약을 고른 뒤에 나오는 폼에도 처음 한 말의 값이 채워져 있다');
  const done = await t.send({ type: 'form', values: form.type === 'form' ? form.values : {} });
  assert.equal(done.closed, true);
  assert.equal(t.botTexts().at(-2), `예약 일시를 바꿨어요.\n새 일시: ${dayAfter(1)} 15:00\n변경 번호: R-2411-0099`);
  const trace = (await store.session(t.id))!.state.trace;
  assert.ok(trace.some((line) => line.kind === '값' && line.text === `new_time = ${dayAfter(1)} 15:00`), '값 설정 노드가 날짜와 시각을 한 값으로 묶는다');
  assert.ok(trace.some((line) => line.kind === '도구' && line.text.startsWith(`예약 변경 등록(예약번호=R-2411-0031, 바꿀 이용일시=${dayAfter(1)} 15:00)`)));
});

test('인증번호를 세 번 틀리면 상담사 연결로 넘어간다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('예약 변경할게요');
  const wrong = wrongCode(shownCode(await t.send({ type: 'send_code', field: 'phone', phone: '01012345678' })));

  await t.send({ type: 'check_code', field: 'phone', code: wrong });
  await t.send({ type: 'check_code', field: 'phone', code: wrong });
  const third = await t.send({ type: 'check_code', field: 'phone', code: wrong });

  assert.equal(t.botTexts().at(-1), '상담사에게 연결할게요. 입력하신 내용을 함께 넘겨 드려요.');
  assert.notEqual(third.wait?.type, 'form');
});

test('시나리오를 만든 사람에게 하는 안내는 고객에게 내보내지 않는다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('판교점 대회의실 예약할래요');
  await passMemberForm(t);
  await passBookingForm(t);

  const raw = t.raw();

  for (const hidden of ['대화 끝', '넘긴 값', '"via"', '"trace"', '"nodes"', 'member_no']) assert.equal(raw.includes(hidden), false, `응답에 「${hidden}」이 있으면 안 된다`);
});

test('예약 조회 흉내 값의 날짜는 조회하는 날에서 사흘 · 열흘 뒤이고, 요일이 날짜와 맞는다', () => {
  // 2026-11-27 은 금요일이다(한국 시간 낮 12시)
  const [first, second] = mockReservations(new Date('2026-11-27T03:00:00Z'));

  assert.equal(first.when, '11/30(월) 14:00~16:00');
  assert.equal(second.when, '12/7(월) 10:00~11:00');
  // 한국 시간으로는 이미 다음 날인 때(UTC 16시 = 한국 01시)
  assert.equal(mockReservations(new Date('2026-11-27T16:00:00Z'))[0].when, '12/1(화) 14:00~16:00');
});

test('예약 변경에서 고르는 예약 목록은 지난 날짜가 아니다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('예약 바꾸고 싶어요');

  const listed = await passMemberForm(t);

  const list = listed.messages.at(-1)!;
  assert.equal(list.type, 'list');
  const today = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' }).format(new Date()).replace('. ', '/').replace('.', '');
  const cards = cardTexts(list);
  assert.equal(cards.length, 2);
  assert.ok(cards.every((text) => !text.startsWith(`${today}(`) && /^\d+\/\d+\(.\) /.test(text)), `오늘보다 뒤의 날짜여야 한다: ${cards.join(' / ')}`);
});
