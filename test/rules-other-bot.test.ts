// 「문제」 검사는 넘겨받은 봇의 등록 도구로 본다 — 봇 목록의 「오류 N건」처럼 지금 고른 봇이 아닌 봇을 검사할 때.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partById, portsOf } from '../src/engine/catalog.ts';
import { withBot } from '../src/engine/context.ts';
import { problems, varsProduced } from '../src/engine/rules.ts';
import type { ApiTool, Bot, Flow, GNode } from '../src/engine/types.ts';

const tool = (id: string): ApiTool => ({ id, name: `${id} 도구`, desc: '', method: 'GET', url: 'https://api.example.test/x', inputs: [], outputs: [{ key: `${id}_out`, label: '받은 값', type: 'text', path: 'v' }] });
const node: GNode = { id: 't', type: 'tool', title: '조회', cfg: { part: 'other_lookup', inputs: {} }, x: 0, y: 0 } as GNode;
const flow = { id: 'f1', name: '조회', kind: '시나리오', active: true, graph: { nodes: [{ id: 's', type: 'start', title: '시작', cfg: { intent: '' }, x: 0, y: 0 }, node], edges: [{ id: 'e', from: 's', port: '다음', to: 't' }] } } as unknown as Flow;
const botOf = (id: string, tools: ApiTool[]): Bot => ({ id, name: id, desc: '', channels: [], created: null, intents: [], entities: [], nlu: { ok: 0.6, ask: 0.4 }, contexts: [], flows: [flow], tools } as unknown as Bot);

test('다른 봇 검사 — 지금 고른 봇에 없는 도구도 그 봇의 등록 도구면 「도구가 없습니다」로 세지 않는다', () => {
  const here = botOf('b1', [tool('mine')]), other = botOf('b2', [tool('other_lookup')]);
  withBot(here, () => {
    assert.equal(partById('other_lookup'), undefined, '인자 없이 부르면 지금 고른 봇 기준');
    assert.ok(partById('other_lookup', other.tools));
    const texts = problems(flow, other).map((p) => p.text);
    assert.ok(!texts.some((t) => t.includes('도구')), texts.join(' / '));
    assert.deepEqual(portsOf(node, other.flows, other.tools), partById('other_lookup', other.tools)!.results);
    assert.deepEqual(varsProduced(node, other).map((v) => v.key), ['other_lookup_out']);
    assert.ok(problems(flow, here).some((p) => p.text.includes('도구를 고르지 않았습니다') || p.text.includes('도구가 없습니다')), '지금 봇에는 없는 도구');
  });
});
