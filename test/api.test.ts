// HTTP 계약 테스트 — 내부 API(스냅샷 받기)와 대화 API 의 상태 코드 · 문장 · 릴리스 규칙.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KnowledgeService } from '../src/knowledge/service.ts';
import { ExtractiveAnswerer } from '../src/llm/answerer.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { fixture, passBookingForm, passMemberForm, SECRET, serve, talk } from './helpers.ts';

const NEW_PRICE = '요금표가 바뀌었어요. 새 요금은 홈페이지에서 확인해 주세요.';
const withPrice = (release: number, answer: string) => {
  const snapshot = fixture();
  snapshot.release = release;
  snapshot.intents.find((i) => i.name === '이용 요금 문의')!.answer = answer;
  return snapshot;
};

test('비밀 없이 스냅샷을 보내면 401 로 거절하고 저장하지 않는다', async () => {
  const { app, put, store } = await serve(null);

  const none = await put(fixture(), null);
  const wrong = await put(fixture(), 'wrong-secret-0123456789');

  assert.equal(none.statusCode, 401);
  assert.equal(wrong.statusCode, 401);
  assert.equal(none.json().message, '내부 호출에는 올바른 X-Internal-Secret 이 필요합니다.');
  assert.equal(await store.currentRelease('b1'), null);
  await app.close();
});

test('모양이 틀린 스냅샷은 422 와 이유를 돌려주고 저장하지 않는다', async () => {
  const { put, store } = await serve(null);
  const broken = fixture();
  broken.nlu = { ok: 0.4, ask: 0.6 };
  broken.flows[0].graph.nodes = [];

  const response = await put(broken);

  assert.equal(response.statusCode, 422);
  assert.deepEqual(response.json().errors, ['nlu 는 0 < ask < ok ≤ 1 이어야 합니다.', '흐름 「시작 인사」의 시작 노드가 하나가 아닙니다.']);
  assert.equal(await store.currentRelease('b1'), null);
});

test('주소와 본문의 릴리스가 다르면 422 로 거절한다', async () => {
  const { put } = await serve(null);

  const response = await put(fixture(), SECRET, '/internal/bots/b1/releases/7');

  assert.equal(response.statusCode, 422);
  assert.equal(response.json().message, '주소의 봇 · 릴리스와 본문의 botId · release 가 다릅니다.');
});

test('채팅창용 봇 정보에는 이름 · 스킨 · 로고 · 인트로 · 공개 문서 수 · 상담사 흉내 여부만 있고 그래프와 인텐트는 없다', async () => {
  const { app } = await serve();

  const response = await app.inject({ method: 'GET', url: '/v1/bots/b1' });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(Object.keys(response.json()), ['id', 'name', 'release', 'skin', 'logo', 'intro', 'docs', 'handoffMock']);
  assert.equal(response.json().name, '공유오피스 고객센터');
  assert.equal(response.json().docs, fixture().knowledge?.docs.length ?? 0);
  assert.equal(response.json().handoffMock, true);

  // 실제 상담사 연결을 붙인 구성이면 흉내가 아니다
  const { app: real } = await serve(fixture(), undefined, undefined, { handoffProvider: 'desk' });
  assert.equal((await real.inject({ method: 'GET', url: '/v1/bots/b1' })).json().handoffMock, false);
});

test('채팅창용 봇 정보의 인트로에 첫 화면 안내 카드(guide)가 그대로 나간다', async () => {
  const { app, put } = await serve();
  const guide = { use: false, title: '이렇게 써 보세요', flow: '단계별로 조회해 드려요.', ask: '', resume: '' };
  await put({ ...fixture(), release: 8, intro: { ...fixture().intro, guide } }, SECRET, '/internal/bots/b1/releases/8');

  assert.deepEqual((await app.inject({ method: 'GET', url: '/v1/bots/b1' })).json().intro.guide, guide);
});

test('봇 목록에는 지금 릴리스에 흐름이 있는 봇만 나온다', async () => {
  const { app, put } = await serve();
  const empty = { ...fixture(), botId: 'b_empty', name: '빈 봇', flows: [] };
  await put(empty);

  const response = await app.inject({ method: 'GET', url: '/v1/bots' });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), [{ id: 'b1', name: '공유오피스 고객센터', channels: ['웹 채팅', '카카오톡'], public: true }]);
});

