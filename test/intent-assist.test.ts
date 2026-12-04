// 인텐트 보조 — 낱말 비교로도 문서로도 못 알아들은 말만 언어 모델에게 고르게 하고, 고른 것은 되묻는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ClaudeIntentPicker, FakeIntentPicker } from '../src/llm/intent.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { fixture, serve, talk, testKnowledge } from './helpers.ts';

const withPicker = (picker: FakeIntentPicker) => serve(fixture(), undefined, testKnowledge(new MemoryStore(), { intentPicker: picker }));

test('못 알아들은 말을 언어 모델이 고르면 바로 시작하지 않고 되묻는다 — 맞다고 하면 그 시나리오를 시작한다', async () => {
  const picker = new FakeIntentPicker((said) => (said.includes('다른 날') ? '예약 변경' : null));
  const { app } = await withPicker(picker);
  const t = await talk(app);

  const asked = await t.say('잡아 둔 거 다른 날로 미뤄 주실래요');

  assert.deepEqual(asked.messages.at(-1), { index: 1, type: 'bot', text: '혹시 「예약 변경」을 도와드릴까요?', replies: ['네, 맞아요', '아니에요'] });
  const started = await t.choose('네, 맞아요');
  assert.equal(started.wait?.type, 'form');
});

test('언어 모델이 「없음」이면 지금처럼 「못 알아들었을 때」 흐름으로 간다', async () => {
  const picker = new FakeIntentPicker(() => null);
  const { app } = await withPicker(picker);
  const t = await talk(app);

  await t.say('오늘 점심 뭐 먹지?');

  assert.equal(picker.calls.length, 1);
  assert.equal(t.botTexts().at(-1), '죄송해요, 그 부분은 제가 정확히 안내해 드리기 어려워요. 다르게 물어봐 주시거나 「상담사」라고 하시면 연결해 드릴게요.');
});

test('목록 밖의 이름이나 갈 곳이 없는 인텐트는 고를 수 없다', async () => {
  const picker = new FakeIntentPicker((_said, intents) => {
    assert.ok(!intents.some((i) => i.name === '환불 요청'), '시나리오도 간편 답변도 없는 「환불 요청」은 목록에 없다');
    return '없는 인텐트';
  });
  const { app } = await withPicker(picker);
  const t = await talk(app);

  const answered = await t.say('오늘 점심 뭐 먹지?');

  assert.equal(answered.wait, null);
});

test('낱말 비교로 확신하는 말, 문서로 답할 말, 시나리오 중간의 말에는 인텐트 보조를 부르지 않는다', async () => {
  const picker = new FakeIntentPicker(() => '회의실 예약');
  const { app } = await withPicker(picker);
  const t = await talk(app);

  await t.say('예약 변경할게요');
  await t.say('오늘 점심 뭐 먹지?'); // 폼을 기다리는 중 — 시나리오 중간
  const fresh = await talk(app);
  await fresh.say('취소 수수료 있어요?');

  assert.equal(picker.calls.length, 0);
});

test('고객이 친 번호는 가려서 인텐트 보조에 보낸다', async () => {
  const picker = new FakeIntentPicker(() => null);
  const { app } = await withPicker(picker);
  const t = await talk(app);

  await t.say('010-2222-3333 이거 어떻게 해요');

  assert.ok(picker.calls.every((q) => !q.includes('2222')), picker.calls.join(' / '));
});

test('Claude 인텐트 보조: 고를 수 있는 이름만 enum 으로 주고(없음 포함), 고른 것을 읽는다', async () => {
  const sent: Record<string, unknown>[] = [];
  const fetchFn = (async (_url: unknown, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: '{"intent":"예약 변경"}' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 300, output_tokens: 10 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const picker = new ClaudeIntentPicker({ apiKey: 'k', model: 'claude-opus-5-5', timeoutMs: 5000, fetch: fetchFn });

  const r = await picker.pick({ utterance: '날짜 미뤄 주세요', intents: [{ name: '예약 변경', desc: '', examples: ['예약 바꾸고 싶어요'] }] });

  assert.equal(r.intent, '예약 변경');
  const format = (sent[0].output_config as { format: { schema: { properties: { intent: { enum: string[] } } } } }).format;
  assert.deepEqual(format.schema.properties.intent.enum, ['예약 변경', '없음']);
  assert.equal(sent[0].fallbacks, 'default');
});
