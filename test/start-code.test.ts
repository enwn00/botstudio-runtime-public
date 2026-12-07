// 시작 코드 — 챗봇을 연 주소(?start=…)나 봇 테스트의 입력값이 켜 둔 시나리오의 「시작 코드」와 맞으면 그 시나리오로, 없으면 기본 시작 인사로 대화를 연다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PreviewView } from '../src/conversation.ts';
import { problems } from '../src/engine/rules.ts';
import type { Bot, Flow, GNode } from '../src/engine/types.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { SECRET, fixture, serve } from './helpers.ts';

const headers = { 'x-internal-secret': SECRET };

/** 예약 변경 시나리오의 시작 노드에 시작 코드를 넣은 스냅샷 */
function withCode(code: string): Snapshot {
  const s = fixture();
  const start = s.flows.find((f) => f.id === 'f_change')!.graph.nodes.find((n) => n.type === 'start')!;
  start.cfg = { ...start.cfg, startCode: code };
  return s;
}

test('미리보기: 시작 코드가 맞으면 그 시나리오로, 맞는 것이 없으면 기본 시작 인사로 시작한다', async () => {
  const { app } = await serve();
  const draft = withCode('change') as Partial<Snapshot>;
  delete draft.release;
  const open = async (startCode: string) => {
    const res = await app.inject({ method: 'POST', url: '/internal/preview/sessions', headers, payload: { snapshot: draft, startCode } });
    assert.equal(res.statusCode, 201, res.body);
    return (res.json() as PreviewView).debug.trace;
  };
  const hit = await open('change');
  assert.ok(hit.some((t) => t.kind === '시작 코드' && t.text === '「change」 → 「예약 변경」'), JSON.stringify(hit));
  assert.ok(hit.some((t) => t.kind === '시작' && t.text === '「예약 변경」'));

  const miss = await open('nope');
  assert.ok(miss.some((t) => t.kind === '시작 코드' && t.text.includes('기본 시작 인사')));
  assert.ok(miss.some((t) => t.kind === '시작' && t.text === '「시작 인사」'));
});

test('공개 대화: 주소의 시작 코드가 맞으면 인트로 대신 그 시나리오로 열고, 없거나 모양이 틀리면 평소처럼 연다', async () => {
  const { app } = await serve(withCode('change'));
  const open = async (payload?: Record<string, unknown>) => {
    const res = await app.inject({ method: 'POST', url: '/v1/bots/b1/sessions', ...(payload ? { payload } : {}) });
    assert.equal(res.statusCode, 201, res.body);
    return res.json() as { messages: unknown[] };
  };
  assert.ok((await open({ startCode: 'change' })).messages.length > 0);
  // 이 봇은 인트로를 쓴다 — 평소에는 빈 대화로 열린다
  assert.equal((await open()).messages.length, 0);
  assert.equal((await open({ startCode: 'nope' })).messages.length, 0);
  assert.equal((await open({ startCode: '<script>' })).messages.length, 0);
});

test('검사: 시작 코드 모양이 틀리면 오류, 다른 시나리오와 겹치면 경고', () => {
  const node = (id: string, cfg: Record<string, unknown>): GNode => ({ id, type: 'start', title: id, cfg, x: 0, y: 0 } as GNode);
  const flow = (id: string, code: string): Flow => ({ id, name: id, kind: '일반', active: true, graph: { nodes: [node(`${id}s`, { intent: '', startCode: code })], edges: [] } } as unknown as Flow);
  const bot = (flows: Flow[]): Bot => ({ id: 'b', name: 'b', desc: '', channels: [], created: null, intents: [], entities: [], nlu: { ok: 0.6, ask: 0.4 }, contexts: [], flows, tools: [] } as unknown as Bot);
  const texts = (f: Flow, b: Bot) => problems(f, b).filter((p) => p.text.includes('시작 코드')).map((p) => `${p.level}:${p.text}`);

  const a = flow('A', 'event'), b = flow('B', 'event'), c = flow('C', 'other'), bad = flow('D', '한글 코드');
  assert.deepEqual(texts(a, bot([a, b])), ['warn:「As」: 시작 코드 「event」를 「B」도 씁니다 — 대화는 그중 하나로만 시작합니다. 코드를 다르게 해 주세요']);
  assert.deepEqual(texts(a, bot([a, c])), []);
  assert.equal(texts(bad, bot([bad]))[0]?.startsWith('err:'), true);
});
