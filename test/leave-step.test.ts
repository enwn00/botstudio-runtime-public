// 목록 · 선택 대기 중 그만두는 말(고칠목록 E-5) — 폼과 같은 말(「아니요 · 그만 · 처음으로」)을 받아,
// 나가는 보기가 있으면 그 보기로, 없으면 하던 단계를 멈추고 [처음으로] 안내. 물음꼴 · 보기와 맞는 말은 지금처럼.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, serve, talk } from './helpers.ts';
import { exitAnswer, leaveAnswer } from '../src/engine/pick.ts';
import type { Snapshot } from '../src/snapshot.ts';

const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
const msg = (id: string, text: string) => ({ id, type: 'message', title: id, cfg: { text } });
const STOPPED = '진행하던 단계를 멈췄어요. 다른 문의를 말씀해 주시거나, 처음부터 하시려면 [처음으로]를 눌러 주세요.';

function bot(step: Record<string, unknown>, ports: string[]): Snapshot {
  const snap = fixture();
  const welcome = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: {
      nodes: [{ id: 'w0', type: 'start', title: '대화 시작', cfg: {} }, { id: 'w1', title: '고르기', ...step }, ...ports.map((p, i) => msg(`m${i}`, `「${p}」로 갔어요`)), { id: 'w9', type: 'end', title: '끝', cfg: { text: '' } }],
      edges: [e('a0', 'w0', '다음', 'w1'), ...ports.flatMap((p, i) => [e(`p${i}`, 'w1', p, `m${i}`), e(`q${i}`, `m${i}`, '다음', 'w9')])],
    },
  };
  return { ...snap, intro: { ...snap.intro, use: false }, flows: [welcome, ...snap.flows.filter((f) => f.kind === '폴백' || f.kind === '상담사')] } as unknown as Snapshot;
}
const choice = (labels: string[]) => bot({ type: 'choice', cfg: { text: '어떻게 할까요?', options: labels.map((label) => ({ label })) } }, labels);
const list = () => bot({ type: 'list', cfg: { from: 'manual', fields: [{ key: 'name', label: '지점', type: 'text' }], rows: [{ name: '강남점' }, { name: '판교점' }], title: '지점을 골라 주세요', pick: 'next' } }, ['고름', '다음']);

test('그만두는 말 — 짧은 거절 · 그만 · 처음으로는 받고, 물음꼴 · 긴 말은 받지 않는다', () => {
  for (const t of ['그만할게요', '아니요', '아뇨', '처음으로', '처음으로 갈래요', '그냥 처음부터요', '취소할게요']) assert.ok(leaveAnswer(t), t);
  for (const t of ['처음으로 가면 뭐가 돼요?', '그만두면 어떻게 돼요', '강남점', '아니 그게 아니라 판교점 위치를 알려 달라고요']) assert.ok(!leaveAnswer(t), t);
});

test('선택 대기 — 나가는 보기가 없으면 하던 단계를 멈추고 [처음으로] 안내', async () => {
  for (const said of ['그만할게요', '처음으로', '아니요']) {
    const { app } = await serve(choice(['예약', '변경']));
    const t = await talk(app);
    assert.equal(t.view().wait?.type, 'choice');
    await t.say(said);
    assert.equal(t.view().wait, null, said);
    assert.equal(t.botTexts().at(-1), STOPPED, said);
  }
});

test('선택 대기 — 나가는 보기(그만 · 처음으로 · 아니오)가 있으면 그 보기로 간다', async () => {
  for (const [labels, said, to] of [[['예약', '그만하기'], '그만할게요', '그만하기'], [['예약', '처음으로'], '처음으로 갈래요', '처음으로'], [['네', '아니오'], '아니요', '아니오']] as const) {
    const { app } = await serve(choice([...labels]));
    const t = await talk(app);
    await t.say(said);
    assert.ok(t.botTexts().includes(`「${to}」로 갔어요`), `${said} → ${JSON.stringify(t.botTexts())}`);
  }
});

test('선택 대기 — 물음꼴 · 보기와 맞는 말은 지금처럼', async () => {
  const { app } = await serve(choice(['예약', '변경']));
  const t = await talk(app);
  await t.say('예약');
  assert.ok(t.botTexts().includes('「예약」로 갔어요'));
  const q = await talk(app);
  await q.say('그만두면 어떻게 돼요?');
  assert.ok(!q.botTexts().includes(STOPPED), '물음은 멈추지 않는다');
});

