// 4-D 보완 — 다른 흐름이 만든 변수는 경고로, 목록 칸은 넘겨받은 봇의 도구로, 목록 틀의 {_id} 는 항목 값으로 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listColumnsOf } from '../src/engine/catalog.ts';
import { withBot } from '../src/engine/context.ts';
import { problems, varsProduced, varsUsed } from '../src/engine/rules.ts';
import type { ApiTool, Bot, Flow, GNode } from '../src/engine/types.ts';

const node = (id: string, type: string, cfg: Record<string, unknown>, title = id): GNode => ({ id, type, title, cfg, x: 0, y: 0 }) as GNode;
const flowOf = (id: string, name: string, nodes: GNode[]): Flow => ({
  id, name, kind: '일반', active: true,
  graph: { nodes: [node('s', 'start', { intent: '' }), ...nodes], edges: nodes.map((n, i) => ({ id: `e${i}`, from: i ? nodes[i - 1].id : 's', port: '다음', to: n.id })) },
}) as unknown as Flow;
const listTool: ApiTool = { id: 'orders', name: '주문 조회', desc: '', method: 'GET', url: 'https://api.example.test/o', inputs: [], outputs: [{ key: 'order_rows', label: '주문 목록', type: 'list', path: 'items', columns: [{ key: 'order_no', label: '주문 번호' }, { key: 'item', label: '상품' }] }] } as unknown as ApiTool;
const botOf = (flows: Flow[], tools: ApiTool[] = []): Bot => ({ id: 'b', name: 'b', desc: '', channels: [], created: null, intents: [], entities: [], nlu: { ok: 0.6, ask: 0.4 }, contexts: [], flows, tools } as unknown as Bot);

test('다른 흐름이 만든 변수 — 조건 · 도구 입력 · 문구 · 목록 원본은 오류가 아니라 경고, 아무 데도 없으면 그대로 오류', () => {
  const maker = flowOf('f_ask', '성과 조회', [node('a1', 'set', { key: 'rp_ask', value: '예' }), node('a2', 'tool', { part: 'orders', inputs: {} })]);
  const user = flowOf('f_menu', '시작 인사', [
    node('c1', 'condition', { branches: [{ name: '물음 있음', rows: [{ target: 'rp_ask', op: 'not_empty', value: '' }] }, { name: '없는 값', rows: [{ target: 'nowhere', op: 'not_empty', value: '' }] }] }, '물음 보기'),
    node('m1', 'message', { text: '{rp_ask} 확인' }, '안내'),
    node('l1', 'list', { from: 'var', source: 'order_rows', html: '<b>{item}</b>', css: '', pick: 'next', saveTo: 'picked' }, '주문 고르기'),
  ]);
  const bot = botOf([user, maker], [listTool]);
  const got = problems(user, bot).filter((p) => p.text.includes('rp_ask') || p.text.includes('order_rows') || p.text.includes('nowhere'));
  const say = (where: string, key: string, flow: string) => `${where}: 변수 「${key}」는 다른 흐름 「${flow}」에서 만듭니다 — 그 흐름을 거치지 않으면 비어 있습니다`;
  assert.deepEqual(got.map((p) => [p.level, p.text]), [
    ['warn', say('「물음 보기」 「물음 있음」', 'rp_ask', '성과 조회')],
    ['err', '「물음 보기」 「없는 값」: 변수 「nowhere」가 없습니다'],
    ['warn', say('「안내」 문구', 'rp_ask', '성과 조회')],
    ['warn', say('「주문 고르기」의 원본', 'order_rows', '성과 조회')],
  ], '목록 원본은 한 번만 알린다');
});

test('목록 칸 — 넘겨받은 봇의 등록 도구로 찾는다(지금 고른 봇이 아니어도)', () => {
  const list = node('l1', 'list', { from: 'var', source: 'order_rows', html: '<b>{item}</b>', css: '', pick: 'next', as: 'o' });
  const other = botOf([flowOf('f1', '주문', [list])], [listTool]), here = botOf([], []);
  withBot(here, () => {
    assert.deepEqual(listColumnsOf('order_rows'), [], '인자 없이 부르면 지금 고른 봇 기준');
    assert.deepEqual(listColumnsOf('order_rows', other.tools), [['order_no', '주문 번호'], ['item', '상품']]);
    assert.ok(varsProduced(list, other).some((v) => v.key === 'o_order_no'), JSON.stringify(varsProduced(list, other)));
    assert.ok(!varsUsed(list, other).some((u) => u.key === 'item'), '도구 칸 이름은 틀의 항목 값');
  });
});

test('목록 틀의 {_id} 는 고른 값(항목 값)이다 — 변수로 찾지 않는다', () => {
  const list = node('l1', 'list', { from: 'manual', fields: [{ key: 'name', label: '이름', type: 'text' }], rows: [{ name: 'A' }], html: '<b data-id="{_id}">{name} {_no}</b>', css: '', pick: 'next' });
  assert.deepEqual(varsUsed(list).filter((u) => u.where === '항목 틀'), []);
  const texts = problems(flowOf('f1', '고르기', [list]), botOf([])).map((p) => p.text);
  assert.ok(!texts.some((t) => t.includes('_id')), texts.join(' / '));
});