test('봇 목록은 관리자처럼 봇을 만든 차례로 놓고, 웹 채팅이 없는 사내 봇은 public 이 false 다', async () => {
  const { app, put } = await serve({ ...fixture(), botCreatedAt: '2026-11-02T00:00:00+09:00' });
  await put({ ...fixture(), botId: 'z_team', name: '사내 IT', channels: ['MS Teams'], botCreatedAt: '2026-11-01T00:00:00+09:00' });

  const list = (await app.inject({ method: 'GET', url: '/v1/bots' })).json() as { id: string; public: boolean }[];

  assert.deepEqual(list.map((b) => [b.id, b.public]), [['z_team', false], ['b1', true]]);
});

test('봇을 내리면 목록에서 빠지고 새 대화를 시작할 수 없다', async () => {
  const { app } = await serve();

  const removed = await app.inject({ method: 'DELETE', url: '/internal/bots/b1', headers: { 'x-internal-secret': SECRET } });
  const list = await app.inject({ method: 'GET', url: '/v1/bots' });
  const session = await app.inject({ method: 'POST', url: '/v1/bots/b1/sessions' });

  assert.deepEqual(removed.json(), { botId: 'b1', removed: true });
  assert.deepEqual(list.json(), []);
  assert.equal(session.statusCode, 404);
});

test('내부 API 로 가진 봇과 지금 릴리스를 알려 준다 — 흐름이 없는 봇도 빠뜨리지 않는다', async () => {
  const { app, put } = await serve();
  await put({ ...fixture(), botId: 'b2', name: '빈 봇', flows: [] });

  const listed = await app.inject({ method: 'GET', url: '/internal/bots', headers: { 'x-internal-secret': SECRET } });
  const refused = await app.inject({ method: 'GET', url: '/internal/bots' });

  assert.deepEqual(listed.json(), { bots: [{ id: 'b1', release: fixture().release }, { id: 'b2', release: fixture().release }] });
  assert.equal(refused.statusCode, 401);
});

test('없는 봇은 404 로 답한다', async () => {
  const { app } = await serve();

  const info = await app.inject({ method: 'GET', url: '/v1/bots/nobody' });
  const session = await app.inject({ method: 'POST', url: '/v1/bots/nobody/sessions' });

  assert.equal(info.statusCode, 404);
  assert.equal(session.statusCode, 404);
  assert.equal(session.json().message, '이 주소의 챗봇을 찾을 수 없어요.');
});

test('하던 대화는 시작할 때의 릴리스로 끝내고, 새 대화는 새 릴리스로 시작한다', async () => {
  const { app, put } = await serve();
  const before = await talk(app);

  const published = await put(withPrice(2, NEW_PRICE));
  const after = await talk(app);
  await before.say('요금이 얼마예요');
  await after.say('요금이 얼마예요');

  assert.deepEqual(published.json(), { botId: 'b1', release: 2, current: 2, serving: true, knowledge: { chunks: 18, embedded: 0 }, removed: { releases: 0, vectors: 0 } }, '같은 조각은 다시 임베딩하지 않는다');
  assert.equal(before.release, 1);
  assert.match(before.botTexts().at(-1)!, /^회의실은 1시간에 소회의실\(4인\) 2만 원/);
  assert.equal(after.release, 2);
  assert.equal(after.botTexts().at(-1), NEW_PRICE);
});

test('늦게 도착한 옛 릴리스는 받아 두지만 지금 것을 바꾸지 않는다', async () => {
  const { app, put } = await serve();
  await put(withPrice(3, NEW_PRICE));

  const late = await put(withPrice(2, '옛 요금 안내'));
  const current = await app.inject({ method: 'GET', url: '/internal/bots/b1/release', headers: { 'x-internal-secret': SECRET } });
  const t = await talk(app);
  await t.say('요금이 얼마예요');

  assert.deepEqual(late.json(), { botId: 'b1', release: 2, current: 3, serving: false, knowledge: { chunks: 18, embedded: 0 }, removed: { releases: 0, vectors: 0 } });
  assert.deepEqual(current.json(), { botId: 'b1', current: 3 });
  assert.equal(t.botTexts().at(-1), NEW_PRICE);
});

