// F-4e — 다음 턴에 다시 쓰는 말(되묻기 대기 · 시나리오를 시작한 말), 실행 기록, 값 설정 노드가 넣은 변수에 남던
// 휴대폰 번호 · 사업자등록번호 · 이메일 원문을 저장 전에 가린다. 「네」 뒤 슬롯 값은 전과 같다(가린 값)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture, serve, talk } from './helpers.ts';
import type { Snapshot } from '../src/snapshot.ts';

const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });

test('되묻기 대기 말 · 실행 기록은 가려 저장하고, 「네」 뒤 슬롯은 전과 같은 가린 값으로 채운다(F-4e)', async () => {
  const snap = fixture();
  // 흐름 없이 답만 있는 인텐트 — 같은 말이 되묻기 구간에 든다(refuse-intent 시험과 같은 모양)
  snap.intents = snap.intents.map((it) => (it.name === '예약 변경' ? { ...it, name: '답하지 않는 말', answer: '그 내용은 안내해 드릴 수 없어요.', slots: [...it.slots, { name: 'tel', entity: 'sys.phone' }] } : it));
  (snap as unknown as { knowledge: unknown }).knowledge = { docs: [], chunks: [] }; // 문서 답으로 빠지지 않게
  const { app, store } = await serve(snap);
  const t = await talk(app);
  await t.say('시간 좀 바꿀 수 있을까요 010-1234-5678');
  let state = (await store.session(t.id))!.state;
  assert.equal(state.wait?.type, 'confirm', t.raw());
  assert.ok(!JSON.stringify(state).includes('1234-5678'), JSON.stringify(state.wait));
  await t.say('네');
  state = (await store.session(t.id))!.state;
  assert.equal(state.vars.tel, '010-****-5678', JSON.stringify(state.vars));
  assert.ok(!JSON.stringify(state).includes('1234-5678'));
});

test('값 설정 노드가 마지막 말을 옮긴 변수도 가려 저장하고, 같은 턴 메시지는 그 값을 쓴다(F-4e)', async () => {
  const snap = fixture() as unknown as { flows: unknown[]; intents: unknown[]; intro: { use: boolean } };
  snap.flows = [...(snap.flows as { kind: string }[]).filter((f) => f.kind === '폴백'), {
    id: 'f_memo', name: '문의 남기기', kind: '일반', active: true, ver: 1,
    graph: {
      nodes: [{ id: 'm0', type: 'start', title: '시작', cfg: { intent: '문의 남기기' } }, { id: 'm1', type: 'set', title: '처음 한 말 남기기', cfg: { key: 'memo', value: '{sys_utterance}' } },
        { id: 'm2', type: 'choice', title: '확인', cfg: { text: '남길까요?', options: [{ label: '네' }] } }, { id: 'm9', type: 'end', title: '끝', cfg: { text: '' } }],
      edges: [e('a1', 'm0', '다음', 'm1'), e('a2', 'm1', '다음', 'm2'), e('a3', 'm2', '네', 'm9')],
    },
  }];
  snap.intents = [{ name: '문의 남기기', examples: ['문의 남기기', '문의 남길게요'], slots: [], answer: '' }];
  snap.intro = { ...snap.intro, use: false };
  const { app, store } = await serve(snap as unknown as Snapshot);
  const t = await talk(app);
  await t.say('문의 남길게요 010-1234-5678');
  const state = (await store.session(t.id))!.state;
  assert.equal(state.vars.memo, '문의 남길게요 010-****-5678', JSON.stringify(state.vars));
  assert.equal(state.opener?.text, '문의 남길게요 010-****-5678', '시나리오를 시작한 말도 가려 저장한다');
  assert.ok(!JSON.stringify(state).includes('1234-5678'), JSON.stringify(state.trace.slice(-4)));
});

// F-4g — 같은 턴의 봇 말풍선이 마지막 말(또는 그것을 옮긴 변수)을 보여 줘도 저장 · 응답되는 글에는 가린 모양만 남는다
const echoBot = (): Snapshot => {
  const snap = fixture() as unknown as { flows: unknown[]; intents: unknown[]; intro: { use: boolean } };
  snap.flows = [...(snap.flows as { kind: string }[]).filter((f) => f.kind === '폴백'), {
    id: 'f_memo', name: '문의 남기기', kind: '일반', active: true, ver: 1,
    graph: {
      nodes: [{ id: 'm0', type: 'start', title: '시작', cfg: { intent: '문의 남기기' } }, { id: 'm1', type: 'set', title: '처음 한 말 남기기', cfg: { key: 'memo', value: '{sys_utterance}' } },
        { id: 'm2', type: 'message', title: '되짚기', cfg: { text: '말씀하신 내용: {sys_utterance}' } }, { id: 'm3', type: 'message', title: '옮긴 값', cfg: { text: '남긴 메모: {memo} · 급하면 010-9999-0000, help@botstudio.test 로 연락 주세요.' } },
        { id: 'm4', type: 'choice', title: '확인', cfg: { text: '「{memo}」 남길까요?', options: [{ label: '네' }] } }, { id: 'm9', type: 'end', title: '끝', cfg: { text: '' } }],
      edges: [e('a1', 'm0', '다음', 'm1'), e('a2', 'm1', '다음', 'm2'), e('a3', 'm2', '다음', 'm3'), e('a4', 'm3', '다음', 'm4'), e('a5', 'm4', '네', 'm9')],
    },
  }];
  snap.intents = [{ name: '문의 남기기', examples: ['문의 남기기', '문의 남길게요'], slots: [], answer: '' }];
  snap.intro = { ...snap.intro, use: false };
  return snap as unknown as Snapshot;
};

