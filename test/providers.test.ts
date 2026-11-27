// 바깥 제공자와의 계약 — 실제로 부르지 않고, 가짜 fetch 로 보내는 요청의 모양과 받는 응답 읽기를 본다.
// Claude: https://platform.claude.com/docs/en/build-with-claude/search-results · Voyage: https://docs.voyageai.com/reference/embeddings-api
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EmbeddingError, OllamaEmbedder, VoyageEmbedder } from '../src/knowledge/embedder.ts';
import type { Hit } from '../src/knowledge/search.ts';
import { ClaudeAnswerer } from '../src/llm/claude.ts';

interface Sent { url: string; headers: Headers; body: Record<string, unknown> }

/** 보낸 요청을 모으고 정해 둔 응답을 돌려주는 fetch */
function fakeFetch(respond: (sent: Sent) => Response) {
  const sent: Sent[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const s: Sent = { url: String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body ?? '{}')) };
    sent.push(s);
    return respond(s);
  }) as typeof fetch;
  return { fn, sent };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const hits: Hit[] = [
  { chunk: { id: 'refund_policy#3', doc: 'refund_policy', heading: '환불 규정 › 제2조 예약 변경 · 취소 수수료', text: '24시간 전까지는 무료입니다.', hash: 'a'.repeat(64) }, title: '환불 규정', cosine: 0.7, bm25: 3, rrf: 0.03, coverage: 1, specific: true },
  { chunk: { id: 'usage_guide#3', doc: 'usage_guide', heading: '이용 안내 › 주차', text: '2시간 무료입니다.', hash: 'b'.repeat(64) }, title: '이용 안내', cosine: 0.4, bm25: 0, rrf: 0.02, coverage: 0, specific: false },
];

const message = (content: unknown[], stop_reason = 'end_turn', extra: Record<string, unknown> = {}) => json({
  id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content, stop_reason, stop_sequence: null,
  usage: { input_tokens: 812, output_tokens: 64 }, ...extra,
});
const cite = (index: number) => ({ type: 'search_result_location', cited_text: hits[index].chunk.text, source: `kb://${hits[index].chunk.id}`, title: hits[index].chunk.heading, search_result_index: index, start_block_index: 0, end_block_index: 1 });

const claude = (fn: typeof fetch) => new ClaudeAnswerer({ apiKey: 'test-key', model: 'claude-opus-5-5', effort: 'low', timeoutMs: 5000, fetch: fn });

test('Claude: 근거 조각을 search_result(인용 켬)로, 고객의 말을 자료로 넣고, 거절 대체와 effort 를 싣는다', async () => {
  const { fn, sent } = fakeFetch(() => message([{ type: 'text', text: '24시간 전까지는 무료예요.', citations: [cite(0)] }]));

  const result = await claude(fn).answer({ question: '취소 수수료 있어요?', hits });

  const [req] = sent;
  assert.match(req.url, /\/v1\/messages(\?beta=true)?$/);
  assert.equal(req.headers.get('authorization'), 'Bearer test-key');
  assert.match(req.headers.get('anthropic-beta') ?? '', /server-side-fallback-2026-07-01/);
  assert.equal(req.body.model, 'claude-opus-5-5');
  assert.equal(req.body.fallbacks, 'default');
  assert.deepEqual(req.body.output_config, { effort: 'low' });
  assert.match(String(req.body.system), /검색 결과\(search_result\)에 적힌 내용만으로 답합니다/);
  assert.equal('thinking' in req.body, false, 'Opus 5.5 는 생각을 끌 수 없어 thinking 을 보내지 않는다(effort 로 조절)');
  const content = (req.body.messages as { content: Record<string, unknown>[] }[])[0].content;
  assert.deepEqual(content[0], { type: 'search_result', source: 'kb://refund_policy#3', title: '환불 규정 › 제2조 예약 변경 · 취소 수수료', content: [{ type: 'text', text: '24시간 전까지는 무료입니다.' }], citations: { enabled: true } });
  assert.equal(content.at(-1)!.type, 'text');
  assert.match(String(content.at(-1)!.text), /고객의 말:\n"""\n취소 수수료 있어요\?\n"""/);

  assert.deepEqual(result, { kind: 'answered', text: '24시간 전까지는 무료예요.', cited: [0], model: 'claude-opus-5-5', ms: result.ms, usage: { input: 812, output: 64 } });
});

