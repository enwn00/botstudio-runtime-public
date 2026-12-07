// AI 봇 만들기 Ollama 모드(AIB-04) — Messages API ↔ Ollama /api/chat 옮기기, 그리고 가짜 Ollama 로 계획 → 확인 → 초안까지.
// 실제 Ollama 로 끝까지 돌린 기록은 시험이 아니라 손으로 잰다(작업 보고).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { NOT_CONFIRMED } from '../src/ai-builder/builder-tools.ts';
import { fromOllamaReply, ollamaModel, toOllamaRequest } from '../src/ai-builder/ollama-model.ts';
import { AiRuns } from '../src/ai-builder/runs.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { SECRET, testKnowledge } from './helpers.ts';

const LINK = { url: 'http://api.test/api/v1/ai-agent', token: 'aib_' + 'a'.repeat(48) };
const OLLAMA = 'http://ollama.test:11434';

test('요청 옮기기 — 시스템 · 도구(function) · 모델이 부른 도구(tool_calls) · 도구 결과(role tool), 생각은 끄고 문맥 길이를 정한다', () => {
  const req = toOllamaRequest({
    model: 'claude-opus-5-5', max_tokens: 16_000, thinking: { type: 'adaptive' }, system: '너는 도우미다.',
    tools: [{ name: 'read_bot', description: '봇을 읽는다', input_schema: { type: 'object', properties: {}, additionalProperties: false, required: [] }, strict: true }],
    messages: [
      { role: 'user', content: '환불 봇' },
      { role: 'assistant', content: [{ type: 'thinking', thinking: '...' }, { type: 'text', text: '읽습니다.' }, { type: 'tool_use', id: 't1', name: 'read_bot', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{"name":"봇"}' }, { type: 'tool_result', tool_use_id: 'x', content: [{ type: 'text', text: '막힘' }], is_error: true }, { type: 'text', text: '확인' }] },
    ],
  }, { model: 'qwen3:8b', numCtx: 16_384 });
  assert.equal(req.model, 'qwen3:8b');
  assert.deepEqual([req.stream, req.think, req.options.num_ctx, req.options.num_predict], [false, false, 16_384, 4096]);
  assert.deepEqual(req.tools, [{ type: 'function', function: { name: 'read_bot', description: '봇을 읽는다', parameters: { type: 'object', properties: {}, additionalProperties: false, required: [] } } }]);
  assert.deepEqual(req.messages, [
    { role: 'system', content: '너는 도우미다.' },
    { role: 'user', content: '환불 봇' },
    { role: 'assistant', content: '읽습니다.', tool_calls: [{ function: { name: 'read_bot', arguments: {} } }] },
    { role: 'tool', tool_name: 'read_bot', content: '{"name":"봇"}' },
    { role: 'tool', tool_name: '', content: '오류: 막힘' },
    { role: 'user', content: '확인' },
  ]);
});

test('답 옮기기 — tool_calls 는 tool_use(글 인자도 풀어서), 출력 상한에서 끊기면 max_tokens, 생각 표시는 걷어 낸다', () => {
  let n = 0;
  const next = () => `toolu_${++n}`;
  const withTools = fromOllamaReply({ model: 'qwen3:8b', message: { content: '<think>음</think>계획입니다.', tool_calls: [{ function: { name: 'show_plan', arguments: '{"summary":"환불"}' } }, { function: { name: 'read_bot', arguments: {} } }] }, done_reason: 'stop', prompt_eval_count: 900, eval_count: 50 }, { id: 'm1', nextToolId: next });
  assert.equal(withTools.stop_reason, 'tool_use');
  assert.deepEqual(withTools.content, [
    { type: 'text', text: '계획입니다.', citations: null },
    { type: 'tool_use', id: 'toolu_1', name: 'show_plan', input: { summary: '환불' } },
    { type: 'tool_use', id: 'toolu_2', name: 'read_bot', input: {} },
  ]);
  assert.deepEqual([withTools.usage.input_tokens, withTools.usage.output_tokens], [900, 50]);
  assert.equal(fromOllamaReply({ message: { content: '길게…' }, done_reason: 'length' }, { id: 'm2', nextToolId: next }).stop_reason, 'max_tokens');
  assert.equal(fromOllamaReply({ message: { content: '끝' }, done_reason: 'stop' }, { id: 'm3', nextToolId: next }).stop_reason, 'end_turn');
});

/** 가짜 Ollama — 차례마다 정해 둔 답(tool_calls)을 Ollama 모양으로 돌려준다. 받은 요청을 적어 둔다 */
function fakeOllama(turns: ({ content?: string; tools?: { name: string; arguments: unknown }[] } | { status: number })[]) {
  const requests: Record<string, unknown>[] = [];
  let at = 0;
  const fetchImpl: typeof fetch = async (url, init) => {
    if (String(url).endsWith('/api/tags')) return new Response(JSON.stringify({ models: [] }), { status: 200 });
    requests.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    const t = turns[at++] ?? { content: '끝났습니다.' };
    if ('status' in t) return new Response('{"error":"model runner crashed"}', { status: t.status });
    return new Response(JSON.stringify({ model: 'qwen3:8b', message: { role: 'assistant', content: t.content ?? '', tool_calls: (t.tools ?? []).map((c) => ({ function: c })) }, done_reason: 'stop', prompt_eval_count: 1000, eval_count: 100 }), { status: 200 });
  };
  return { fetchImpl, requests };
}

/** 가짜 설계 서비스 — 읽기 · 엔터티 저장만 */
function fakeAgentApi() {
  const seen: string[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname.replace('/api/v1/ai-agent/bots/bot_1', '');
    seen.push(`${init?.method ?? 'GET'} ${path}`);
    const data = path === '/entities' ? { added: ['order_no'] } : { name: '시험 봇', intents: [], entities: [], flows: [], knowledge: [], evals: [] };
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, seen };
}

const ENTITY = { entities: [{ id: 'order_no', name: '주문번호', type: 'regex', values: [], pattern: '[0-9]+' }] };
const PLAN = { summary: '환불 봇', items: [{ kind: 'entity', name: '주문번호' }] };

test('Ollama 모드로 계획 → 확인 → 초안 — 확인 전 쓰기는 같은 문장으로 막히고, 설계 서비스는 부르지 않는다', async () => {
  const ollama = fakeOllama([
    { tools: [{ name: 'save_entities', arguments: ENTITY }] }, // 계획보다 먼저 쓰려 함 → 거절
    { content: '계획입니다.', tools: [{ name: 'read_bot', arguments: {} }, { name: 'show_plan', arguments: PLAN }] },
    { tools: [{ name: 'save_entities', arguments: ENTITY }] }, // 확인 뒤
    { content: '초안을 만들었습니다.' },
  ]);
  const api = fakeAgentApi();
  const store = new MemoryStore();
  const runs = new AiRuns(store, { agentFetch: api.fetchImpl, ollama: { url: OLLAMA, model: 'qwen3:8b', fetchImpl: ollama.fetchImpl } });
  const { id, done } = await runs.start({ botId: 'bot_1', prompt: '환불 봇', mode: 'ollama', agent: LINK });
  await done;
  const waiting = (await store.aiRun(id))!;
  const ws = waiting.state as { waitingFor: string; mode: string; events: { type: string; ok?: boolean; line?: string }[] };
  assert.deepEqual([waiting.status, ws.waitingFor, ws.mode], ['waiting', 'confirm', 'ollama']);
  assert.deepEqual(api.seen, ['GET '], '확인 전에는 읽기만');
  assert.ok(ws.events.some((e) => e.ok === false && e.line!.includes('계획을 확인하기 전에는')));
  // 거절은 도구 결과(role tool, 「오류:」)로 모델에게 갔다
  const second = ollama.requests[1].messages as { role: string; content: string }[];
  assert.ok(second.some((m) => m.role === 'tool' && m.content.startsWith('오류: ') && m.content.includes(NOT_CONFIRMED)));

  await (await runs.continue(id, { kind: 'confirm', agent: LINK })).done;
  const run = (await store.aiRun(id))!;
  const state = run.state as { stop: { reason: string } | null; report: { entities: string[]; summary: string }; usage: { input: number; output: number }; calls: number };
  assert.deepEqual(api.seen, ['GET ', 'POST /entities', 'GET ']);
  assert.deepEqual(state.report.entities, ['order_no']);
  assert.match(state.report.summary, /초안을 만들었습니다/);
  assert.equal(state.calls, 4);
  assert.deepEqual([state.usage.input, state.usage.output], [4000, 400]);
  // 둘째 요청부터 Tool Runner 는 새 메시지만 보내지만(thread continue), Ollama 에는 대화 전체가 간다
  const third = ollama.requests[2].messages as { role: string; content: string; tool_name?: string }[];
  assert.deepEqual(third.map((m) => m.role).slice(0, 2), ['system', 'user']);
  assert.ok(third.some((m) => m.role === 'tool' && m.tool_name === 'show_plan'));
  // 모든 요청이 같은 모델 · 문맥 길이 · 도구 묶음을 싣는다
  assert.ok(ollama.requests.every((r) => r.model === 'qwen3:8b' && (r.options as { num_ctx: number }).num_ctx === 16_384 && (r.tools as unknown[]).length >= 10));
});

test('Ollama 모드에도 도구 반복 상한이 그대로 걸리고, Ollama 오류는 다시 시도한 뒤 멈춘다', async () => {
  const loop = fakeOllama(Array.from({ length: 10 }, () => ({ tools: [{ name: 'read_bot', arguments: {} }] })));
  const store = new MemoryStore();
  const runs = new AiRuns(store, { agentFetch: fakeAgentApi().fetchImpl, limits: { maxTokensPerCall: 4000, maxToolRounds: 2, maxTotalTokens: 300_000 }, ollama: { url: OLLAMA, model: 'qwen3:8b', fetchImpl: loop.fetchImpl } });
  const a = await runs.start({ botId: 'bot_1', prompt: '환불 봇', mode: 'ollama', agent: LINK });
  await a.done;
  assert.equal(((await store.aiRun(a.id))!.state as { stop: { reason: string } }).stop.reason, 'tool_limit');
  assert.equal(loop.requests.length, 3);

  const broken = fakeOllama([{ status: 500 }, { status: 500 }, { status: 500 }]);
  const store2 = new MemoryStore();
  const runs2 = new AiRuns(store2, { ollama: { url: OLLAMA, model: 'qwen3:8b', fetchImpl: broken.fetchImpl } });
  const b = await runs2.start({ botId: 'bot_1', prompt: '환불 봇', mode: 'ollama' });
  await b.done;
  const stop = ((await store2.aiRun(b.id))!.state as { stop: { reason: string; message: string; status: number } }).stop;
  assert.deepEqual([stop.reason, stop.status], ['api_error', 500]);
  assert.match(stop.message, /모델 API 오류/);
  assert.equal(broken.requests.length, 2, '한 번 다시 시도한다');
});

test('없는 모델이면 Ollama 의 404 를 그대로 알린다', async () => {
  const { client } = ollamaModel({ url: OLLAMA, model: 'nope:1b', fetchImpl: async () => new Response('{"error":"model not found"}', { status: 404 }) }, { maxRetries: 0 });
  await assert.rejects(client.beta.messages.create({ model: 'x', max_tokens: 10, messages: [{ role: 'user', content: '안녕' }] }), /모델 nope:1b 이 이 컴퓨터에 있는지/);
});

test('내부 API — ollama 모드는 Ollama 가 켜져 있을 때만 시작한다', async () => {
  const store = new MemoryStore();
  const make = (on: boolean) => buildApp({
    store, internalSecret: SECRET, knowledge: testKnowledge(store),
    aiRuns: new AiRuns(store, { ollama: { url: OLLAMA, model: 'qwen3:8b', fetchImpl: fakeOllama([{ content: '안녕하세요' }]).fetchImpl } }),
    aiBuilder: { ollamaUrl: OLLAMA, ollamaModel: 'qwen3:8b', fetchImpl: async () => (on ? new Response('{}', { status: 200 }) : Promise.reject(new Error('꺼짐'))) },
  });
  const post = (app: ReturnType<typeof buildApp>) => app.inject({ method: 'POST', url: '/internal/ai-builder/runs', headers: { 'x-internal-secret': SECRET }, payload: { botId: 'bot_1', prompt: '환불 봇', mode: 'ollama' } });
  const off = await post(make(false));
  assert.equal(off.statusCode, 422);
  assert.match(off.json().message, /Ollama 가 꺼져 있습니다/);
  assert.equal((await post(make(true))).statusCode, 202);
});
