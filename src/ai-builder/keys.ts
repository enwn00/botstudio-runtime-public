// AI 봇 만들기 — 키와 모드(AIB-A).
// 설계 서비스가 관리자 키를 풀어 내부 요청의 머리(X-AI-Key)로만 넘긴다. 여기서는 그 요청을 처리하는 동안 메모리에만 두고
// 저장하지 않으며, 로그에는 머리를 가린다(buildApp 의 redact). 바깥에 알릴 때는 끝 4자리만 쓴다.
// Ollama 모드는 이 서비스가 닿는 Ollama(OLLAMA_URL)가 켜져 있을 때만 — 켜짐 여부는 잠깐(30초) 기억해 둔다.
import type { FastifyRequest } from 'fastify';

export const AI_KEY_HEADER = 'x-ai-key';
/** 로그에서 가릴 자리 — Fastify(pino) redact 경로 */
export const AI_KEY_REDACT = [`req.headers["${AI_KEY_HEADER}"]`, `headers["${AI_KEY_HEADER}"]`];

/** 요청에 실린 키(없으면 빈 글). 돌려받은 값은 그 요청 안에서만 쓰고 어디에도 담아 두지 않는다 */
export function aiKeyOf(request: FastifyRequest): string {
  const v = request.headers[AI_KEY_HEADER];
  const key = (Array.isArray(v) ? v[0] : v) ?? '';
  return /^sk-ant-[A-Za-z0-9_-]{13,293}$/.test(key) ? key : '';
}
export const last4 = (key: string) => (key ? key.slice(-4) : null);

export interface OllamaProbe { on: boolean; model: string }
export interface AiBuilderOptions { ollamaUrl: string; ollamaModel: string; fetchImpl?: typeof fetch; cacheMs?: number }

/** Ollama 가 켜져 있는지 — /api/tags 에 1.5초 안에 답하면 켜짐 */
export function ollamaProbe({ ollamaUrl, ollamaModel, fetchImpl = fetch, cacheMs = 30_000 }: AiBuilderOptions): () => Promise<OllamaProbe> {
  let cached: { at: number; on: boolean } | null = null;
  return async () => {
    if (cached && Date.now() - cached.at < cacheMs) return { on: cached.on, model: ollamaModel };
    const on = await fetchImpl(`${ollamaUrl.replace(/\/+$/, '')}/api/tags`, { signal: AbortSignal.timeout(1500) }).then((res) => res.ok, () => false);
    cached = { at: Date.now(), on };
    return { on, model: ollamaModel };
  };
}
