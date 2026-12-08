// 입력 폼의 바탕 — 설정을 한 모양으로 읽기(옛 그래프 그대로), 저장 · 공개 규칙(설계 서비스 FormRules.php 와 같은 문장), 보이는 조건을 화면과 서버가 같은 함수로,
// 폼 밖 변수를 보는 조건은 서버가 판정해 보냄(fixed), 낸 값의 상한.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { evalRow, visibleOf } from '../src/engine/cond.ts';
import { FORM_FIELD_TYPES, FORM_LIMITS, formCfgErrors, formPublishErrors, formSpec, stepOfKeys } from '../src/engine/form.ts';
import { FIELD_TYPES } from '../src/engine/catalog.ts';
import { parseInput } from '../src/app.ts';
import type { Snapshot } from '../src/snapshot.ts';
import type { ViewMessage } from '../src/conversation.ts';
import { SECRET, fixture, serve, talk } from './helpers.ts';
import { MASK_AGAIN_TEXT } from '../src/engine/engine.ts';

const T = '「회원 확인」';
const field = (over: Record<string, unknown>) => ({ key: 'name', label: '이름', type: 'text', required: true, visible: null, ...over });

test('옛 설정을 그대로 읽는다 — 보기는 글자 배열, 보이는 조건은 값 하나, 모양이 틀린 칸은 빈 값', () => {
  const spec = formSpec({ title: '회원 확인', fields: [
    { key: 'member_type', label: '회원 유형', type: 'radio', required: true, options: ['개인', '법인'], visible: null },
    { key: 'biz', label: '사업자번호', type: 'bizno', visible: { target: 'member_type', op: 'eq', value: '법인' } },
    'garbage', { key: 3, label: null, type: 'text', options: 'x' },
  ] });
  assert.equal(spec.fields.length, 3);
  assert.deepEqual(spec.fields[0].choices, [{ value: '개인', label: '개인' }, { value: '법인', label: '법인' }]);
  assert.equal(spec.fields[0].labeled, false, '옛 보기는 {key}_label 변수를 만들지 않는다');
  assert.deepEqual(spec.fields[1].visible, { target: 'member_type', op: 'eq', value: '법인' });
  assert.equal(spec.fields[1].required, false);
  assert.deepEqual([spec.fields[2].key, spec.fields[2].label, spec.fields[2].choices], ['3', '', []]);
  assert.deepEqual([spec.fields[1].maxLength, spec.fields[1].range, spec.fields[1].verify, spec.echo], [500, 'future', { tries: 3, ttlMin: 3, resendSec: 0 }, true], '새 칸이 없으면 지금까지의 동작');
  assert.deepEqual(Object.keys(FIELD_TYPES).sort(), [...FORM_FIELD_TYPES].sort(), '화면의 유형 이름표와 같은 목록');
});

test('저장 규칙 — 지금 문제 탭의 문장 그대로에, 이름(sys_) · 파생 이름 겹침 · 종류 · 보기 겹침 · 인증 하나 · 상한을 더한다', () => {
  const has = (cfg: Record<string, unknown>, part: string) => formCfgErrors(cfg, T).some((e) => e.includes(part));
  assert.ok(has({ fields: [field({ key: 'Name' })] }, '「이름」의 저장 이름은 영문 소문자·숫자·밑줄만 쓸 수 있습니다'));
  assert.ok(has({ fields: [field({}), field({ label: '이름 2' })] }, '의 저장 이름 「name」가 겹칩니다'));
  assert.ok(has({ fields: [field({ key: 'phone', type: 'phone_verify' }), field({ key: 'phone_verified' })] }, '「phone_verified」가 겹칩니다'), '인증이 만드는 변수와도 겹치면 안 된다');
  assert.ok(has({ fields: [field({ key: 'sys_name' })] }, 'sys_ 로 시작할 수 없습니다'));
  assert.ok(has({ fields: [field({ type: 'signature' })] }, '종류 「signature」를 알 수 없습니다'));
  assert.ok(has({ fields: [field({ type: 'radio', options: ['A', 'A'] })] }, '보기 「A」가 겹칩니다'));
  assert.ok(has({ fields: [field({ visible: { target: 'later', op: 'eq', value: 'x' } }), field({ key: 'later', label: '뒤' })] }, '보이는 조건은 앞 항목만'));
  assert.ok(has({ fields: [field({ key: 'p1', type: 'phone_verify' }), field({ key: 'p2', type: 'phone_verify' })] }, '휴대폰 인증 항목은 하나만'));
  assert.ok(has({ fields: Array.from({ length: 31 }, (_, i) => field({ key: `f${i}` })) }, `${FORM_LIMITS.fields}개까지`));
  assert.ok(has({ fields: [field({ type: 'select', options: Array.from({ length: 101 }, (_, i) => `보기${i}`) })] }, '보기는 100개까지'));
  assert.ok(has({ fields: 'x' }, '모양이 맞지 않습니다'));
  assert.deepEqual(formCfgErrors({ fields: [field({ visible: { target: 'member_kind', op: 'eq', value: '법인' } })] }, T), [], '폼 밖 변수를 보는 조건은 된다');
  assert.deepEqual(formCfgErrors({ fields: [] }, T), [], '만드는 중인 빈 폼은 저장할 수 있다');
  assert.deepEqual(formPublishErrors({ fields: [] }, T), [`${T}에 입력 항목이 없습니다`]);
  assert.deepEqual(formPublishErrors({ fields: [field({ type: 'radio', options: [] })] }, T), [`${T} 「이름」에 보기가 없습니다`]);
});