test('새 릴리스를 받을 때 옛 릴리스를 지운다 — 최신 몇 개와 하던 대화의 릴리스는 남긴다', async () => {
  const { app, put, store } = await serve(withPrice(1, '첫 요금'), undefined, undefined, { keepReleases: 2 });
  const old = await talk(app); // 1번 릴리스로 하던 대화
  await put(withPrice(2, '둘째 요금'));
  await put(withPrice(3, '셋째 요금'));

  const fourth = await put(withPrice(4, NEW_PRICE));

  assert.deepEqual(fourth.json().removed, { releases: 1, vectors: 0 }, '2번만 지웠다');
  assert.notEqual(await store.release('b1', 1), null, '하던 대화가 쓰는 1번은 남는다');
  assert.equal(await store.release('b1', 2), null);
  assert.notEqual(await store.release('b1', 3), null);
  await old.say('요금이 얼마예요');
  assert.equal(old.botTexts().at(-1), '첫 요금', '하던 대화는 끝까지 그 릴리스로 간다');
  const fresh = await talk(app);
  await fresh.say('요금이 얼마예요');
  assert.equal(fresh.botTexts().at(-1), NEW_PRICE);
});

test('릴리스 정리를 끄면(기본) 받은 릴리스를 모두 둔다', async () => {
  const { put, store } = await serve(withPrice(1, '첫 요금'));
  for (const release of [2, 3, 4, 5, 6, 7]) await put(withPrice(release, `요금 ${release}`));

  assert.notEqual(await store.release('b1', 1), null);
});

test('대화 기록: 고객이 말한 대화만 최근 순으로 주고, 지나간 길과 결과를 요약한다', async () => {
  const { app } = await serve();
  const internal = { 'x-internal-secret': SECRET };
  await talk(app); // 채팅창만 열고 아무 말도 하지 않은 대화
  const price = await talk(app);
  await price.say('요금이 얼마예요');
  const missed = await talk(app);
  await missed.say('오늘 점심 뭐 먹지?');
  const doc = await talk(app);
  await doc.say('취소 수수료 있어요?');
  const stopped = await talk(app);
  await stopped.say('예약 변경할게요'); // 회원 확인 폼에서 멈춤
  const finished = await talk(app);
  await finished.say('판교점 대회의실 예약할래요');
  await passMemberForm(finished);
  await passBookingForm(finished);

  const list = await app.inject({ method: 'GET', url: '/internal/bots/b1/sessions?limit=10', headers: internal });

  assert.equal(list.statusCode, 200);
  const sessions = list.json().sessions as { id: string; turns: number; firstText: string; path: string[]; outcome: string; channel: string; startedAt: string }[];
  const of = (id: string) => sessions.find((s) => s.id === id)!;
  assert.equal(sessions.length, 5, '아무 말도 하지 않은 대화는 빠진다');
  assert.ok(sessions.findIndex((s) => s.id === finished.id) < sessions.findIndex((s) => s.id === price.id), '최근에 바뀐 것이 앞에 온다');
  assert.deepEqual({ outcome: of(price.id).outcome, firstText: of(price.id).firstText, turns: of(price.id).turns, channel: of(price.id).channel }, { outcome: 'answered', firstText: '요금이 얼마예요', turns: 1, channel: '웹 채팅' });
  assert.equal(of(missed.id).outcome, 'missed');
  assert.deepEqual({ outcome: of(doc.id).outcome, path: of(doc.id).path }, { outcome: 'doc', path: ['문서로 답함'] });
  assert.deepEqual({ outcome: of(stopped.id).outcome, path: of(stopped.id).path }, { outcome: 'waiting', path: ['예약 변경'] });
  assert.deepEqual({ outcome: of(finished.id).outcome, path: of(finished.id).path }, { outcome: 'done', path: ['회의실 예약', '본인 확인'] });
  assert.match(of(price.id).startedAt, /^\d{4}-\d{2}-\d{2}T/);
});