test('목록 대기 — 그만두는 말은 하던 단계를 멈추고 [처음으로] 안내, 항목 이름은 그대로 고른다', async () => {
  const { app } = await serve(list());
  const t = await talk(app);
  assert.equal(t.view().wait?.type, 'list');
  await t.say('그만할게요');
  assert.equal(t.view().wait, null);
  assert.equal(t.botTexts().at(-1), STOPPED);
  const list2 = t.view().messages.find((m) => m.type === 'list') as { done?: boolean } | undefined;
  assert.ok(list2?.done, '목록 말풍선은 닫힌다');
  const p = await talk(app);
  await p.say('판교점');
  assert.ok(p.botTexts().some((x) => x.includes('갔어요')), JSON.stringify(p.botTexts()));
});

test('선택 대기 — 그만두는 말과 같은 낱말이 든 보기가 하나면 그 보기로 간다(G-2)', async () => {
  for (const said of ['취소할게요', '취소해 주세요']) {
    const { app } = await serve(choice(['주문 취소하기', '그대로 둘게요']));
    const t = await talk(app);
    await t.say(said);
    assert.ok(t.botTexts().includes('「주문 취소하기」로 갔어요'), `${said} → ${JSON.stringify(t.botTexts())}`);
  }
  // 같은 낱말이 든 보기가 여럿이면 지금처럼 멈춘다
  const { app } = await serve(choice(['주문 취소하기', '예약 취소하기']));
  const t = await talk(app);
  await t.say('취소할게요');
  assert.equal(t.botTexts().at(-1), STOPPED);
});

test('선택 대기 — 대답 표시가 없어도 여기까지 · 끝내기 꼴의 보기는 나가는 보기(G-3)', async () => {
  for (const [labels, said, to] of [[['상담 신청', '조건 바꾸기', '여기까지'], '그만할게요', '여기까지'], [['다시 보기', '끝내기'], '아니요', '끝내기'], [['예약', '오늘은 여기까지만'], '그만할게요', '오늘은 여기까지만']] as const) {
    const { app } = await serve(choice([...labels]));
    const t = await talk(app);
    await t.say(said);
    assert.ok(t.botTexts().includes(`「${to}」로 갔어요`), `${said} → ${JSON.stringify(t.botTexts())}`);
  }
});

/** 모듈 안의 목록 — 시작 인사가 모듈을 부르고, 모듈이 봇 변수(rp_ask)를 넣은 뒤 목록에서 기다린다. leaveExit · 「그만둠」 연결은 고를 수 있다 */
function moduleList(leaveExit: boolean, edge: boolean): Snapshot {
  const snap = fixture();
  const rows = [{ name: '강남점' }, { name: '판교점' }];
  const mod = {
    id: 'f_mod', name: '지점 고르기', kind: '모듈', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'd0', type: 'start', title: '시작', cfg: {} },
        { id: 'd1', type: 'set', title: '묻는 중', cfg: { key: 'rp_ask', value: '1' } },
        { id: 'd2', type: 'list', title: '지점', cfg: { from: 'manual', fields: [{ key: 'name', label: '지점', type: 'text' }], rows, layout: 'vertical', cols: 2, max: 0, html: '<b>{name}</b>', css: '', title: '지점을 골라 주세요', pick: 'next', ...(leaveExit ? { leaveExit: true } : {}) } },
        msg('d3', '골랐어요'), msg('d4', '그만두셨어요. 묻던 것을 비울게요'),
        { id: 'd8', type: 'end', title: '완료', cfg: { result: '완료' } },
      ],
      edges: [e('b0', 'd0', '다음', 'd1'), e('b1', 'd1', '다음', 'd2'), e('b2', 'd2', '고름', 'd3'), e('b3', 'd3', '다음', 'd8'), ...(edge ? [e('b4', 'd2', '그만둠', 'd4'), e('b5', 'd4', '다음', 'd8')] : [])],
    },
  };
  const welcome = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: {
      nodes: [{ id: 'w0', type: 'start', title: '대화 시작', cfg: {} }, { id: 'w1', type: 'module', title: '지점 모듈', cfg: { module: 'f_mod' } }, msg('w2', '모듈에서 돌아왔어요'), { id: 'w9', type: 'end', title: '끝', cfg: { text: '' } }],
      edges: [e('a0', 'w0', '다음', 'w1'), e('a1', 'w1', '완료', 'w2'), e('a2', 'w2', '다음', 'w9')],
    },
  };
  return { ...snap, intro: { ...snap.intro, use: false }, flows: [welcome, mod, ...snap.flows.filter((f) => f.kind === '폴백' || f.kind === '상담사')] } as unknown as Snapshot;
}

