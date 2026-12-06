// 계약 테스트 — 설계 서비스(botstudio-api)가 실제로 만든 스냅샷을 그대로 받아 대화할 수 있는지 본다.
// test/fixtures/snapshot-from-design-service.json 은 설계 서비스의 bot_releases 테이블에서 꺼낸 것이다(처음 데이터 상태).
// 설계 서비스가 스냅샷의 모양이나 처음 데이터를 바꾸면 이 파일을 다시 꺼내 넣고, 여기서 깨지는지 본다.
// 다시 꺼내는 법: botstudio-api 에 임시 테스트를 하나 두고(RefreshDatabase — 테스트 DB 는 메모리 sqlite 라 개발용 DB 를 건드리지 않는다)
// PrototypeSeeder 를 돌린 뒤 ReleaseSnapshot::build($bot, 5, 'demo_reset', ReleaseSnapshot::content($bot)) 를 JSON 으로 적는다. 다 쓰면 임시 테스트는 지운다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock, test } from 'node:test';
import { snapshotErrors, type Snapshot } from '../src/snapshot.ts';
import { SECRET, cardTexts, dayAfter, passBookingForm, passMemberForm, serve, talk } from './helpers.ts';

const fromDesignService = (): Snapshot => JSON.parse(readFileSync(new URL('./fixtures/snapshot-from-design-service.json', import.meta.url), 'utf8')) as Snapshot;
/** 「환불 요청」 시나리오가 공개 전인 봇 — 설계 서비스는 공개 전 시나리오를 스냅샷에 싣지 않는다(인텐트와 간편 답변은 실린다) */
const beforeRefundPublished = (): Snapshot => { const s = fromDesignService(); s.flows = s.flows.filter((f) => f.id !== 'f_refund'); return s; };

test('설계 서비스가 만든 스냅샷은 검사를 통과한다', () => {
  assert.deepEqual(snapshotErrors(fromDesignService()), []);
});

test('설계 서비스가 만든 스냅샷을 받아 그 릴리스로 대화한다', async () => {
  const snapshot = fromDesignService();
  const { app, put } = await serve(null);

  const received = await put(snapshot);
  const t = await talk(app, snapshot.botId);
  const started = await t.say('예약 변경할게요');

  assert.equal(received.statusCode, 200);
  assert.equal(t.release, snapshot.release);
  const form = started.messages.at(-1)!;
  assert.equal(form.type === 'form' && form.title, '회원 확인');
});

test('스냅샷에 없는 것(학습 전 예시 · 공개 전 시나리오)으로는 시나리오를 시작하지 않는다', async () => {
  const { app } = await serve(beforeRefundPublished());
  const untrained = await talk(app), unpublished = await talk(app);

  const a = await untrained.say('예약 날짜 옮기고 싶어요');
  const b = await unpublished.say('월 정기권 환불하고 싶어요');

  // 시나리오(입력 폼)도 되물음도 없다 — 인텐트로 알아듣지 못한 말은 지식 문서로 넘어가, 근거가 있으면 문서로 답한다
  for (const v of [a, b]) {
    assert.equal(v.wait, null);
    assert.ok(!v.messages.some((m) => m.type === 'form'));
  }
});

test('설계 서비스가 실은 지식 문서로 답하고 근거를 붙인다', async () => {
  const { app } = await serve(fromDesignService());
  const t = await talk(app);

  const answered = await t.say('취소 수수료 있어요?');

  const last = answered.messages.at(-1)!;
  assert.equal(last.type === 'bot' && last.source, '환불 규정 › 제2조 예약 변경 · 취소 수수료');
});

test('공개 전인 시나리오의 인텐트는 간편 답변으로 답하고, 감사 인사에는 인사로 답한다', async () => {
  const { app } = await serve(beforeRefundPublished());
  const t = await talk(app);

  await t.say('환불받고 싶어요');
  const refund = t.botTexts().at(-1)!;
  await t.say('고마워요');
  const thanks = t.botTexts().at(-1)!;

  assert.match(refund, /^예약 시작 24시간 전까지 취소하면 전액/, '「환불 요청」 시나리오는 공개 전이라 간편 답변이 나간다');
  assert.equal(thanks, '도움이 되었다니 다행이에요. 더 궁금한 점이 있으면 편하게 물어봐 주세요.');
  assert.equal(t.view().wait, null, '시나리오를 시작하지 않았다');
});

