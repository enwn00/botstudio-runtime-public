// AI 봇 만들기 반복 뼈대 — 흉내 모델로만 시험한다(실제 API 를 부르지 않는다).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AI_LIMITS, runAgent, type AiLimits } from '../src/ai-builder/loop.ts';
import { mockModel, mockScriptFor, type MockStep } from '../src/ai-builder/mock.ts';
import { showPlanTool, type Plan } from '../src/ai-builder/tools.ts';

const ask = (text: string) => [{ role: 'user' as const, content: text }];

async function run(script: MockStep[], opts: { limits?: AiLimits; maxRetries?: number; signal?: AbortSignal } = {}) {
  const model = mockModel(script, { maxRetries: opts.maxRetries ?? 0 });
  const plans: Plan[] = [];
  const result = await runAgent({
    client: model.client,
    system: '시험',
    messages: ask('환불 문의 봇을 만들어 줘'),
    tools: [showPlanTool((p) => { plans.push(p); })],
    limits: opts.limits,
    signal: opts.signal,
  });
  return { ...result, plans, requests: model.requests };
}

const planCall = { name: 'show_plan', input: { summary: '시험 봇', items: [{ kind: 'intent', name: '인사' }] } };
const toolResults = (body: Record<string, unknown>) =>
  (body.messages as { role: string; content: unknown }[]).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b: { type?: string }) => b.type === 'tool_result');

