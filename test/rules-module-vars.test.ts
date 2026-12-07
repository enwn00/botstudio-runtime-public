// 모듈 바깥 변수 — 모듈은 부른 흐름의 변수를 그대로 읽는다(대화 하나에 변수 한 벌). 검사도 부르는 자리 앞에서 만든 변수를 인정한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allVars, problems } from '../src/engine/rules.ts';
import type { Bot, Flow, GNode } from '../src/engine/types.ts';

const node = (id: string, type: string, cfg: Record<string, unknown>): GNode => ({ id, type, title: id, cfg, x: 0, y: 0 } as GNode);
const flowOf = (id: string, kind: string, nodes: GNode[]): Flow => ({ id, name: id, kind, active: true, graph: { nodes, edges: nodes.slice(1).map((n, i) => ({ id: `e${i}`, from: nodes[i].id, port: '다음', to: n.id })) } } as unknown as Flow);
const botOf = (flows: Flow[]): Bot => ({ id: 'b', name: 'b', desc: '', channels: [], created: null, intents: [], entities: [], nlu: { ok: 0.6, ask: 0.4 }, contexts: [], flows, tools: [] } as unknown as Bot);
/** member_no 를 조건으로 쓰는 모듈 */
const mod = flowOf('m', '모듈', [node('ms', 'start', {}), node('mc', 'condition', { branches: [{ name: '회원', rows: [{ target: 'member_no', op: 'not_empty', value: '' }] }] }), node('mm', 'message', { text: '{member_no}님' }), node('me', 'end', { result: '완료' })]);
const caller = (id: string, makes: boolean) => flowOf(id, '일반', [node(`${id}s`, 'start', { intent: '' }), ...(makes ? [node(`${id}set`, 'set', { key: 'member_no', value: '1' })] : []), node(`${id}call`, 'module', { module: 'm' })]);
const texts = (bot: Bot) => problems(mod, bot).map((p) => `${p.level}:${p.text}`);

test('모듈 바깥 변수 — 모든 부르는 곳이 만들면 문제 없음, 일부만 만들면 경고, 아무도 안 만들면 오류', () => {
  const all = botOf([mod, caller('A', true), caller('B', true)]);
  assert.deepEqual(allVars(mod, all).member_no.outer, { flows: ['A', 'B'], missing: [] });
  assert.ok(!texts(all).some((t) => t.includes('member_no')), texts(all).join(' / '));

  const some = botOf([mod, caller('A', true), caller('B', false)]);
  const t = texts(some).filter((x) => x.includes('member_no'));
  assert.ok(t.length >= 2 && t.every((x) => x.startsWith('warn:') && x.includes('「B」에서 부르면 없습니다')), t.join(' / '));

  const none = botOf([mod, caller('B', false)]);
  assert.ok(texts(none).some((x) => x.startsWith('err:') && x.includes('「member_no」가 없습니다')));
  const lonely = botOf([mod]);
  assert.ok(texts(lonely).some((x) => x.startsWith('err:') && x.includes('이 모듈을 부르는 시나리오가 없습니다')));
});

test('모듈 바깥 변수 — 호출 노드보다 뒤에서 만든 변수는 인정하지 않고, 등록 안내도 하지 않음', () => {
  const late = flowOf('L', '일반', [node('Ls', 'start', { intent: '' }), node('Lcall', 'module', { module: 'm' }), node('Lset', 'set', { key: 'member_no', value: '1' })]);
  assert.equal(allVars(mod, botOf([mod, late])).member_no, undefined);
  const bot = botOf([mod, caller('A', true)]);
  assert.ok(!problems(mod, bot).some((p) => p.level === 'info' && p.text.includes('member_no')));
});

test('모듈 바깥 변수 — 부르는 쪽도 모듈이면 그 바깥 변수까지, 돌고 도는 호출에서 멈춤', () => {
  const mid = flowOf('mid', '모듈', [node('xs', 'start', {}), node('xcall', 'module', { module: 'm' }), node('xe', 'end', { result: '완료' })]);
  const top = flowOf('T', '일반', [node('Ts', 'start', { intent: '' }), node('Tset', 'set', { key: 'member_no', value: '1' }), node('Tcall', 'module', { module: 'mid' })]);
  assert.deepEqual(allVars(mod, botOf([mod, mid, top])).member_no.outer?.missing, []);
  const loop = flowOf('m', '모듈', [...mod.graph.nodes, node('mloop', 'module', { module: 'mid' })]);
  assert.doesNotThrow(() => allVars(loop, botOf([loop, mid, top])));
});

test('넘어오는 흐름의 변수도 바깥 변수 — 넘어오는 곳이 모두 만들면 문제 없음, 일부만 만들면 「넘어오면 없습니다」 경고', () => {
  /** 상담사 연결처럼 다른 흐름이 넘어와 member_no 를 넘기는 흐름 */
  const desk = flowOf('H', '상담사', [node('Hs', 'start', { event: '' }), node('Hh', 'handoff', { message: '연결', pass: ['member_no'] })]);
  const jumper = (id: string, makes: boolean) => flowOf(id, '일반', [node(`${id}s`, 'start', { intent: '' }), ...(makes ? [node(`${id}set`, 'set', { key: 'member_no', value: '1' })] : []), node(`${id}j`, 'jump', { flow: 'H' })]);
  const deskTexts = (bot: Bot) => problems(desk, bot).map((p) => `${p.level}:${p.text}`).filter((x) => x.includes('member_no'));

  const all = botOf([desk, jumper('A', true), jumper('B', true)]);
  assert.deepEqual(allVars(desk, all).member_no.outer, { flows: ['A', 'B'], missing: [], jump: true });
  assert.deepEqual(deskTexts(all), []);

  const some = deskTexts(botOf([desk, jumper('A', true), jumper('B', false)]));
  assert.ok(some.length === 1 && some[0].startsWith('warn:') && some[0].includes('「B」에서 넘어오면 없습니다'), some.join(' / '));
  // 넘어오는 곳이 없으면 지금처럼 다른 흐름에서 만든다는 안내
  assert.equal(allVars(desk, botOf([desk])).member_no, undefined);
});