test('설계 서비스가 만든 스냅샷으로 새 예약을 끝까지 한다 — 말한 값이 폼에 채워지고 도구의 입력으로 간다', async (c) => {
  // 이용일은 예약 가능 날짜 API(일요일 쉼)로 받는다. 「내일」이 일요일이면 목록 밖이라 한국 시각 월요일로 둔다
  mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-04T01:00:00Z') });
  c.after(() => mock.timers.reset());
  const { app } = await serve(fromDesignService());
  const t = await talk(app);

  await t.say('강남점 중회의실 내일 오후 2시에 예약하고 싶어요');
  const back = await passMemberForm(t);
  const form = back.messages.at(-1)!;
  assert.deepEqual(form.type === 'form' && form.values, { branch: '강남점', room_type: '중회의실', want_date: '내일', want_time: '오후 2시' }, '네 값을 모두 말했으면 폼이 다 채워져 있다');
  const done = await passBookingForm(t, {});

  assert.equal(t.botTexts().at(-2), `홍길동님, 예약을 접수했어요.\n강남점 중회의실 · ${dayAfter(1)} 14:00\n예약번호: R-2411-0112`, '적은 말(내일 · 오후 2시)이 읽은 값으로 나간다');
  assert.equal(done.closed, true);
});

test('환불 요청: 고른 예약의 수수료를 안내하고, 접수하겠다고 하면 상담사에게 넘긴다 — 넘긴 값은 고객 응답에 없다', async () => {
  const { app, store } = await serve(fromDesignService());
  const t = await talk(app);

  await t.say('환불받고 싶어요');
  const listed = await passMemberForm(t);
  assert.equal(listed.wait?.type, 'list', '본인 확인 뒤 이용 내역을 보여 준다');
  const asked = await t.send({ type: 'pick', index: 0 });
  const question = asked.messages.at(-1)!;
  assert.deepEqual(question.type === 'bot' && question.replies, ['접수할게요', '그만둘게요']);
  assert.match(t.botTexts().at(-2)!, /^환불 금액은 예약 시작까지 남은 시간에 따라 달라요/);

  const handed = await t.choose('접수할게요');

  assert.equal(t.botTexts().at(-1), '상담사에게 연결할게요. 고르신 예약을 함께 넘겨 드려요.');
  assert.equal(handed.ended, true);
  assert.equal(handed.handoff, true, '시나리오 안의 상담사 연결도 넘긴 것으로 알린다 — 화면이 「대화를 마쳤어요」라고 하지 않게');
  const recorded = await app.inject({ method: 'GET', url: `/internal/sessions/${t.id}`, headers: { 'x-internal-secret': SECRET } });
  assert.equal(recorded.json().summary.outcome, 'handoff', '대화 기록에도 「시나리오 완료」가 아니라 「상담사 연결」로 남는다');
  assert.equal(t.raw().includes('R-2411-0031') && t.raw().includes('넘긴 값'), false, '상담사에게 넘긴 값은 고객 응답에 싣지 않는다');
  const state = (await store.session(t.id))!.state;
  assert.equal(state.vars.selected_reservation_no, 'R-2411-0031');
  assert.ok(state.msgs.some((m) => m.who === 'sys' && String(m.text).includes('selected_reservation_no=R-2411-0031')), '기록에는 넘긴 값이 남는다');
});