test('흉내 대본(환불)이 계획 → 끝까지 돈다', async () => {
  const r = await run([mockScriptFor('환불 문의 봇')[0], { text: '끝' }]);
  assert.equal(r.stop.reason, 'done');
  assert.equal(r.calls, 2);
  assert.equal(r.toolRounds, 1);
  assert.equal(r.plans.length, 1);
  assert.equal(r.plans[0].summary, '환불 문의 봇');
  assert.deepEqual(r.usage, { input: 2000, output: 400, cacheRead: 0, cacheWrite: 0, total: 2400 });
  // 두 번째 요청에 도구 결과가 실려 간다
  const results = toolResults(r.requests[1]);
  assert.equal(results.length, 1);
  assert.match(JSON.stringify(results[0]), /관리자가 확인할 때까지/);
  // 대화 기록: 사용자 → 모델(도구 호출) → 도구 결과 → 모델(끝)
  assert.deepEqual(r.messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
  assert.equal(r.final?.stop_reason, 'end_turn');
});

test('요청 모양 — 모델 · max_tokens 16000 · 적응형 생각 · effort 명시 · tool_choice auto, fallbacks · task budget 없음', async () => {
  const r = await run([{ text: '안녕하세요' }]);
  const body = r.requests[0];
  assert.equal(body.model, 'claude-opus-5-5');
  assert.equal(body.max_tokens, 16000);
  assert.deepEqual(body.thinking, { type: 'adaptive' });
  assert.deepEqual(body.output_config, { effort: 'medium' });
  assert.deepEqual(body.tool_choice, { type: 'auto' });
  assert.equal(body.fallbacks, undefined);
  assert.equal(JSON.stringify(body).includes('task_budget'), false);
  assert.equal((body.tools as { name: string; strict?: boolean }[])[0].name, 'show_plan');
  assert.equal((body.tools as { strict?: boolean }[])[0].strict, true);
});

test('도구 반복 상한 — 40번 실행하고 41번째 차례는 실행하지 않고 멈춘다', async () => {
  const script: MockStep[] = Array.from({ length: 60 }, () => ({ tools: [planCall], usage: { input: 10, output: 10 } }));
  const r = await run(script);
  assert.equal(r.stop.reason, 'tool_limit');
  assert.equal(r.stop.message, '도구 반복 상한에 닿아 멈췄습니다.');
  assert.equal(r.toolRounds, AI_LIMITS.maxToolRounds);
  assert.equal(r.plans.length, 40);
  assert.equal(r.calls, 41);
  assert.equal(r.requests.length, 41);
});

test('토큰 상한 — 합계가 넘으면 그 차례 도구를 실행하지 않고 다음 요청을 보내지 않는다', async () => {
  const script: MockStep[] = Array.from({ length: 10 }, () => ({ tools: [planCall], usage: { input: 90_000, output: 5_000, cacheRead: 5_000 } }));
  const r = await run(script);
  assert.equal(r.stop.reason, 'token_limit');
  assert.equal(r.stop.message, '토큰 상한에 닿아 멈췄습니다.');
  assert.equal(r.calls, 3); // 100k · 200k · 300k(상한) — 세 번째 응답의 도구는 돌지 않는다
  assert.equal(r.plans.length, 2);
  assert.equal(r.usage.total, 300_000);
  assert.equal(r.requests.length, 3);
});

test('상한은 설정으로 바꿀 수 있다 — 작은 토큰 상한', async () => {
  const r = await run([{ tools: [planCall] }, { tools: [planCall] }], { limits: { ...AI_LIMITS, maxTotalTokens: 1000 } });
  assert.equal(r.stop.reason, 'token_limit');
  assert.equal(r.plans.length, 0);
});

test('거절 — 도구 호출이 함께 와도 실행하지 않고 멈추며 category 를 알린다', async () => {
  const r = await run([{ text: '…', tools: [planCall], stop: 'refusal', category: 'cyber' }, { text: '불리면 안 됨' }]);
  assert.equal(r.stop.reason, 'refusal');
  assert.equal(r.stop.category, 'cyber');
  assert.equal(r.plans.length, 0);
  assert.equal(r.requests.length, 1); // 다른 모델로 다시 보내지 않는다
});

test('거절 category 를 모르면 null', async () => {
  const r = await run([{ stop: 'refusal' }]);
  assert.equal(r.stop.reason, 'refusal');
  assert.equal(r.stop.category, null);
});

test('잘림(max_tokens) — 그 차례 도구를 실행하지 않고 멈춘다', async () => {
  const r = await run([{ tools: [planCall], stop: 'max_tokens' }, { text: '불리면 안 됨' }]);
  assert.equal(r.stop.reason, 'max_tokens');
  assert.equal(r.plans.length, 0);
  assert.equal(r.requests.length, 1);
});

test('API 오류 — SDK 가 다시 시도한 뒤에도 실패하면 멈추고 상태를 알린다', async () => {
  const r = await run([{ error: 529 }, { error: 529 }, { error: 529 }, { text: '불리면 안 됨' }], { maxRetries: 2 });
  assert.equal(r.stop.reason, 'api_error');
  assert.equal(r.stop.status, 529);
  assert.equal(r.requests.length, 3); // 처음 + 다시 시도 2번
  assert.equal(r.calls, 0);
});

test('API 오류가 한 번이면 SDK 재시도로 이어 간다', async () => {
  const r = await run([{ error: 429 }, { text: '됐습니다' }], { maxRetries: 2 });
  assert.equal(r.stop.reason, 'done');
  assert.equal(r.requests.length, 2);
});

test('도구 중간에 API 오류가 나도 그때까지의 사용량 · 대화는 남는다', async () => {
  const r = await run([{ tools: [planCall] }, { error: 400 }]);
  assert.equal(r.stop.reason, 'api_error');
  assert.equal(r.stop.status, 400);
  assert.equal(r.usage.total, 1200);
  assert.equal(r.plans.length, 1);
  assert.deepEqual(r.messages.map((m) => m.role), ['user', 'assistant', 'user']);
});

test('멈추기 — 신호를 끊으면 cancelled', async () => {
  const ctrl = new AbortController();
  const model = mockModel([{ tools: [planCall] }, { tools: [planCall] }, { text: '끝' }], { maxRetries: 0 });
  const r = await runAgent({
    client: model.client, system: '시험', messages: ask('예약 변경'), signal: ctrl.signal,
    tools: [showPlanTool(() => { ctrl.abort(); })],
  });
  assert.equal(r.stop.reason, 'cancelled');
  assert.ok(model.requests.length <= 2);
});

test('도구 입력이 맞지 않으면 오류 결과를 돌려주고 반복은 이어 간다', async () => {
  const r = await run([{ tools: [{ name: 'show_plan', input: { summary: '', items: [] } }] }, { text: '고쳤습니다' }]);
  assert.equal(r.stop.reason, 'done');
  assert.equal(r.plans.length, 0);
  const [result] = toolResults(r.requests[1]) as { is_error?: boolean }[];
  assert.equal(result.is_error, true);
});

test('흉내 대본 고르기 — 예약 · 맞는 것 없음', async () => {
  assert.match(JSON.stringify(mockScriptFor('예약 변경 봇')), /예약 변경 봇/);
  const r = await run(mockScriptFor('날씨 봇'));
  assert.equal(r.stop.reason, 'done');
  assert.equal(r.calls, 1);
  assert.equal(r.plans.length, 0);
});