test('처음 데이터의 폼은 모두 저장 · 공개 규칙을 통과한다', () => {
  const forms = fixture().flows.flatMap((f) => f.graph.nodes.filter((n) => n.type === 'form').map((n) => ({ n, T: `「${n.title}」` })));
  assert.ok(forms.length >= 3);
  for (const { n, T: name } of forms) assert.deepEqual([...formCfgErrors(n.cfg, name), ...formPublishErrors(n.cfg, name)], [], name);
});

test('보이는 조건 — 화면과 서버가 같은 함수(조건 분기와 같은 판정): 폼 값이 대화 변수보다 앞서고, 서버가 판정한 값(fixed)이 있으면 그것', () => {
  const f = { key: 'biz', visible: { target: 'member_type', op: 'eq', value: '법인' } };
  assert.equal(visibleOf(f, { member_type: '법인' }), true);
  assert.equal(visibleOf(f, { member_type: '개인' }, { member_type: '법인' }), false, '폼 값이 앞선다');
  assert.equal(visibleOf(f, {}, { member_type: '법인' }), true, '폼에 없으면 대화 변수');
  assert.equal(visibleOf(f, { member_type: '개인' }, {}, { biz: true }), true, '서버가 판정한 값');
  assert.equal(visibleOf({ key: 'n', visible: { target: 'count', op: 'gte', value: '3' } }, { count: '5' }), true, '같다 · 같지 않다 말고도 조건 분기의 연산 전부');
  assert.equal(visibleOf({ key: 'n', visible: { target: 'memo', op: 'not_empty', value: '' } }, { memo: '' }), false);
  assert.equal(visibleOf({ key: 'n', visible: null }, {}), true);
  assert.equal(evalRow({ target: 'items', op: 'eq', value: '2' }, { items: [1, 2] }), true, '목록은 건수로');
});

test('폼 밖 변수를 보는 조건은 서버가 판정해 메시지에 싣는다(fixed) — 화면은 대화 변수를 받지 않는다', async () => {
  const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
  const snap = fixture();
  const flow = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'a', type: 'start', title: '시작', cfg: {} },
        { id: 'b', type: 'set', title: '유형', cfg: { key: 'member_kind', value: '법인' } },
        { id: 'c', type: 'form', title: '정보', cfg: { title: '정보', desc: '', fields: [
          field({ key: 'biz', label: '사업자번호', type: 'bizno', visible: { target: 'member_kind', op: 'eq', value: '법인' } }),
          field({ key: 'birth', label: '생년월일', visible: { target: 'member_kind', op: 'eq', value: '개인' } }),
          field({ key: 'memo', label: '메모', required: false, visible: { target: 'biz', op: 'not_empty', value: '' } }),
        ] } },
        { id: 'z', type: 'end', title: '끝', cfg: { text: '' } },
      ],
      edges: [e('1', 'a', '다음', 'b'), e('2', 'b', '다음', 'c'), e('3', 'c', '완료', 'z'), e('4', 'c', '나가기', 'z')],
    },
  };
  const { app } = await serve({ ...snap, intro: { ...snap.intro, use: false }, flows: [flow] } as unknown as Snapshot);
  const t = await talk(app);
  const form = t.view().messages.find((m) => m.type === 'form') as Extract<ViewMessage, { type: 'form' }>;
  assert.deepEqual(form.fixed, { biz: true, birth: false }, '폼 안 항목을 보는 조건(memo)은 화면이 판정한다');
  assert.ok(!t.raw().includes('member_kind":"법인'), '대화 변수 값은 보내지 않는다');
});