test('환불 요청: 정기권이라고 말하면 본인 확인 없이 해지 안내로 가고, 접수하지 않겠다고 하면 그대로 끝난다', async () => {
  const { app } = await serve(fromDesignService());
  const pass = await talk(app), stop = await talk(app);

  const guided = await pass.say('월 정기권 환불하고 싶어요');
  await stop.say('결제 취소해 주세요');
  await passMemberForm(stop);
  await stop.send({ type: 'pick', index: 1 });
  const stopped = await stop.choose('그만둘게요');

  assert.match(pass.botTexts().at(-1)!, /^정기 회원권은 다음 결제일 3일 전까지 앱에서 해지하면/);
  assert.ok(!guided.messages.some((m) => m.type === 'form'), '슬롯(이용권=월 정기권)으로 길이 갈려 회원 확인을 받지 않는다');
  assert.equal(guided.closed, true);
  assert.equal(stop.botTexts().at(-1), '환불을 접수하지 않았어요. 필요하시면 다시 불러 주세요.');
  assert.deepEqual([stopped.closed, stopped.handoff, guided.handoff], [true, false, false], '넘기지 않고 끝난 것은 넘긴 것이 아니다');
});

test('지점 둘러보기: 직접 입력 바둑판(코드 값 · 숫자 형식)에서 고르면 그 지점 이름이 붙은 이용 안내 시트를 열고, 고른 지점으로 회의실 예약을 잇는다', async () => {
  const { app, store } = await serve(fromDesignService());
  const t = await talk(app);

  const listed = await t.say('지점 둘러보고 싶어요');
  const list = listed.messages.find((m) => m.type === 'list');
  assert.ok(list && list.type === 'list', t.raw());
  assert.deepEqual([list.layout, list.cols, list.cards.length, list.pick], ['grid', 2, 4, 'next']);
  const cards = cardTexts(list);
  assert.equal(cards[0], '강남점운영 중역삼역 3번 출구 3분좌석 1,240석 · 주차 2시간 무료', '코드 값 바꾸기 · 숫자 형식(쉼표 + 석)');
  assert.match(cards[3], /^성수점일부 층 공사 중/);
  assert.equal(listed.wait?.type, 'list');

  const opened = await t.send({ type: 'pick', index: 1 });
  const web = opened.messages.find((m) => m.type === 'web');
  assert.ok(web && web.type === 'web', t.raw());
  assert.equal(web.ok, true);
  assert.deepEqual([web.title, web.desc, web.display, web.open], ['판교점 이용 안내', '판교역 1번 출구 5분 · 주차 1시간 무료', 'sheet', 'button'], '고른 항목의 값({picked_칸})이 카드 문구에 들어간다');
  assert.ok(!t.raw().includes('trackPage') && !t.raw().includes('가상의 공유오피스 예시 페이지'), '붙여 넣은 HTML 의 스크립트 · 바닥글은 지운다');
  assert.ok(JSON.stringify(web.body).includes('출입 카드'));
  assert.equal(web.site, undefined, '붙여 넣은 HTML 은 출처가 없다');
  const ask = opened.messages.at(-1)!;
  assert.deepEqual(ask.type === 'bot' && ask.replies, ['회의실 예약하기', '괜찮아요']);
  assert.equal((await store.session(t.id))!.state.vars.branch, '판교점', '누른 값 → 변수 매핑');

  await t.choose('회의실 예약하기');
  const booking = await passMemberForm(t);
  const form = booking.messages.at(-1)!;
  assert.equal(form.type === 'form' && form.values.branch, '판교점', '고른 지점이 회의실 예약 폼에 미리 채워진다');
});