test('Claude: 인용이 없거나 NO_ANSWER 면 답하지 않는다', async () => {
  const noCitation = await claude(fakeFetch(() => message([{ type: 'text', text: '아마 무료일 거예요.' }])).fn).answer({ question: 'q', hits });
  const said = await claude(fakeFetch(() => message([{ type: 'text', text: 'NO_ANSWER' }])).fn).answer({ question: 'q', hits });

  assert.equal(noCitation.kind, 'no_answer');
  assert.match(noCitation.kind === 'no_answer' ? noCitation.reason : '', /인용이 없음/);
  assert.equal(said.kind, 'no_answer');
});

test('Claude: 거절(refusal)과 API 오류는 사람이 읽을 이유로 돌려준다', async () => {
  const refused = await claude(fakeFetch(() => message([], 'refusal', { stop_details: { type: 'refusal', category: 'cyber', explanation: null } })).fn).answer({ question: 'q', hits });
  const badKey = await claude(fakeFetch(() => json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401)).fn).answer({ question: 'q', hits });

  assert.deepEqual([refused.kind, refused.kind === 'refused' && refused.reason], ['refused', '모델이 거절함(cyber)']);
  assert.deepEqual([badKey.kind, badKey.kind === 'failed' && badKey.reason], ['failed', '모델 API 키가 맞지 않음(ANTHROPIC_API_KEY)']);
});

test('Voyage: 조각은 document, 질문은 query 로 보내고 받은 순서(index)대로 길이 1 벡터로 바꾼다', async () => {
  const { fn, sent } = fakeFetch((s) => json({ object: 'list', data: (s.body.input as string[]).map((_t, i) => ({ object: 'embedding', embedding: i === 0 ? [3, 4] : [0, 2], index: i })).reverse(), model: 'voyage-4', usage: { total_tokens: 8 } }));
  const voyage = new VoyageEmbedder({ apiKey: 'vk', model: 'voyage-4', dim: 2, fetch: fn });

  const [a, b] = await voyage.embed(['조각 하나', '조각 둘'], 'document');

  assert.equal(sent[0].url, 'https://api.voyageai.com/v1/embeddings');
  assert.equal(sent[0].headers.get('authorization'), 'Bearer vk');
  assert.deepEqual(sent[0].body, { input: ['조각 하나', '조각 둘'], model: 'voyage-4', input_type: 'document', output_dimension: 2 });
  assert.deepEqual([...a].map((x) => +x.toFixed(2)), [0.6, 0.8]);
  assert.deepEqual([...b], [0, 1]);
  assert.equal(voyage.key, 'voyage-4@2');
});

test('Voyage: 키가 틀리면 EmbeddingError 로 이유를 알린다', async () => {
  const voyage = new VoyageEmbedder({ apiKey: 'wrong', fetch: fakeFetch(() => json({ detail: 'Provided API key is invalid.' }, 401)).fn });

  await assert.rejects(voyage.embed(['q'], 'query'), (e: unknown) => e instanceof EmbeddingError && /401 로 답했습니다 — VOYAGE_API_KEY/.test(e.message));
});

test('Ollama: 이 컴퓨터의 /api/embed 로 보내고 받은 순서대로 길이 1 벡터로 바꾼다', async () => {
  const { fn, sent } = fakeFetch(() => json({ model: 'bge-m3', embeddings: [[3, 4], [0, 2]] }));
  const ollama = new OllamaEmbedder({ fetch: fn });

  const [a, b] = await ollama.embed(['조각 하나', '조각 둘']);

  assert.equal(sent[0].url, 'http://127.0.0.1:11434/api/embed');
  assert.deepEqual(sent[0].body, { model: 'bge-m3', input: ['조각 하나', '조각 둘'] });
  assert.deepEqual([...a].map((x) => +x.toFixed(2)), [0.6, 0.8]);
  assert.deepEqual([...b], [0, 1]);
  assert.equal(ollama.key, 'ollama:bge-m3');
});

test('Ollama: 모델을 받지 않았으면 EmbeddingError 로 ollama pull 을 알린다', async () => {
  const ollama = new OllamaEmbedder({ fetch: fakeFetch(() => json({ error: 'model "bge-m3" not found' }, 404)).fn });

  await assert.rejects(ollama.embed(['q']), (e: unknown) => e instanceof EmbeddingError && /ollama pull bge-m3/.test(e.message));
});
