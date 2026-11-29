// 입력 폼의 바탕 — 설정을 한 모양으로 읽기(옛 그래프 그대로), 저장 · 공개 규칙(설계 서비스 FormRules.php 와 같은 문장), 보이는 조건을 화면과 서버가 같은 함수로,
// 폼 밖 변수를 보는 조건은 서버가 판정해 보냄(fixed), 낸 값의 상한.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evalRow, visibleOf } from '../src/engine/cond.ts';
import { FORM_LIMITS, formCfgErrors, formPublishErrors, formSpec } from '../src/engine/form.ts';
import { FIELD_TYPES } from '../src/engine/catalog.ts';
import { parseInput } from '../src/app.ts';
import type { Snapshot } from '../src/snapshot.ts';
import type { ViewMessage } from '../src/conversation.ts';
import { fixture, serve, talk } from './helpers.ts';

const T = '「회원 확인」';
const field = (over: Record<string, unknown>) => ({ key: 'name', label: '이름', type: 'text', required: true, visible: null, ...over });

test('옛 설정을 그대로 읽는다 — 보기는 글자 배열, 보이는 조건은 값 하나, 모양이 틀린 칸은 빈 값', () => {
  const spec = formSpec({ title: '회원 확인', fields: [
    { key: 'member_type', label: '회원 유형', type: 'radio', required: true, options: ['개인', '법인'], visible: null },
    { key: 'biz', label: '사업자번호', type: 'bizno', visible: { target: 'member_type', op: 'eq', value: '법인' } },
    'garbage', { key: 3, label: null, type: 'text', options: 'x' },
  ] });
  assert.equal(spec.fields.length, 3);
  assert.deepEqual(spec.fields[0].options, ['개인', '법인']);
  assert.deepEqual(spec.fields[1].visible, { target: 'member_type', op: 'eq', value: '법인' });
  assert.equal(spec.fields[1].required, false);
  assert.deepEqual([spec.fields[2].key, spec.fields[2].label, spec.fields[2].options], ['3', '', []]);
  assert.deepEqual(Object.keys(FIELD_TYPES).sort(), ['bizno', 'date', 'number', 'phone_verify', 'radio', 'select', 'text', 'time'], '화면의 유형 이름표와 같은 목록');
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
});