test('입주 상담 신청: 새 폼 기능을 한 폼에 — 상위값 연동 · 「그중 하나」 조건 · 동의 · 주소 · 달력 날짜, 가린 항목의 원문은 응답 · 대화 상태 · 대화 기록 어디에도 없다', async () => {
  const { app, store } = await serve(fromDesignService());
  const t = await talk(app);
  const opened = await t.say('입주 상담 받고 싶어요');
  const form = opened.messages.at(-1)!;
  assert.ok(form.type === 'form' && form.title === '입주 상담 신청', t.raw());
  assert.equal(form.type === 'form' && form.submitLabel, '신청하기');
  // 3단계 전체 화면 시트 — [다음](form_step)은 그 단계 항목만 검사한다
  assert.ok(form.type === 'form' && form.display === 'sheet' && form.step === 0, t.raw());
  assert.deepEqual(form.type === 'form' && form.steps?.map((s) => [s.title, s.keys]), [
    ['공간 고르기', ['space', 'space_size']],
    ['신청자 정보', ['company', 'applicant', 'contact', 'contact_email']],
    ['방문 · 동의', ['branch', 'visit_date', 'mail_addr', 'agree', 'news']],
  ]);
  const stepOf = (v: Awaited<ReturnType<typeof t.send>>) => { const m = v.messages.at(-1)!; return m.type === 'form' ? { step: m.step, errors: Object.keys(m.errors) } : null; };
  assert.deepEqual(stepOf(await t.send({ type: 'form_step', step: 0, values: { space: 'hot', space_size: 'room_4' } })), { step: 0, errors: ['space_size'] }, '1단계 항목만 검사한다');
  assert.deepEqual(stepOf(await t.send({ type: 'form_step', step: 0, values: { space: 'room', space_size: 'room_4' } })), { step: 1, errors: [] });
  const raw ={ applicant: '홍길동', contact: '01098765432', contact_email: 'gildong@example.test', mail_addr: '서울시 강남구 테헤란로 123', mail_addr_detail: '7층 701호', mail_addr_zip: '06234' };
  const visit = dayAfter(3);
  const iso = (() => { const d = new Date(Date.now() + 3 * 86_400_000 + 9 * 3_600_000); return d.toISOString().slice(0, 10); })();
  // 상위값(hot)에 맞지 않는 규모(room_4)는 고르지 않은 것 · 자유석이면 회사명은 숨는다 · 동의하지 않으면 막힌다
  const first = await t.send({ type: 'form', values: { space: 'hot', space_size: 'room_4', company: '숨는 회사', ...raw, branch: '판교점', visit_date: iso } });
  const errs = first.messages.at(-1)!.type === 'form' ? (first.messages.at(-1) as { errors: Record<string, string> }).errors : {};
  assert.deepEqual(Object.keys(errs).sort(), ['agree', 'space_size']);
  assert.equal(stepOf(first)?.step, 0, '저장 오류는 가장 앞 오류 항목의 단계로 돌아간다');
  const done = await t.send({ type: 'form', values: { space: 'room', space_size: 'room_4', company: '한빛랩', ...raw, branch: '판교점', visit_date: iso, agree: '예' } });
  assert.match(t.botTexts().at(-1)!, new RegExp(`^홍\\*동님, ${visit.replace(/[()]/g, '\\$&')} 판교점 방문 상담을 신청했어요\\.\\n공간: 전용 사무실 · 4인실\\n담당자가 010-\\*\\*\\*\\*-5432\\(으\\)로 연락드릴게요\\.$`));
  assert.equal(done.closed, true);
  const vars = (await store.session(t.id))!.state.vars;
  assert.deepEqual([vars.applicant, vars.contact, vars.contact_email, vars.contact_email_masked, vars.mail_addr, vars.mail_addr_detail, vars.agree, vars.news, vars.company, vars.visit_date_iso],
    ['홍*동', '010-****-5432', 'gildong@example.test', 'gi*****@example.test', '서울시 강남구 *** ***', '***', '예', '아니오', '한빛랩', iso]);
  // 가린 항목(이름 · 연락처 · 주소)의 원문은 대화 API 응답 · 대화 상태(DB) · 대화 기록(관리자) 어디에도 없다. 「원본도 보관」을 켠 이메일만 변수에 원문이 남는다
  const recorded = await app.inject({ method: 'GET', url: `/internal/sessions/${t.id}`, headers: { 'x-internal-secret': SECRET } });
  const everywhere = [t.raw(), JSON.stringify((await store.session(t.id))!.state), recorded.body];
  for (const secret of ['홍길동', '01098765432', '98765432', '테헤란로 123', '7층 701호']) {
    for (const [i, text] of everywhere.entries()) assert.ok(!text.includes(secret), `「${secret}」가 ${['대화 API 응답', '대화 상태', '대화 기록'][i]}에 남음`);
  }
  assert.ok(JSON.stringify((await store.session(t.id))!.state.vars).includes('gildong@example.test'), '원본 보관을 켠 항목은 원문이 남는 것이 맞다');
  assert.ok(recorded.body.includes('gildong@example.test'), '관리자 대화 기록에는 원본 보관 값이 보인다');
  assert.ok(!t.raw().includes('gildong@example.test'), '끝난 폼의 낸 값은 고객 응답에 다시 싣지 않는다');
});