test('낸 값의 상한 — 값 하나 500자 · 50개 · 모두 16KB, 넘으면 422(입력 모양 오류와 같은 응답)', async () => {
  const ok = parseInput({ type: 'form', values: { name: '가'.repeat(500) } });
  assert.ok(!Array.isArray(ok));
  assert.match(String(parseInput({ type: 'form', values: { name: '가'.repeat(501) } })), /500자까지/);
  assert.match(String(parseInput({ type: 'form', values: Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`f${i}`, 'x'])) })), /50개 항목까지/);
  assert.match(String(parseInput({ type: 'form', values: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`f${i}`, '가'.repeat(450)])) })), /16KB/);
  assert.match(String(parseInput({ type: 'send_code', field: 'phone', phone: '0'.repeat(31) })), /너무 깁니다/);
  const { app } = await serve();
  const started = await app.inject({ method: 'POST', url: '/v1/bots/b1/sessions' });
  const res = await app.inject({ method: 'POST', url: `/v1/sessions/${started.json().sessionId}/input`, payload: { type: 'form', values: { name: 'x'.repeat(501) } } });
  assert.equal(res.statusCode, 422);
  assert.equal(res.json().message, '입력한 내용이 너무 깁니다. 줄여서 다시 보내 주세요.', '화면이 고객에게 그대로 보여 줄 수 있는 문장');
});

/* ── 4-2a 카드 넓히기 ── */

/** 시작 → 입력 폼(fields, more) → 끝. 폼의 출구는 모두 끝으로 */
async function formTalk(fields: Record<string, unknown>[], more: Record<string, unknown> = {}, before: Record<string, string> = {}) {
  const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
  const snap = fixture();
  const sets = Object.entries(before).map(([key, value], i) => ({ id: `s${i}`, type: 'set', title: key, cfg: { key, value } }));
  const chain = ['a', ...sets.map((x) => x.id), 'f'];
  const flow = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: {
      nodes: [{ id: 'a', type: 'start', title: '시작', cfg: {} }, ...sets, { id: 'f', type: 'form', title: '정보', cfg: { title: '정보', desc: '', fields, ...more } }, { id: 'z', type: 'end', title: '끝', cfg: { text: '끝' } }],
      edges: [...chain.slice(0, -1).map((id, i) => e(`c${i}`, id, '다음', chain[i + 1])), e('d1', 'f', '완료', 'z'), e('d2', 'f', '나가기', 'z'), e('d3', 'f', '인증 3회 실패', 'z')],
    },
  };
  const { app, store } = await serve({ ...snap, intro: { ...snap.intro, use: false }, flows: [flow] } as unknown as Snapshot);
  const t = await talk(app);
  const formOf = () => t.view().messages.findLast((m) => m.type === 'form') as Extract<ViewMessage, { type: 'form' }>;
  const vars = async () => (await store.session(t.id))!.state.vars;
  const state = async () => JSON.stringify((await store.session(t.id))!.state);
  return { t, formOf, vars, state };
}
const CATS = [{ value: 'A', label: '회의실' }, { value: 'B', label: '라운지' }];
const SUBS = [{ value: 'A1', label: '소회의실', parent: 'A' }, { value: 'A2', label: '대회의실', parent: 'A' }, { value: 'B1', label: '자유석', parent: 'B' }];

test('보기 — 표시명 · 저장값을 따로 적으면 {key}_label 을 만들고(표시명은 서버가 보기에서 정함), 하위 항목은 고른 상위값의 보기만 받는다', async () => {
  const { t, formOf, vars } = await formTalk([
    field({ key: 'cat', label: '공간', type: 'radio', choices: CATS }),
    field({ key: 'sub', label: '세부', type: 'select', parent: 'cat', choices: SUBS }),
  ]);
  assert.deepEqual(formOf().fields[1].choices, SUBS, '화면이 상위값으로 거를 수 있게 보기 전부와 상위값을 보낸다');
  await t.send({ type: 'form', values: { cat: 'A', sub: 'B1' } });
  assert.equal(formOf().errors.sub, '하나를 골라 주세요.', '상위값에 맞지 않는 하위값은 고르지 않은 것');
  await t.send({ type: 'form', values: { cat: 'A', sub: 'A2', cat_label: '가짜' } });
  assert.deepEqual(Object.fromEntries(Object.entries(await vars()).filter(([k]) => /^(cat|sub)/.test(k))), { cat: 'A', cat_label: '회의실', sub: 'A2', sub_label: '대회의실' });
  assert.equal(t.view().messages.findLast((m) => m.type === 'user')!.type === 'user' && t.view().messages.findLast((m) => m.type === 'user')!.text, '회의실 · 대회의실', '말풍선은 표시명');
});

