// AI 봇 만들기 — Ollama 모드(AIB-04).
// 흉내 모드처럼 SDK 클라이언트에 fetch 만 바꿔 끼운다: Messages API 요청을 Ollama 의 /api/chat(도구 호출) 요청으로 옮기고,
// 답을 다시 Messages API 응답 모양으로 돌려준다. 그래서 Tool Runner · 도구 반복 · 토큰 상한 · 확인 전 쓰기 막기는 Claude 모드와 같은 길을 지난다.
//   - 도구: { name, description, input_schema } → { type: 'function', function: { name, description, parameters } }
//   - 모델이 부른 도구: message.tool_calls → tool_use 블록(id 는 여기서 붙인다), 도구 결과: tool_result → role 'tool' 메시지(tool_name 으로 잇는다)
//   - 생각(think)은 기본으로 끈다 — 이 맥에서 qwen3:8b 가 생각을 켜면 한 번에 수십 초가 더 걸린다
//   - 문맥 길이(num_ctx)는 따로 정한다 — Ollama 기본(4096)으로는 도구 설명 · 봇 읽기 결과가 들어가지 않는다
//   - 사용량: prompt_eval_count → input_tokens, eval_count → output_tokens. 출력 상한(num_predict)에서 끊기면 max_tokens
// Ollama 가 오류로 답하면 같은 상태의 Messages API 오류로 바꿔 SDK 의 재시도 · 오류 처리를 그대로 탄다.
import Anthropic from '@anthropic-ai/sdk';

export interface OllamaModelOptions {
  /** Ollama 주소, 예: http://host.docker.internal:11434 */
  url: string;
  /** 도구 호출을 하는 모델, 예: qwen3:8b */
  model: string;
  /** 문맥 길이(토큰) */
  numCtx?: number;
  /** 생각을 켤지 */
  think?: boolean;
  keepAlive?: string;
  /** 한 번 부를 때 기다리는 시간 */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export const OLLAMA_AI_CTX = 16_384;
const KEY_FOR_OLLAMA = 'sk-ant-ollama-000000000000000';

type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown; is_error?: boolean };
interface InMessage { role: 'user' | 'assistant'; content: string | Block[] }
interface InTool { name: string; description?: string; input_schema?: unknown }
interface OllamaMessage { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_calls?: { function: { name: string; arguments: unknown } }[]; tool_name?: string }
interface OllamaReply { model?: string; message?: { content?: string; thinking?: string; tool_calls?: { function?: { name?: string; arguments?: unknown } }[] }; done_reason?: string; prompt_eval_count?: number; eval_count?: number }

const blocks = (c: string | Block[]): Block[] => (typeof c === 'string' ? [{ type: 'text', text: c }] : c);
/** 도구 결과의 내용 — 글이거나 글 블록 묶음 */
const resultText = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b: Block) => (b?.type === 'text' ? b.text ?? '' : '')).join('\n') : '');
/** qwen3 가 글 안에 남기는 생각 표시를 걷어 낸다 */
const stripThink = (s: string) => s.replace(/<think>[\s\S]*?<\/think>/g, '').trim();

type OllamaTool = { type: 'function'; function: { name: string; description: string; parameters: unknown } };
/**
 * 이어지는 대화 — Tool Runner 는 둘째 요청부터 대화 전체 대신 thread: { type: 'continue', previous_message_id } 와 새 메시지만 보낸다.
 * Ollama 는 대화를 기억하지 않으므로 답 하나마다 그때까지의 대화(시스템 · 도구 · 메시지)를 여기 남겨 두고 이어 붙인다
 */
export interface OllamaThread { messages: OllamaMessage[]; tools: OllamaTool[]; toolName: Map<string, string> }

/** Messages API 요청 → Ollama /api/chat 요청 — 시험이 모양을 본다. prior 는 이어 가는 대화(없으면 처음부터) */
export function toOllamaRequest(body: Record<string, unknown>, { model, numCtx = OLLAMA_AI_CTX, think = false, keepAlive }: Pick<OllamaModelOptions, 'model' | 'numCtx' | 'think' | 'keepAlive'>, prior?: OllamaThread) {
  const messages: OllamaMessage[] = prior ? [...prior.messages] : [];
  const system = typeof body.system === 'string' ? body.system : Array.isArray(body.system) ? resultText(body.system) : '';
  if (system && !prior) messages.push({ role: 'system', content: system });
  const toolName = prior?.toolName ?? new Map<string, string>();
  for (const m of (body.messages ?? []) as InMessage[]) {
    const bs = blocks(m.content);
    if (m.role === 'assistant') {
      const calls = bs.filter((b) => b.type === 'tool_use');
      for (const c of calls) toolName.set(String(c.id), String(c.name));
      messages.push({
        role: 'assistant',
        content: bs.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n'),
        ...(calls.length ? { tool_calls: calls.map((c) => ({ function: { name: String(c.name), arguments: c.input ?? {} } })) } : {}),
      });
      continue;
    }
    // 도구 결과가 먼저(모델이 부른 차례대로), 그다음 사람 말
    for (const r of bs.filter((b) => b.type === 'tool_result')) {
      messages.push({ role: 'tool', tool_name: toolName.get(String(r.tool_use_id)) ?? '', content: (r.is_error ? '오류: ' : '') + resultText(r.content) });
    }
    const said = bs.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n');
    if (said) messages.push({ role: 'user', content: said });
  }
  return {
    model,
    stream: false,
    think,
    ...(keepAlive ? { keep_alive: /^-?\d+$/.test(keepAlive) ? Number(keepAlive) : keepAlive } : {}),
    // 한 번의 출력은 문맥의 1/4 까지 — 작은 모델이 같은 말을 되풀이해도 문맥을 다 쓰지 않게
    options: { num_ctx: numCtx, num_predict: Math.min(Number(body.max_tokens ?? 4096), Math.floor(numCtx / 4)), temperature: 0.2 },
    tools: Array.isArray(body.tools)
      ? (body.tools as InTool[]).map((t): OllamaTool => ({ type: 'function', function: { name: t.name, description: t.description ?? '', parameters: t.input_schema ?? { type: 'object', properties: {} } } }))
      : prior?.tools ?? [],
    messages,
  };
}

