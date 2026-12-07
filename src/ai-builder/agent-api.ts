// AI 봇 만들기 — 도구가 설계 서비스(api)의 도구 경로(/api/v1/ai-agent/bots/{봇})를 부르는 곳(AIB-26).
// 관리자 로그인 대신 그 봇 · 그 실행에만 쓰는 짧은 토큰(X-AI-Agent-Token)을 싣는다. 토큰은 메모리에만 두고 기록 · 로그에 남기지 않는다.
// 공개 · 학습 · 삭제 · 설정 경로는 api 의 도구 경로에 없고, 토큰으로 관리자 API 를 부르면 api 가 403 으로 막는다.

export const AGENT_TOKEN_HEADER = 'x-ai-agent-token';
export const AGENT_TOKEN_PATTERN = /^aib_[A-Za-z0-9]{48}$/;

export interface AgentLink {
  /** 도구 경로의 뿌리, 예: http://api-web/api/v1/ai-agent */
  url: string;
  token: string;
}

/** api 가 받지 않은 호출 — 문장은 도구 결과(is_error)로 그대로 에이전트에게 간다 */
export class AgentApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class AgentApi {
  private readonly base: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(link: AgentLink, botId: string, { fetchImpl = fetch, timeoutMs = 60_000 }: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}) {
    this.base = `${link.url.replace(/\/+$/, '')}/bots/${encodeURIComponent(botId)}`;
    this.token = link.token;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  /** path 는 봇 아래 경로('' · '/entities' …). 2xx 면 data(없으면 본문 전체), 아니면 AgentApiError */
  async call<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.base + path, {
        method,
        headers: { [AGENT_TOKEN_HEADER]: this.token, accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new AgentApiError(0, '설계 서비스에 닿지 않았습니다. 잠시 뒤 다시 해 보세요.');
    }
    if (res.status === 204) return undefined as T;
    const json = (await res.json().catch(() => null)) as { data?: unknown; message?: unknown; errors?: unknown } | null;
    if (!res.ok) {
      const lines = errorLines(json?.errors);
      const head = typeof json?.message === 'string' ? json.message : `설계 서비스가 받지 않았습니다(${res.status}).`;
      throw new AgentApiError(res.status, [head, ...lines.filter((l) => l !== head)].join('\n'));
    }
    return (json && 'data' in json ? json.data : json) as T;
  }
}

/** 검사 오류 묶음({칸: [문장]})을 줄 목록으로 */
function errorLines(errors: unknown): string[] {
  if (!errors || typeof errors !== 'object') return [];
  return Object.values(errors as Record<string, unknown>).flatMap((v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []));
}
