// 폼 여러 개 고르기(4-11) — checkbox 항목은 보기 안의 값만 받고(겹친 값은 하나로, 보기 순서대로) 최소 · 최대 개수를 서버가 다시 본다.
// {key} 는 저장값들을 쉼표로, {key}_label 은 표시명들을 「, 」로, {key}_count 는 개수. 조건의 포함은 글자가 아니라 고른 값 단위다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evalRow, visibleOf } from '../src/engine/cond.ts';
import { formCfgErrors, formPublishErrors, multiKeysOf } from '../src/engine/form.ts';
import { branchSentence, varsProduced } from '../src/engine/rules.ts';
import type { ViewMessage } from '../src/conversation.ts';
import type { Bot, GNode } from '../src/engine/types.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { fixture, serve, talk } from './helpers.ts';

const COLORS = { key: 'colors', label: '색상', type: 'checkbox', required: true, min: 2, max: 3, choices: [{ value: 'red', label: '빨강' }, { value: 'blue', label: '파랑' }, { value: 'green', label: '초록' }, { value: 'yellow', label: '노랑' }] };
const WHY = { key: 'why', label: '빨강을 고른 까닭', type: 'text', required: true, visible: { target: 'colors', op: 'contains', value: 'red' } };

test('저장 검사 — 저장값의 쉼표, 최소 · 최대 개수의 범위, 보기 없음은 공개에서', () => {
  const T = '「색 고르기」';
  assert.deepEqual(formCfgErrors({ fields: [COLORS] }, T), []);
  assert.deepEqual(formCfgErrors({ fields: [{ ...COLORS, max: undefined }] }, T), [], '최대를 비우면 제한 없음');
  assert.deepEqual(formCfgErrors({ fields: [{ ...COLORS, choices: [...COLORS.choices, { value: 'a,b', label: '섞음, 여러 색' }] }] }, T), [`${T} 「색상」: 여러 개 고르기 항목의 값에는 쉼표를 쓸 수 없습니다`], '표시명의 쉼표는 괜찮다');
  assert.deepEqual(formCfgErrors({ fields: [{ ...COLORS, min: 5, max: undefined }] }, T), [`${T} 「색상」의 최소 개수는 0~보기 수(4개)입니다`]);
  assert.deepEqual(formCfgErrors({ fields: [{ ...COLORS, max: 0 }] }, T), [`${T} 「색상」의 최대 개수는 1~보기 수(4개)이고, 비우면 제한이 없습니다`]);
  assert.deepEqual(formCfgErrors({ fields: [{ ...COLORS, min: 3, max: 2 }] }, T), [`${T} 「색상」의 최소 개수가 최대 개수보다 큽니다`]);
  assert.deepEqual(formPublishErrors({ fields: [{ ...COLORS, choices: [] }] }, T), [`${T} 「색상」에 보기가 없습니다`]);
  assert.deepEqual(multiKeysOf([{ fields: [COLORS, WHY] }, { fields: 'x' }]), ['colors']);
});

test('조건 판정 — 여러 개 고르기는 값 단위(「re」는 없음), 보통 글은 글자 포함', () => {
  const vars = { colors: 'red,blue', memo: 'red,blue' };
  assert.equal(evalRow({ target: 'colors', op: 'contains', value: 'red' }, vars, ['colors']), true);
  assert.equal(evalRow({ target: 'colors', op: 'contains', value: 're' }, vars, ['colors']), false);
  assert.equal(evalRow({ target: 'colors', op: 'not_contains', value: 'green' }, vars, ['colors']), true);
  assert.equal(evalRow({ target: 'memo', op: 'contains', value: 're' }, vars, ['colors']), true, '글 변수는 지금처럼');
  assert.equal(visibleOf(WHY, { colors: 'blue,red' }, {}, {}, ['colors']), true);
  assert.equal(visibleOf(WHY, { colors: 'reb' }, {}, {}, ['colors']), false);
});

test('변수 목록과 조건 문장 — 여러 개 고르기는 고른 값 · 표시명들 · 개수를 만든다', () => {
  const made = varsProduced({ id: 'f', type: 'form', title: '', cfg: { fields: [COLORS] } } as unknown as GNode, { flows: [], tools: [] } as unknown as Bot);
  assert.deepEqual(made.map((v) => [v.key, v.type, v.options?.join('|') ?? '']), [['colors', 'multi', 'red|blue|green|yellow'], ['colors_label', 'text', ''], ['colors_count', 'number', '']]);
  const vars = { colors: { key: 'colors', label: '색상', type: 'multi' as const, from: [] } };
  assert.equal(branchSentence({ name: '빨강', match: 'all', rows: [{ target: 'colors', op: 'contains', value: 'red' }] }, vars), '색상에서 「red」를 골랐으면 「빨강」으로 갑니다');
});