test('동의 · 주소 · 글자 수 · 자릿수 — 값의 모양과 상한을 서버가 본다', async () => {
  const { t, formOf, vars } = await formTalk([
    field({ key: 'agree', label: '개인정보 수집에 동의합니다', type: 'consent' }),
    field({ key: 'mkt', label: '광고 수신에 동의합니다', type: 'consent', required: false }),
    field({ key: 'addr', label: '주소', type: 'address' }),
    field({ key: 'memo', label: '메모', type: 'text', maxLength: 5, required: false }),
    field({ key: 'pin', label: '사원번호', type: 'number', digits: { min: 6, max: 6 } }),
  ]);
  await t.send({ type: 'form', values: { agree: '네', addr: '서울시 강남구 테헤란로 1', addr_detail: '가'.repeat(201), memo: '여섯 글자요', pin: '12345' } });
  assert.deepEqual(formOf().errors, { agree: '동의해 주세요.', addr: '주소는 칸마다 200자까지 입력할 수 있어요.', memo: '5자까지 입력할 수 있어요.', pin: '6자리 숫자로 입력해 주세요.' });
  await t.send({ type: 'form', values: { agree: '예', addr: '서울시 강남구 테헤란로 1', addr_detail: '3층', addr_zip: '06236', memo: '다섯글자', pin: '123456' } });
  const v = await vars();
  assert.deepEqual([v.agree, v.mkt, v.addr, v.addr_detail, v.addr_zip, v.memo, v.pin], ['예', '아니오', '서울시 강남구 테헤란로 1', '3층', '06236', '다섯글자', '123456']);
});

test('날짜 — 달력의 「YYYY-MM-DD」도 읽고 {key}_iso 를 남기며, 「지난 날도」면 지난 날을 받는다(기본은 오늘부터)', async () => {
  const past = '2026-01-05';
  const fwd = await formTalk([field({ key: 'day', label: '날짜', type: 'date' })]);
  await fwd.t.send({ type: 'form', values: { day: past } });
  assert.equal(fwd.formOf().errors.day, '지난 날짜예요. 오늘이나 그 뒤로 적어 주세요.');
  const any = await formTalk([field({ key: 'day', label: '생일', type: 'date', range: 'any' })]);
  assert.equal(any.formOf().fields[0].range, 'any');
  await any.t.send({ type: 'form', values: { day: past } });
  const v = await any.vars();
  assert.deepEqual([v.day, v.day_iso], ['1/5(월)', past]);
});

test('보이는 조건 「그중 하나」(여러 값) — 숨은 항목의 값은 버리고 저장하지 않는다', async () => {
  const { t, vars } = await formTalk([
    field({ key: 'kind', label: '유형', type: 'radio', choices: [{ value: 'p', label: '개인' }, { value: 'c', label: '법인' }, { value: 'g', label: '단체' }] }),
    field({ key: 'org', label: '기관명', visible: { target: 'kind', op: 'in', value: '', values: ['c', 'g'] } }),
  ]);
  await t.send({ type: 'form', values: { kind: 'p', org: '숨은 값' } });
  const v = await vars();
  assert.equal(v.kind, 'p');
  assert.equal('org' in v, false, '숨은 항목은 저장하지 않는다');
  assert.ok(!t.raw().includes('숨은 값'), '폼 메시지에도 남기지 않는다');
});

test('마스킹 — 기본은 가린 값만 변수 · 대화 상태 · 말풍선에, 「원본도 보관」이면 {key} 원본 + {key}_masked. 말풍선은 끌 수 있다', async () => {
  const hidden = await formTalk([field({ key: 'nm', label: '이름', mask: 'name' }), field({ key: 'mail', label: '이메일', mask: 'email' })]);
  await hidden.t.send({ type: 'form', values: { nm: '홍길동', mail: 'gildong@example.test' } });
  const v = await hidden.vars();
  assert.deepEqual([v.nm, v.mail], ['홍*동', 'gi*****@example.test']);
  const all = await hidden.state();
  assert.ok(!all.includes('홍길동') && !all.includes('gildong@'), '원문은 대화 상태(DB) 어디에도 없다');
  const kept = await formTalk([field({ key: 'nm', label: '이름', mask: 'name', keepRaw: true })], { echo: false });
  await kept.t.send({ type: 'form', values: { nm: '홍길동' } });
  const k = await kept.vars();
  assert.deepEqual([k.nm, k.nm_masked], ['홍길동', '홍*동']);
  assert.ok(!kept.t.view().messages.some((m) => m.type === 'user'), '말풍선을 끄면 완료 카드만');
});

