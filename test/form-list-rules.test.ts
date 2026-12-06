// 문제 탭(rules.ts) — 폼 안 목록 · 본인인증 항목이 만드는 변수와 쓰는 변수(4-6)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { varsProduced, varsUsed } from '../src/engine/rules.ts';
import type { GNode } from '../src/engine/types.ts';

const LIST = {
  key: 'room', label: '회의실', type: 'list', required: true, visible: null,
  list: { from: 'var', var: 'rooms', fields: [{ key: 'code', label: '코드', type: 'text' }, { key: 'name', label: '이름', type: 'text' }], layout: 'list', cols: 1, max: 10, value: 'code', label: 'name', keep: [], tap: 'select' },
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