async function colorTalk() {
  const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
  const snap = fixture();
  const flow = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'a', type: 'start', title: '시작', cfg: {} },
        { id: 'f', type: 'form', title: '색 고르기', cfg: { title: '색 고르기', desc: '', fields: [COLORS, WHY] } },
        { id: 'c', type: 'condition', title: '빨강?', cfg: { branches: [{ name: '빨강', match: 'all', rows: [{ target: 'colors', op: 'contains', value: 'red' }] }] } },
        { id: 'r', type: 'end', title: '빨강', cfg: { text: '빨강 포함: {colors} / {colors_label} / {colors_count}' } },
        { id: 'o', type: 'end', title: '그 외', cfg: { text: '빨강 없음: {colors} / {colors_label} / {colors_count}' } },
      ],
      edges: [e('c0', 'a', '다음', 'f'), e('c1', 'f', '완료', 'c'), e('c2', 'c', '빨강', 'r'), e('c3', 'c', '그 외', 'o')],
    },
  };
  const { app } = await serve({ ...snap, intro: { ...snap.intro, use: false }, flows: [flow] } as unknown as Snapshot);
  const t = await talk(app);
  const formOf = () => t.view().messages.findLast((m) => m.type === 'form') as Extract<ViewMessage, { type: 'form' }>;
  const raw = async (values: Record<string, unknown>) => (await app.inject({ method: 'POST', url: `/v1/sessions/${t.id}/input`, payload: { type: 'form', values } })).statusCode;
  return { t, formOf, raw };
}

test('대화 — 화면 모양, 개수 검사(서버가 다시), 보기 밖 · 겹친 값을 버린 뒤 보기 순서대로 저장, 조건 분기는 값 단위', async () => {
  const { t, formOf, raw } = await colorTalk();
  const f = formOf().fields.find((x) => x.key === 'colors')!;
  assert.deepEqual([f.type, f.min, f.max, f.choices?.map((c) => c.value)], ['checkbox', 2, 3, ['red', 'blue', 'green', 'yellow']]);

  await t.send({ type: 'form', values: { colors: 'blue' } });
  assert.equal(formOf().errors.colors, '2개 이상 골라 주세요.');
  await t.send({ type: 'form', values: { colors: 'yellow,green,blue,red', why: '좋아서' } });
  assert.equal(formOf().errors.colors, '3개까지 고를 수 있어요.', '화면이 막는 개수도 서버가 다시 막는다');
  assert.equal(await raw({ colors: ['red', 'blue'] }), 422, '값은 쉼표로 이은 글로 낸다(배열은 받지 않음)');
  await t.send({ type: 'form', values: { colors: 'blue,zz,re' } });
  assert.equal(formOf().errors.colors, '2개 이상 골라 주세요.', '보기 밖 값을 버린 뒤 센다');
  await t.send({ type: 'form', values: { colors: 'blue,blue' } });
  assert.equal(formOf().errors.colors, '2개 이상 골라 주세요.', '겹친 값은 하나');
  await t.send({ type: 'form', values: { colors: 'green,zz,red,red' } });
  assert.equal(formOf().errors.why, '빨강을 고른 까닭을 입력해 주세요.', '빨강을 골라 까닭 칸이 보이고 필수');

  await t.send({ type: 'form', values: { colors: 'green,zz,red,red', why: '좋아서' } });
  const texts = t.view().messages.filter((m) => m.type === 'user' || m.type === 'bot').map((m) => (m as { text: string }).text);
  assert.ok(texts.includes('색상: 빨강, 초록 · 좋아서'), texts.join('\n'));
  assert.equal(t.botTexts().at(-1), '빨강 포함: red,green / 빨강, 초록 / 2', '고른 순서가 아니라 보기 순서');
});

test('대화 — 「re」만으로는 까닭 칸이 보이지 않고, 빨강이 없으면 조건 분기는 그 외', async () => {
  const { t, formOf } = await colorTalk();
  await t.send({ type: 'form', values: { colors: 'yellow,blue', why: '숨은 값' } });
  assert.deepEqual(formOf().errors, {});
  assert.equal(t.botTexts().at(-1), '빨강 없음: blue,yellow / 파랑, 노랑 / 2');
  assert.ok(!t.raw().includes('숨은 값'), '숨은 항목 값은 버린다');
});