/** Ollama 답 → Messages API 응답 */
export function fromOllamaReply(reply: OllamaReply, { id, nextToolId }: { id: string; nextToolId: () => string }) {
  const content: Record<string, unknown>[] = [];
  const said = stripThink(reply.message?.content ?? '');
  if (said) content.push({ type: 'text', text: said, citations: null });
  for (const call of reply.message?.tool_calls ?? []) {
    const name = call.function?.name;
    if (!name) continue;
    let input: unknown = call.function?.arguments ?? {};
    if (typeof input === 'string') { try { input = JSON.parse(input) as unknown; } catch { input = {}; } }
    content.push({ type: 'tool_use', id: nextToolId(), name, input: input && typeof input === 'object' ? input : {} });
  }
  const hasTools = content.some((b) => b.type === 'tool_use');
  const stop = hasTools ? 'tool_use' : reply.done_reason === 'length' ? 'max_tokens' : 'end_turn';
  return {
    id, type: 'message', role: 'assistant', model: reply.model ?? '', content,
    stop_reason: stop, stop_sequence: null, stop_details: null, container: null, context_management: null,
    usage: {
      input_tokens: reply.prompt_eval_count ?? 0, output_tokens: reply.eval_count ?? 0,
      cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null, server_tool_use: null, service_tier: 'standard',
    },
  };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'request-id': 'req_ollama' } });
const apiError = (status: number, message: string) => json(status, { type: 'error', error: { type: status === 404 ? 'not_found_error' : status === 400 ? 'invalid_request_error' : 'api_error', message } });

export interface OllamaModel {
  client: Anthropic;
  /** Ollama 에 보낸 요청 — 시험이 모양을 본다 */
  requests: Record<string, unknown>[];
}

/** Ollama 로 답하는 SDK 클라이언트 */
export function ollamaModel({ url, model, numCtx, think, keepAlive, timeoutMs = 300_000, fetchImpl = fetch }: OllamaModelOptions, { maxRetries = 1 }: { maxRetries?: number } = {}): OllamaModel {
  const requests: Record<string, unknown>[] = [];
  const base = url.replace(/\/+$/, '');
  let calls = 0, ids = 0;
  const threads = new Map<string, OllamaThread>();
  const fetchOllama: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    const thread = body.thread as { type?: string; previous_message_id?: string } | undefined;
    const prior = thread?.type === 'continue' ? threads.get(String(thread.previous_message_id)) : undefined;
    if (thread?.type === 'continue' && !prior) return apiError(400, `이어 갈 대화(${String(thread.previous_message_id)})를 찾지 못했습니다.`);
    const toolName = new Map(prior?.toolName ?? []);
    const req = toOllamaRequest(body, { model, numCtx, think, keepAlive }, prior && { ...prior, toolName });
    requests.push(req);
    const signals = [AbortSignal.timeout(timeoutMs), ...(init?.signal ? [init.signal] : [])];
    // 연결 실패 · 시간 초과는 그대로 던진다 — SDK 가 연결 오류(APIConnectionError)로 다시 시도하고, 끝내 실패하면 멈춘다
    const res = await fetchImpl(`${base}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req), signal: AbortSignal.any(signals) });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      const status = res.status >= 500 ? 500 : res.status === 404 ? 404 : 400;
      return apiError(status, `Ollama 가 ${res.status} 로 답했습니다${res.status === 404 ? ` — 모델 ${model} 이 이 컴퓨터에 있는지 확인해 주세요` : ''}. ${detail.slice(0, 200)}`.trim());
    }
    const reply = await res.json().catch(() => null) as OllamaReply | null;
    if (!reply?.message) return apiError(500, 'Ollama 의 답을 읽지 못했습니다.');
    calls += 1;
    const out = fromOllamaReply(reply, { id: `msg_ollama_${calls}`, nextToolId: () => `toolu_ollama_${++ids}` });
    // 이 답까지의 대화를 남긴다 — 다음 요청이 이 답의 id 로 이어 간다
    const said = toOllamaRequest({ messages: [{ role: 'assistant', content: out.content }] }, { model }, { messages: req.messages, tools: req.tools, toolName });
    threads.set(out.id, { messages: said.messages, tools: req.tools, toolName });
    return json(200, out);
  };
  return { client: new Anthropic({ apiKey: KEY_FOR_OLLAMA, fetch: fetchOllama, maxRetries }), requests };
}