test('봇 말풍선이 마지막 말 · 옮긴 변수를 보여 줘도 고객이 말한 번호 · 메일 · 사업자번호는 가려 저장 · 응답한다 — 봇 글의 연락처는 그대로(F-4g)', async () => {
  const { app, store } = await serve(echoBot());
  const t = await talk(app);
  await t.say('문의 남길게요 010-1234-5678 a.b@example.test 123-45-67890');
  const texts = t.botTexts();
  assert.ok(texts.some((x) => x.startsWith('말씀하신 내용: 문의 남길게요 010-****-5678')), t.raw());
  assert.ok(texts.some((x) => x.startsWith('남긴 메모: 문의 남길게요 010-****-5678') && x.endsWith('급하면 010-9999-0000, help@botstudio.test 로 연락 주세요.')), t.raw());
  assert.ok(texts.some((x) => x.startsWith('「문의 남길게요 010-****-5678')), t.raw());
  const shown = JSON.stringify(t.view().messages), saved = JSON.stringify((await store.session(t.id))!.state);
  for (const raw of ['1234-5678', 'a.b@example', '123-45-67890']) assert.ok(!shown.includes(raw) && !saved.includes(raw), `${raw} 원문이 남음: ${shown.slice(0, 600)}`);
});

test('번호가 없는 말을 보여 주는 봇 말풍선은 그대로다(F-4g)', async () => {
  const { app } = await serve(echoBot());
  const t = await talk(app);
  await t.say('문의 남길게요 부탁드려요');
  assert.ok(t.botTexts().includes('말씀하신 내용: 문의 남길게요 부탁드려요'), t.raw());
  assert.ok(t.botTexts().includes('남긴 메모: 문의 남길게요 부탁드려요 · 급하면 010-9999-0000, help@botstudio.test 로 연락 주세요.'), t.raw());
});

// F-4f — 개인 정보만 든 말은 문서로 답하지 않고 할 일을 묻는다. 내용이 있는 말 · 기다리는 단계 · 확신으로 시작하는 시나리오는 지금처럼
test('개인 정보만 든 말 — 문서 답 대신 할 일을 묻고, 내용 낱말이 있으면 지금처럼 나눈다(F-4f)', async () => {
  const { app } = await serve();
  const t = await talk(app);
  await t.say('제 번호는 010-1234-5678 이에요');
  const last = t.view().messages.at(-1) as { type: string; text: string; source?: string };
  assert.equal(last.text, '말씀하신 번호로 무엇을 도와드릴까요? 하실 일을 함께 말씀해 주세요.', t.raw());
  assert.equal(last.source, undefined, '문서 근거를 붙이지 않는다');
  await t.say('a.b@example.test');
  assert.equal(t.botTexts().at(-1), '말씀하신 이메일로 무엇을 도와드릴까요? 하실 일을 함께 말씀해 주세요.');
  await t.say('010-1234-5678 예약 변경하고 싶어요');
  assert.ok(!t.botTexts().at(-1)!.startsWith('말씀하신 번호로'), t.raw());
});

test('개인 정보만 든 말 — 그 말로 확신 시작하는 시나리오가 있으면 지금처럼 시작한다(F-4f)', async () => {
  const snap = fixture();
  snap.intents = snap.intents.map((it) => (it.name === '예약 변경' ? { ...it, examples: [...it.examples, '제 번호는 010-0000-0000 이에요'], slots: [...it.slots, { name: 'tel', entity: 'sys.phone' }] } : it));
  const { app, store } = await serve(snap);
  const t = await talk(app);
  await t.say('제 번호는 010-1234-5678 이에요');
  assert.ok(!t.botTexts().some((x) => x.startsWith('말씀하신 번호로')), t.raw());
  assert.equal((await store.session(t.id))!.state.vars.tel, '010-****-5678');
});