test('말풍선에서 가림 — 켠 칸은 고객 말풍선에 「이름 ●●●●」로, 변수에는 낸 값 그대로(시연 요청 19)', async () => {
  const { t, vars } = await formTalk([field({ key: 'emp', label: '사번', echoHide: true }), field({ key: 'tail', label: '휴대폰 뒤 4자리', echoHide: true }), field({ key: 'nm', label: '이름' })]);
  await t.send({ type: 'form', values: { emp: 'CC2041', tail: '1234', nm: '홍길동' } });
  const bubble = t.view().messages.findLast((m) => m.type === 'user') as { text: string };
  assert.equal(bubble.text, '사번 ●●●● · 휴대폰 뒤 4자리 ●●●● · 홍길동');
  const v = await vars();
  assert.deepEqual([v.emp, v.tail], ['CC2041', '1234']);
});

test('흐름이 처음부터 다시 돌아 같은 폼을 열면 앞에서 낸 값은 채우지 않고 그 뒤 바뀐 값은 채운다, 바로 돌아오면 낸 값 그대로(시연 요청 20)', async () => {
  const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
  const snap = fixture();
  const fields = [field({ key: 'emp', label: '사번', maxLength: 6 }), field({ key: 'dept', label: '부서', required: false })];
  const flow = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: {
      nodes: [{ id: 'a', type: 'start', title: '시작', cfg: {} }, { id: 'f', type: 'form', title: '사번 확인', cfg: { title: '사번 확인', desc: '', fields } },
        { id: 'c', type: 'choice', title: '다시', cfg: { text: '다시 확인할까요?', options: [{ label: '다시' }, { label: '부서 바꿔 다시' }, { label: '고치기' }] } },
        { id: 's', type: 'set', title: '부서', cfg: { key: 'dept', value: '영업' } }],
      edges: [e('c0', 'a', '다음', 'f'), e('c1', 'f', '완료', 'c'), e('c2', 'c', '다시', 'a'), e('c3', 'c', '부서 바꿔 다시', 's'), e('c4', 's', '다음', 'a'), e('c5', 'c', '고치기', 'f')],
    },
  };
  const { app } = await serve({ ...snap, intro: { ...snap.intro, use: false }, flows: [flow] } as unknown as Snapshot);
  const t = await talk(app);
  const formOf = () => t.view().messages.findLast((m) => m.type === 'form') as Extract<ViewMessage, { type: 'form' }>;
  await t.send({ type: 'form', values: { emp: 'CC2041', dept: '개발' } });
  await t.choose('고치기');
  assert.deepEqual(formOf().values, { emp: 'CC2041', dept: '개발' }, '흐름을 다시 돌지 않고 바로 돌아오면 낸 값을 채운다(도구 오류 뒤 고치기와 같음)');
  await t.send({ type: 'form', values: { emp: 'CC2041', dept: '개발' } });
  await t.choose('다시');
  assert.deepEqual(formOf().values, {}, '앞에서 낸 사번 · 부서는 비운다');
  await t.send({ type: 'form', values: { emp: 'CC2042', dept: '개발' } });
  await t.choose('부서 바꿔 다시');
  assert.deepEqual(formOf().values, { dept: '영업' }, '그 뒤 대화에서 바뀐 값은 미리 채운다');
});

test('폼 대기 중 「그냥 안 할래요 · 그만할게요」는 [나가기]와 같다, 물음 · 다른 말은 그대로(시연 요청 21)', async () => {
  for (const said of ['그냥 안 할래요', '그만할게요', '취소할게요']) {
    const { t, formOf } = await formTalk([field({})]);
    await t.say(said);
    const f = formOf();
    assert.equal(f.done, true, said);
    assert.equal(f.closedBy, 'exit', said);
    assert.equal(t.view().wait, null, said);
  }
  const ask = await formTalk([field({})]);
  await ask.t.say('그만두면 어떻게 되나요?');
  assert.equal(ask.formOf().done, false, '물음꼴은 나가지 않는다');
});

