// 거절 · 범위 밖 인텐트(고칠목록 E-2) — 거절 표시가 있고 흐름 없이 간편 답변만 있으면 확신이 낮아도 되묻지 않고 거절 답을 바로 준다.
// 표시가 없는 옛 봇은 지금처럼 「혹시 ○○을 도와드릴까요?」로 되묻는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture, serve, talk } from './helpers.ts';
import { snapshotErrors, toBot, type Snapshot } from '../src/snapshot.ts';

const REFUSE = '그 내용은 안내해 드릴 수 없어요.';
/** 「예약 변경」 인텐트를 흐름 없이 답만 있는 「답하지 않는 말」로 바꾼 봇 — 같은 말이 되묻기 구간에 든다 */
function bot(refuse: boolean | undefined): Snapshot {
  const snap = fixture();
  snap.intents = snap.intents.map((it) => (it.name === '예약 변경' ? { ...it, name: '답하지 않는 말', answer: REFUSE, ...(refuse === undefined ? {} : { refuse }) } : it));
  return snap;
}

test('거절 표시 인텐트는 되묻기 구간이어도 거절 답을 바로 준다', async () => {
  const { app } = await serve(bot(true));
  const t = await talk(app);
  const v = await t.say('시간 좀 바꿀 수 있을까요');
  assert.equal(t.botTexts().at(-1), REFUSE, t.raw());
  assert.ok(!t.botTexts().some((x) => x.startsWith('혹시 「')));
  assert.equal(v.wait, null);
});

test('실행 기록 — 나누기 줄(되묻기 구간) 다음에 거절 바로 답 줄(H-b)', async () => {
  const { app, store } = await serve(bot(true));
  const t = await talk(app);
  await t.say('시간 좀 바꿀 수 있을까요');
  const lines = (await store.session(t.id))!.state.trace.filter((x) => x.kind === '나누기').map((x) => x.text);
  const split = lines.findIndex((x) => x.includes('되묻기 구간')), refused = lines.findIndex((x) => x.startsWith('거절 인텐트'));
  assert.ok(split >= 0 && refused === split + 1, JSON.stringify(lines));
});

test('거절 표시가 없으면(옛 봇) 지금처럼 되묻는다', async () => {
  for (const refuse of [undefined, false]) {
    const { app } = await serve(bot(refuse));
    const t = await talk(app);
    await t.say('시간 좀 바꿀 수 있을까요');
    assert.equal(t.botTexts().at(-1), '혹시 「답하지 않는 말」을 도와드릴까요?', String(refuse));
  }
});

test('refuse 가 참 · 거짓이 아니면 스냅샷 검사에서 막고, 봇으로 옮길 때 참일 때만 싣는다', () => {
  const snap = bot(true);
  const at = snap.intents.findIndex((it) => it.name === '답하지 않는 말');
  assert.deepEqual(snapshotErrors(snap), []);
  assert.equal(toBot(snap).intents[at].refuse, true);
  assert.equal('refuse' in toBot(bot(false)).intents[at], false);
  (snap.intents[at] as { refuse?: unknown }).refuse = 'yes';
  assert.deepEqual(snapshotErrors(snap), [`intents[${at}].refuse 는 참 · 거짓이어야 합니다.`]);
});

// 시드 b1 의 거절 인텐트(H-e) — 화면에서 되묻기 구간 줄 순서를 다시 볼 수 있게 시드에 둔 것과 같은 인텐트 · 같은 말
const SEED_REFUSE = { name: '법률 · 세무 상담', examples: ['법률 상담 받고 싶어요', '세무 상담 해 주세요', '계약서 법률 검토해 주세요', '세금 신고 대신 해 주세요', '변호사 연결해 주세요'], slots: [], answer: '법률 · 세무 상담은 도와드리기 어려워요. 입주 · 예약 문의라면 말씀해 주세요.', refuse: true };
test('시드 거절 인텐트 — 「세무 문의요」는 되묻기 구간에 들고, 나누기 줄 다음에 거절 줄이 온다(H-e)', async () => {
  const snap = fixture();
  snap.intents = [...snap.intents, SEED_REFUSE];
  const { app, store } = await serve(snap);
  const t = await talk(app);
  await t.say('세무 문의요');
  assert.equal(t.botTexts().at(-1), SEED_REFUSE.answer, t.raw());
  const lines = (await store.session(t.id))!.state.trace.filter((x) => x.kind === '나누기').map((x) => x.text);
  assert.deepEqual(lines.slice(-2), ['「세무 문의요」 → 인텐트 · 법률 · 세무 상담 (0.50 · 되묻기 구간)', '거절 인텐트 #법률 · 세무 상담 · 되묻지 않고 바로 답함'], JSON.stringify(lines));
});