test('목록 대기에서 멈추면 엔진의 대기 · 되묻기 · 모듈 자리 · 시작한 말을 모두 비우고, 봇 변수는 그대로 둔다(E-5b ①)', async () => {
  const { app, store } = await serve(moduleList(false, false));
  const t = await talk(app);
  const before = (await store.session(t.id))!.state;
  assert.equal(before.wait?.type, 'list');
  assert.equal(before.stack.length, 1, '모듈 안에서 기다린다');
  assert.ok(before.at, '기다리는 목록 노드가 지금 노드');
  await t.say('그만할게요');
  const s = (await store.session(t.id))!.state;
  assert.equal(t.botTexts().at(-1), STOPPED);
  assert.equal(s.wait, null);
  assert.deepEqual(s.stack, []);
  assert.equal(s.from, undefined);
  assert.equal(s.opener, undefined);
  assert.equal(s.at, null, '멈춘 노드를 디버그 「지금 노드」로 남기지 않는다(H-d)');
  const m = s.msgs.find((x) => x.who === 'list');
  assert.ok(m?.done && m.abandoned, '목록 말풍선은 닫힌다');
  assert.equal(s.vars.rp_ask, '1', '봇 변수는 엔진이 지우지 않는다(결정기록 2026-12-08)');
  assert.equal(s.trace.filter((x) => x.kind === '중단').at(-1)?.text, '그만두는 말로 멈춤', '실행 기록에는 실제 까닭(H-a)');
  // 멈춘 뒤 닫힌 목록의 항목 이름은 고르지 않는다
  await t.say('판교점');
  assert.ok(!t.botTexts().includes('골랐어요'), JSON.stringify(t.botTexts()));
});

test('목록 대기 — 「그만둘 때」 출구를 두면 그만두는 말로 그 출구에 가고, 모듈 안에서 이어 간다(E-5b ②)', async () => {
  const { app, store } = await serve(moduleList(true, true));
  const t = await talk(app);
  await t.say('그만할게요');
  const texts = t.botTexts();
  assert.ok(texts.includes('그만두셨어요. 묻던 것을 비울게요'), JSON.stringify(texts));
  assert.ok(texts.includes('모듈에서 돌아왔어요'), '모듈 자리는 그대로라 부른 흐름으로 돌아간다');
  assert.ok(!texts.includes(STOPPED));
  const s = (await store.session(t.id))!.state;
  const m = s.msgs.find((x) => x.who === 'list');
  assert.ok(m?.done, '목록 말풍선은 닫힌다');
  // 항목과 같은 낱말이 든 그만두는 말 · 물음꼴은 지금처럼
  const q = await talk(app);
  await q.say('그만두면 어떻게 돼요?');
  assert.ok(!q.botTexts().includes('그만두셨어요. 묻던 것을 비울게요'), '물음은 출구로 가지 않는다');
});

test('목록 대기 — 출구를 켰어도 잇지 않았거나, 켜지 않았으면 지금처럼 멈춤 안내(E-5b ② 하위 호환)', async () => {
  for (const [on, edge] of [[true, false], [false, false]] as const) {
    const { app } = await serve(moduleList(on, edge));
    const t = await talk(app);
    await t.say('그만할게요');
    assert.equal(t.botTexts().at(-1), STOPPED, `leaveExit=${on}`);
  }
});

test('그만두는 말 — 짧은 말머리(아니요 · 음 · 그냥) 뒤의 그만두는 말도 받고, 물음꼴 · 다른 말은 받지 않는다(E-5c)', async () => {
  for (const t of ['아니요 그만할게요', '아뇨 취소할게요', '음 그만할래요', '네 그만할게요', '아니요 처음으로요']) assert.ok(leaveAnswer(t), t);
  for (const t of ['아니요 그만할게요?', '아니요 그만두면 어떻게 되나요', '아니요 환불이요', '음 판교점이요']) assert.ok(!leaveAnswer(t), t);
  assert.ok(exitAnswer('아니요 그만할게요'), '폼의 나가기도 같은 말을 받는다');
  assert.ok(!exitAnswer('아니요'), '폼에서 「아니요」만으로는 나가지 않는다(지금처럼)');
  const { app } = await serve(list());
  const t = await talk(app);
  await t.say('아니요 그만할게요');
  assert.equal(t.view().wait, null);
  assert.equal(t.botTexts().at(-1), STOPPED);
});