test('인증 설정 — 횟수 · 다시 받기 간격을 항목마다, 남은 횟수 · 기다릴 초를 화면에 보낸다', async () => {
  const { t, formOf } = await formTalk([field({ key: 'phone', label: '휴대폰', type: 'phone_verify', verify: { tries: 5, resendSec: 30, ttlMin: 1 } })]);
  await t.send({ type: 'send_code', field: 'phone', phone: '01012345678' });
  const sent = formOf().verify.phone;
  assert.equal(sent.left, 5);
  assert.ok(sent.until! - Date.now() <= 60_000 && sent.until! - Date.now() > 50_000, '유효 시간 1분');
  await t.send({ type: 'send_code', field: 'phone', phone: '01012345678' });
  assert.match(formOf().errors.phone, /^\d+초 뒤에 다시 받을 수 있어요\.$/);
  assert.ok((formOf().verify.phone.wait ?? 0) > 0);
  const right = formOf().verify.phone.testCode!;
  const wrong = right === '000000' ? '111111' : '000000';
  for (let i = 0; i < 4; i++) await t.send({ type: 'check_code', field: 'phone', code: wrong });
  assert.equal(formOf().errors.phone, '인증번호가 맞지 않아요. 1번 더 시도할 수 있어요.');
  await t.send({ type: 'check_code', field: 'phone', code: wrong });
  assert.equal(t.botTexts().at(-1), '끝', '정한 횟수(5번)를 다 틀리면 「인증 3회 실패」 출구');
});

test('저장 규칙 — 상위 항목 · 상위값, 마스킹과 유형, 원본 보관, 인증 범위, 여러 값 조건, 버튼 배치', () => {
  const has = (fields: Record<string, unknown>[], part: string) => formCfgErrors({ fields }, T).some((e) => e.includes(part));
  assert.ok(has([field({ key: 'sub', type: 'select', parent: 'cat', choices: SUBS })], '상위 항목은 앞에 있는 선택 항목만'));
  assert.ok(has([field({ key: 'cat', type: 'radio', choices: CATS }), field({ key: 'sub', label: '세부', type: 'select', parent: 'cat', choices: [{ value: 'X1', label: '엑스', parent: 'X' }] })], '상위값 「X」가 「이름」의 저장값에 없습니다'));
  assert.ok(has([field({ type: 'radio', choices: [{ value: 'a', label: '가', parent: 'p' }] })], '상위 항목을 고르지 않았습니다'));
  assert.ok(has([field({ type: 'radio', choices: CATS, mask: 'name' })], '마스킹을 쓸 수 없습니다'));
  assert.ok(has([field({ keepRaw: true })], '마스킹을 고른 항목만 원본을'));
  assert.ok(has([field({ type: 'phone_verify', verify: { tries: 11 } })], '인증 설정은 횟수 1~10'));
  assert.ok(has([field({ key: 'k', type: 'radio', choices: CATS }), field({ visible: { target: 'k', op: 'in', value: '', values: [] } })], '값을 하나 이상'));
  assert.ok(has([field({ type: 'radio', choices: CATS, columns: 5 })], '한 줄에 1~4개'));
  assert.ok(has([field({ maxLength: 501 })], '최대 글자 수는 1~500'));
  assert.ok(has([field({ type: 'number', digits: { min: 8, max: 6 } })], '자릿수는'));
  assert.ok(has([field({ type: 'radio', choices: [{ value: 'a', label: '가' }, { value: 'a', label: '나' }] })], '보기 「a」가 겹칩니다'));
  assert.ok(has([field({ type: 'date', range: 'past' })], '날짜 범위는'));
  assert.ok(has([field({ key: 'a', type: 'address' }), field({ key: 'a_zip', label: '우편' })], '「a_zip」가 겹칩니다'), '주소가 만드는 변수와도 겹치면 안 된다');
  assert.deepEqual(formCfgErrors({ fields: [field({ key: 'cat', type: 'radio', choices: CATS }), field({ key: 'sub', label: '세부', type: 'select', parent: 'cat', choices: SUBS })] }, T), []);
});

test('노드 미리보기가 입력 폼도 그린다(설정 창의 고객 화면)', async () => {
  const { app } = await serve(null);
  const res = await app.inject({
    method: 'POST', url: '/internal/preview/node', headers: { 'x-internal-secret': SECRET },
    payload: { snapshot: { ...fixture(), release: undefined }, node: { id: 'p', type: 'form', title: '미리보기', cfg: { title: '정보', desc: '', fields: [field({ type: 'radio', choices: CATS })] } }, vars: {} },
  });
  assert.equal(res.statusCode, 200, res.body);
  const form = (res.json().messages as ViewMessage[]).find((m) => m.type === 'form') as Extract<ViewMessage, { type: 'form' }>;
  assert.deepEqual(form.fields[0].choices, CATS);
});