test('대화 기록: 대화 하나의 메시지와 실행 기록을 주되, 변수와 가리지 않은 번호는 주지 않는다', async () => {
  const { app } = await serve();
  const internal = { 'x-internal-secret': SECRET };
  const t = await talk(app);
  await t.say('판교점 대회의실 예약할래요');
  await passMemberForm(t);
  await passBookingForm(t);

  const detail = await app.inject({ method: 'GET', url: `/internal/sessions/${t.id}`, headers: internal });
  const missing = await app.inject({ method: 'GET', url: '/internal/sessions/' + '0'.repeat(32), headers: internal });
  const unauthorized = await app.inject({ method: 'GET', url: `/internal/sessions/${t.id}` });

  assert.equal(detail.statusCode, 200);
  const body = detail.json();
  assert.deepEqual(Object.keys(body).sort(), ['botId', 'messages', 'summary', 'trace']);
  assert.equal(body.summary.outcome, 'done');
  assert.ok(body.messages.some((m: { type: string; text?: string }) => m.type === 'user' && m.text === '판교점 대회의실 예약할래요'));
  assert.ok(body.trace.some((line: { kind: string }) => line.kind === '모듈'));
  assert.doesNotMatch(detail.body, /01012345678/, '휴대폰 번호 원문은 없다');
  assert.equal(missing.statusCode, 404);
  assert.equal(unauthorized.statusCode, 401, '내부 비밀 없이는 볼 수 없다');
});

test('대화 통계: 최근 대화를 결과별로 세고, 못 알아들은 말을 가려서 많이 나온 순으로 모은다', async () => {
  // 키 없이 띄웠을 때와 같은 구성(낱말 검색 · 조각 옮기기)으로 본다
  const store = new MemoryStore();
  const { app } = await serve(fixture(), store, new KnowledgeService({ store, embedder: null, answerer: new ExtractiveAnswerer() }));
  const internal = { 'x-internal-secret': SECRET };
  await talk(app); // 아무 말도 하지 않은 대화는 세지 않는다
  for (const text of ['오늘 점심 뭐 먹지?', '오늘  점심 뭐 먹지?', '010-1234-5678 로 문자 좀 보내 줘']) {
    const t = await talk(app);
    await t.say(text);
  }
  const mixed = await talk(app);
  await mixed.say('근처 맛집 추천해 주세요'); // 못 알아듣고
  await mixed.say('요금이 얼마예요'); // 그다음에는 간편 답변으로 끝남
  const doc = await talk(app);
  await doc.say('취소 수수료 있어요?');

  const response = await app.inject({ method: 'GET', url: '/internal/bots/b1/sessions/stats?days=7', headers: internal });

  assert.equal(response.statusCode, 200);
  const stats = response.json();
  assert.deepEqual({ days: stats.days, total: stats.total, truncated: stats.truncated }, { days: 7, total: 5, truncated: false });
  assert.deepEqual(stats.byOutcome, { done: 0, doc: 1, answered: 1, waiting: 0, stopped: 0, missed: 3, limited: 0, handoff: 0 });
  assert.deepEqual(stats.missed.map((m: { text: string; count: number }) => [m.text, m.count]).slice(0, 1), [['오늘 점심 뭐 먹지?', 2]], '같은 말은 한 줄로 세고 많이 나온 것이 앞에 온다');
  const texts = stats.missed.map((m: { text: string }) => m.text);
  assert.ok(texts.includes('근처 맛집 추천해 주세요'), '나중에 다른 답을 받은 대화의 못 알아들은 말도 모은다');
  // 실행 기록이 저장 전에 가린 모양(F-4e)이라 그 모양 그대로 모인다. 예전 대화(원문이 남은 기록)는 「[휴대폰 번호]」로 가려 낸다
  assert.ok(texts.includes('010-****-5678 로 문자 좀 보내 줘'), texts.join(' / '));
  assert.doesNotMatch(response.body, /1234-5678/, '고객이 친 번호는 가려서 낸다');
  assert.ok(!texts.includes('취소 수수료 있어요?'), '문서로 답한 말은 못 알아들은 말이 아니다');
});

