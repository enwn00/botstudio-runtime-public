// 문제 탭(rules.ts) — 폼 안 목록 · 본인인증 항목이 만드는 변수와 쓰는 변수(4-6)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formCfgErrors, formPublishErrors } from '../src/engine/form.ts';
import { varsProduced, varsUsed } from '../src/engine/rules.ts';
import type { GNode } from '../src/engine/types.ts';

const LIST = {
  key: 'room', label: '회의실', type: 'list', required: true, visible: null,
  list: { from: 'var', var: 'rooms', fields: [{ key: 'code', label: '코드', type: 'text' }, { key: 'name', label: '이름', type: 'text' }], layout: 'vertical', cols: 2, max: 10, value: 'code', label: 'name', keep: [], tap: 'select' },
};
const IDV = { key: 'me', label: '본인 확인', type: 'idv', required: true, visible: null, idv: { button: '휴대폰 본인인증', save: { name: 'who', phone: 'tel', birth: 'born' } } };

test('문제 탭: 목록의 {key}_label 에는 빈 보기를 달지 않고, var 원본은 쓰는 변수로 잡는다', () => {
  const node = { id: 'f', type: 'form', title: '확인', cfg: { title: '확인', desc: '', fields: [LIST, IDV] } } as unknown as GNode;
  const made = varsProduced(node);
  const label = made.find((v) => v.key === 'room_label')!;
  assert.equal(label.options, undefined);
  assert.ok(['who', 'tel', 'born', 'me'].every((k) => made.some((v) => v.key === k)));
  assert.deepEqual(varsUsed(node), [{ key: 'rooms', where: '「회의실」 목록 원본' }]);
});

/** 저장 · 공개 검사 — 같은 사례 파일을 설계 서비스(tests/Unit/Support/form-list-idv-rules.json)도 읽는다. 「T」는 노드 이름 */
test('저장 규칙: 폼 목록 · 본인인증 사례 파일과 같은 문장 · 차례', () => {
  const cases = JSON.parse(readFileSync(new URL('./fixtures/form-list-idv-rules.json', import.meta.url), 'utf8')) as Record<'save' | 'publish', { name: string; cfg: Record<string, unknown>; errors: string[] }[]>;
  for (const c of cases.save) assert.deepEqual(formCfgErrors(c.cfg, 'T'), c.errors, c.name);
  for (const c of cases.publish) assert.deepEqual(formPublishErrors(c.cfg, 'T'), c.errors, c.name);
});