test('표시 방식 · 열리는 방식 — 시트만 메시지에 싣고(바로 열기는 시트일 때만), 다른 값은 저장 규칙이 막고 읽을 때는 카드 · 버튼', async () => {
  const T = '「정보」';
  const errs = (cfg: Record<string, unknown>) => formCfgErrors({ fields: [field({})], ...cfg }, T);
  assert.deepEqual(errs({ display: 'sheet', open: 'auto' }), []);
  assert.deepEqual(errs({ display: 'card', open: 'button' }), []);
  assert.deepEqual(errs({ display: 'popup', open: 'later' }), [`${T}: 표시 방식은 「카드」 · 「전체 화면 시트」 중 하나여야 합니다`, `${T}: 열리는 방식은 「버튼을 누르면」 · 「바로」 중 하나여야 합니다`]);
  assert.deepEqual(errs({ display: 1 }), [`${T}: 표시 방식은 「카드」 · 「전체 화면 시트」 중 하나여야 합니다`]);
  const read = (cfg: Record<string, unknown>) => { const s = formSpec({ fields: [], ...cfg }); return [s.display, s.open]; };
  assert.deepEqual(read({}), ['card', 'button']);
  assert.deepEqual(read({ display: 'popup', open: 'later' }), ['card', 'button'], '다른 값은 카드 · 버튼으로 읽음');

  const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
  const formView = async (cfg: Record<string, unknown>) => {
    const snap = fixture();
    const flow = {
      id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
      graph: {
        nodes: [
          { id: 'a', type: 'start', title: '시작', cfg: {} },
          { id: 'c', type: 'form', title: '정보', cfg: { title: '정보', desc: '', fields: [field({})], ...cfg } },
          { id: 'z', type: 'end', title: '끝', cfg: { text: '' } },
        ],
        edges: [e('1', 'a', '다음', 'c'), e('2', 'c', '완료', 'z'), e('3', 'c', '나가기', 'z')],
      },
    };
    const { app } = await serve({ ...snap, intro: { ...snap.intro, use: false }, flows: [flow] } as unknown as Snapshot);
    const m = (await talk(app)).view().messages.find((x) => x.type === 'form') as Extract<ViewMessage, { type: 'form' }>;
    return [m.display, m.open];
  };
  assert.deepEqual(await formView({ display: 'sheet', open: 'auto' }), ['sheet', 'auto']);
  assert.deepEqual(await formView({ display: 'sheet' }), ['sheet', undefined]);
  assert.deepEqual(await formView({ open: 'auto' }), [undefined, undefined], '카드에는 열리는 방식을 싣지 않음');
  assert.deepEqual(await formView({ display: 'popup', open: 'auto' }), [undefined, undefined], '이상한 값은 카드');
});

/** 단계 정의 검사 — 같은 사례 파일을 설계 서비스(tests/Unit/Support/form-steps-rules.json)도 읽는다. 「T」는 노드 이름, 「@DESC201」은 201자 안내 */
test('단계 정의 검사 — 저장 · 공개 규칙이 설계 서비스와 같은 사례 · 같은 문장', () => {
  const cases = JSON.parse(readFileSync(new URL('./fixtures/form-steps-rules.json', import.meta.url), 'utf8')) as { fields: unknown[]; save: { name: string; cfg: Record<string, unknown>; errors: string[] }[]; publish: { name: string; cfg: Record<string, unknown>; errors: string[] }[] };
  const fill = (cfg: Record<string, unknown>) => JSON.parse(JSON.stringify({ fields: cases.fields, ...cfg }).replace('"@DESC201"', JSON.stringify('나'.repeat(201))));
  for (const c of cases.save) assert.deepEqual(formCfgErrors(fill(c.cfg), 'T'), c.errors, c.name);
  for (const c of cases.publish) assert.deepEqual(formPublishErrors(fill(c.cfg), 'T'), c.errors, c.name);
  const spec = formSpec(fill(cases.save[0].cfg));
  assert.deepEqual(spec.steps.map((st) => st.keys), [['company', 'size'], ['memo', 'when']]);
  assert.deepEqual(formSpec(fill({ steps: cases.save[0].cfg.steps })).steps, [], '카드면 단계를 읽지 않음');
  assert.deepEqual([...stepOfKeys({ fields: spec.fields, steps: [{ ...spec.steps[0] }] })], [['company', 0], ['size', 0], ['memo', 0], ['when', 0]], '단계에 없는 항목은 마지막 단계');
});