test('응답은 내용 종류를 짐작하지 말라고 알리고, 중간에 저장되지 않게 한다', async () => {
  const { app } = await serve();

  const bot = await app.inject({ method: 'GET', url: '/v1/bots/b1' });
  const started = await app.inject({ method: 'POST', url: '/v1/bots/b1/sessions' });
  const missing = await app.inject({ method: 'GET', url: '/v1/bots/none' });
  const health = await app.inject({ method: 'GET', url: '/health' });

  for (const [name, response] of Object.entries({ bot, started, missing, health })) {
    assert.equal(response.headers['x-content-type-options'], 'nosniff', name);
    assert.equal(response.headers['cache-control'], 'no-store', name);
  }
});

test('없는 대화에 입력을 보내면 404 로 답한다', async () => {
  const { app } = await serve();

  const response = await app.inject({ method: 'POST', url: '/v1/sessions/0123456789abcdef0123456789abcdef/input', payload: { type: 'text', text: '안녕하세요' } });

  assert.equal(response.statusCode, 404);
  assert.equal(response.json().message, '대화를 찾을 수 없어요. 새로 시작해 주세요.');
});

test('모양이 틀린 입력은 422 와 이유를 돌려준다', async () => {
  const { app } = await serve();
  const t = await talk(app);

  const unknown = await app.inject({ method: 'POST', url: `/v1/sessions/${t.id}/input`, payload: { type: 'shout' } });
  const noText = await app.inject({ method: 'POST', url: `/v1/sessions/${t.id}/input`, payload: { type: 'text' } });

  assert.equal(unknown.statusCode, 422);
  assert.deepEqual(unknown.json().errors, ['type 은 text · choice · form · form_step · form_exit · form_options · form_address · send_code · check_code · pick · form_pick · idv_start · idv_status 중 하나여야 합니다.']);
  assert.deepEqual(noText.json().errors, ['text 에 보낼 말을 넣어 주세요.']);
});

test('깨진 JSON · 빈 본문 · 없는 주소에도 사람이 읽을 문장으로 답한다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  const post = (payload: string) => app.inject({ method: 'POST', url: `/v1/sessions/${t.id}/input`, headers: { 'content-type': 'application/json' }, payload });

  const broken = await post('{bad');
  const empty = await post('');
  const nowhere = await app.inject({ method: 'GET', url: '/nope' });

  assert.equal(broken.statusCode, 400);
  assert.deepEqual(broken.json(), { message: '요청 본문이 올바른 JSON 이 아닙니다.' });
  assert.equal(empty.statusCode, 400);
  assert.deepEqual(empty.json(), { message: '요청 본문이 비어 있습니다.' });
  assert.equal(nowhere.statusCode, 404);
  assert.deepEqual(nowhere.json(), { message: '없는 주소입니다.' });
});

test('지금 받을 수 없는 입력은 409 로 거절하고 대화를 바꾸지 않는다', async () => {
  const { app, store } = await serve();
  const t = await talk(app);

  const choice = await app.inject({ method: 'POST', url: `/v1/sessions/${t.id}/input`, payload: { type: 'choice', label: '네, 맞아요' } });
  const form = await app.inject({ method: 'POST', url: `/v1/sessions/${t.id}/input`, payload: { type: 'form', values: {} } });

  assert.equal(choice.statusCode, 409);
  assert.equal(choice.json().message, '지금은 고를 보기가 없습니다.');
  assert.equal(form.statusCode, 409);
  assert.equal(form.json().message, '지금은 입력 폼을 기다리고 있지 않습니다.');
  assert.deepEqual((await store.session(t.id))!.state.msgs, []);
});

test('보기에 없는 것을 고르면 409 로 거절한다', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('시간 좀 바꿀 수 있을까요');

  const response = await app.inject({ method: 'POST', url: `/v1/sessions/${t.id}/input`, payload: { type: 'choice', label: '글쎄요' } });

  assert.equal(response.statusCode, 409);
  assert.equal(response.json().message, '「글쎄요」는 지금 보기에 없습니다.');
});