test('쿠폰 등록: 지역 · 지점은 예시 API 로 불러오고(상위값 연동), 제출 시 검증으로 확인 — 실패 문구는 쿠폰 번호 아래, 통과하면 응답 값을 변수로', async () => {
  const { app } = await serve(fromDesignService());
  const t = await talk(app);
  const opened = await t.say('쿠폰 등록할게요');
  const form = opened.messages.at(-1)!;
  assert.ok(form.type === 'form' && form.title === '쿠폰 등록' && form.checking === true, t.raw());
  assert.deepEqual(form.type === 'form' && form.fields.map((f) => [f.key, f.remote ?? false]), [['coupon_code', false], ['coupon_region', true], ['coupon_branch', true]]);
  const remoteOf = (v: Awaited<ReturnType<typeof t.send>>) => { const m = v.messages.at(-1)!; return m.type === 'form' ? m.remote ?? {} : {}; };
  assert.equal(remoteOf(await t.send({ type: 'form_options', field: 'coupon_region', values: {} })).coupon_region.choices?.length, 5);
  assert.equal(remoteOf(await t.send({ type: 'form_options', field: 'coupon_branch', values: {} })).coupon_branch.text, '먼저 「지역」을 골라 주세요.');
  assert.deepEqual(remoteOf(await t.send({ type: 'form_options', field: 'coupon_branch', values: { coupon_region: 'JEJU' } })).coupon_branch.text, '이 지역에는 아직 지점이 없어요. 다른 지역을 골라 주세요.');
  assert.deepEqual(remoteOf(await t.send({ type: 'form_options', field: 'coupon_branch', values: { coupon_region: 'SEOUL' } })).coupon_branch.choices, [{ value: 'GN', label: '강남점' }, { value: 'SS', label: '성수점' }]);
  const used = await t.send({ type: 'form', values: { coupon_code: 'USED10', coupon_region: 'SEOUL', coupon_branch: 'GN' } });
  const last = used.messages.at(-1)!;
  assert.equal(last.type === 'form' && last.errors.coupon_code, '이미 사용한 쿠폰이에요. (2번 더 시도할 수 있어요)');
  const other = await t.send({ type: 'form', values: { coupon_code: 'gangnam10', coupon_region: 'SEOUL', coupon_branch: 'SS' } });
  const shop = other.messages.at(-1)!;
  assert.equal(shop.type === 'form' && shop.errors.coupon_code, '강남점에서만 쓸 수 있는 쿠폰이에요. (1번 더 시도할 수 있어요)', '도구에는 지점 코드(SS)가 간다');
  const done = await t.send({ type: 'form', values: { coupon_code: 'gangnam10', coupon_region: 'SEOUL', coupon_branch: 'GN' } });
  assert.equal(t.botTexts().at(-1), '「강남점 10% 할인」 쿠폰을 강남점에 등록했어요. 2027-03-31까지 쓸 수 있어요. 지점 문의는 02-555-0101로 해 주세요.', '끝 노드는 맺음말을 붙이지 않는다. 지점 전화는 함께 저장할 값(서버가 고른 줄에서 꺼냄)');
  assert.equal(done.closed, true);
  const card = done.messages.find((m) => m.type === 'form')!;
  assert.ok(card.type === 'form' && card.closedBy === 'done' && card.remote === undefined);
});