// F-4b — 가림 칸(원본 보관 꺼짐)은 대화 상태에 가린 모양만 남는다. 화면이 그 가린 값을 그대로 다시 내면 받지 않고 다시 입력하게 한다
const MASKED_FORM = [field({ key: 'nm', label: '이름', mask: 'name' }), field({ key: 'memo', label: '메모' })];
test('가린 값 되돌아옴 — 제출에서 가린 모양 그대로 온 가림 칸은 비우고 「다시 입력해 주세요」, 새로 친 값은 받는다(F-4b)', async () => {
  const { t, formOf, vars } = await formTalk(MASKED_FORM);
  await t.send({ type: 'form', values: { nm: '홍길동', memo: '' } });
  assert.equal(formOf().values.nm, '홍*동', '다른 칸 오류로 다시 열린 폼에는 가린 값만 남는다');
  await t.send({ type: 'form', values: { nm: '홍*동', memo: '창가 자리' } });
  assert.ok(!formOf().done, t.raw());
  assert.equal(formOf().errors.nm, MASK_AGAIN_TEXT);
  assert.equal(formOf().values.nm, '', '가린 글자를 데이터로 받지 않는다');
  assert.equal((await vars()).nm, undefined);
  await t.send({ type: 'form', values: { nm: '김철수', memo: '창가 자리' } });
  assert.ok(formOf().done, t.raw());
  assert.equal((await vars()).nm, '김*수');
});

test('가린 값 되돌아옴 — 원본 보관 칸 · 처음 낸 값은 그대로 받는다(F-4b 하위 호환)', async () => {
  const kept = await formTalk([field({ key: 'nm', label: '이름', mask: 'name', keepRaw: true }), field({ key: 'memo', label: '메모' })]);
  await kept.t.send({ type: 'form', values: { nm: '홍길동', memo: '' } });
  await kept.t.send({ type: 'form', values: { nm: '홍길동', memo: '창가 자리' } });
  assert.ok(kept.formOf().done, kept.t.raw());
  assert.equal((await kept.vars()).nm, '홍길동');
  const first = await formTalk(MASKED_FORM);
  await first.t.send({ type: 'form', values: { nm: '홍*동', memo: '창가 자리' } });
  assert.ok(first.formOf().done, '앞서 남은 가린 값이 없으면 견줄 것이 없다');
});

test('가린 값 되돌아옴 — 단계 제출 · 말로 보내기도 같다(F-4b)', async () => {
  const steps = await formTalk([field({ key: 'nm', label: '이름', mask: 'name' }), field({ key: 'memo', label: '메모' }), field({ key: 'tel', label: '연락처' })], { display: 'sheet', steps: [{ title: '이름', desc: '', keys: ['nm', 'memo'] }, { title: '연락', desc: '', keys: ['tel'] }] });
  await steps.t.send({ type: 'form_step', step: 0, values: { nm: '홍길동', memo: '' } });
  await steps.t.send({ type: 'form_step', step: 0, values: { nm: '홍*동', memo: '창가 자리' } });
  assert.equal(steps.formOf().errors.nm, MASK_AGAIN_TEXT, steps.t.raw());
  assert.equal(steps.formOf().step ?? 0, 0);

  const said = await formTalk(MASKED_FORM, { sayToSubmit: true });
  await said.t.send({ type: 'form', values: { nm: '홍길동', memo: '' } });
  await said.t.send({ type: 'text', text: '네 보내 주세요', values: { nm: '홍*동', memo: '창가 자리' } });
  assert.equal(said.formOf().errors.nm, MASK_AGAIN_TEXT, said.t.raw());
  assert.ok(!said.formOf().done);
  // 칸 값을 같이 보내지 않는 옛 화면 — 엔진이 아는 값(가린 모양)으로 내므로 같은 오류
  const old = await formTalk(MASKED_FORM, { sayToSubmit: true });
  await old.t.send({ type: 'form', values: { nm: '홍길동', memo: '' } });
  await old.t.send({ type: 'text', text: '네 보내 주세요' });
  assert.equal(old.formOf().errors.nm, MASK_AGAIN_TEXT, old.t.raw());
});
