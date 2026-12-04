// 임베딩 — 글을 뜻이 가까울수록 가까운 벡터로 바꾼다. 실제로는 Voyage AI, 키가 없을 때와 테스트에서는 해시 벡터를 쓴다.
import { noteModelLoad, ollamaLoadMs } from '../timing.ts';

export interface Embedder {
  /** 벡터를 저장 · 재사용할 때의 열쇠. 모델이나 차원이 바뀌면 달라져 새로 임베딩한다 */
  readonly key: string;
  /** 가짜(키 없이 돌리는 해시 벡터)인지 — 화면과 /health 에 알린다 */
  readonly fake: boolean;
  /** 「근거가 약하다」고 보는 기본 기준(코사인 유사도). 모델마다 값의 범위가 달라 여기서 정한다 */
  readonly defaultMinScore: number;
  /** 길이가 1 인 벡터들(같은 순서). document 는 조각, query 는 고객의 말이다 */
  embed(texts: string[], kind: 'document' | 'query'): Promise<Float32Array[]>;
}

export class EmbeddingError extends Error {}

export const normalize = (v: Float32Array): Float32Array => {
  let sum = 0;
  for (const x of v) sum += x * x;
  const len = Math.sqrt(sum) || 1;
  return v.map((x) => x / len);
};

/** 두 벡터(길이 1)의 코사인 유사도 */
export const cosine = (a: Float32Array, b: Float32Array): number => {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
};

/**
 * 해시 벡터 — 글자 2 · 3개 조각을 해시해 고정 길이 벡터에 더한다. 뜻이 아니라 겹치는 글자로 가깝고 멀어진다.
 * 키 없이 돌릴 때와 테스트에서 쓴다. 같은 입력이면 늘 같은 벡터다.
 */
export class HashEmbedder implements Embedder {
  readonly fake = true;
  readonly defaultMinScore = 0.25;
  readonly key: string;
  private readonly dim: number;

  constructor(dim = 256) {
    this.dim = dim;
    this.key = `hash-ngram@${dim}`;
  }

  /** 조각과 질문을 같은 방식으로 바꾼다(kind 를 보지 않는다) */
  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map((text) => {
      const v = new Float32Array(this.dim);
      const t = String(text).toLowerCase().replace(/[^가-힣a-z0-9]+/g, ' ').trim();
      for (const n of [2, 3]) {
        for (let i = 0; i + n <= t.length; i++) {
          const gram = t.slice(i, i + n);
          if (gram.includes(' ')) continue;
          let h = 2166136261;
          for (let j = 0; j < gram.length; j++) h = Math.imul(h ^ gram.charCodeAt(j), 16777619);
          v[(h >>> 0) % this.dim] += (h & 1) ? 1 : -1;
        }
      }
      return normalize(v);
    });
  }
}

export interface VoyageOptions {
  apiKey: string;
  model?: string;
  dim?: number;
  timeoutMs?: number;
  baseUrl?: string;
  fetch?: typeof fetch;
}

/**
 * Voyage AI 임베딩(https://docs.voyageai.com/reference/embeddings-api). Anthropic 은 임베딩 모델이 없어 Anthropic 문서가 안내하는 곳을 쓴다.
 * 조각은 input_type=document, 고객의 말은 query 로 보낸다(검색용으로 맞춘 벡터가 나온다).
 */
export class VoyageEmbedder implements Embedder {
  readonly fake = false;
  readonly defaultMinScore: number;
  readonly key: string;
  private readonly model: string;
  private readonly dim: number;
  private readonly timeoutMs: number;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly apiKey: string;

  /** 한 번에 보내는 조각 수(API 한도는 1,000개 · 토큰 수 제한이 있어 넉넉히 작게) */
  static readonly BATCH = 64;

  constructor({ apiKey, model = 'voyage-4', dim = 1024, timeoutMs = 10_000, baseUrl = 'https://api.voyageai.com/v1', fetch: fetchFn = fetch }: VoyageOptions, minScore = 0.45) {
    this.apiKey = apiKey;
    this.model = model;
    this.dim = dim;
    this.timeoutMs = timeoutMs;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetchFn = fetchFn;
    this.key = `${model}@${dim}`;
    this.defaultMinScore = minScore;
  }

  async embed(texts: string[], kind: 'document' | 'query'): Promise<Float32Array[]> {
    const out: Float32Array[] = [];
    for (let i = 0; i < texts.length; i += VoyageEmbedder.BATCH) {
      out.push(...await this.batch(texts.slice(i, i + VoyageEmbedder.BATCH), kind));
    }
    return out;
  }

  private async batch(input: string[], kind: 'document' | 'query'): Promise<Float32Array[]> {
    let response: Response;
    try {
      response = await this.fetchFn(`${this.baseUrl}/embeddings`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ input, model: this.model, input_type: kind, output_dimension: this.dim }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new EmbeddingError(`임베딩 서비스(Voyage)에 닿지 못했습니다: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new EmbeddingError(`임베딩 서비스(Voyage)가 ${response.status} 로 답했습니다${response.status === 401 ? ' — VOYAGE_API_KEY 를 확인해 주세요' : ''}. ${detail.slice(0, 200)}`);
    }
    const body = await response.json() as { data?: { embedding: number[]; index: number }[] };
    const data = body.data ?? [];
    if (data.length !== input.length) throw new EmbeddingError(`임베딩 수가 맞지 않습니다(보낸 것 ${input.length}, 받은 것 ${data.length}).`);
    return [...data].sort((a, b) => a.index - b.index).map((d) => normalize(Float32Array.from(d.embedding)));
  }
}

export interface OllamaOptions {
  model?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/**
 * Ollama 로 이 컴퓨터에서 돌리는 임베딩(https://docs.ollama.com/api/embed). 문서 · 고객 말이 바깥으로 나가지 않는다.
 * 기본 모델 bge-m3 은 다국어(한국어 포함) 모델이고 조각 · 질문을 같은 방식으로 바꾼다(kind 를 보지 않는다).
 * 기본 기준 0.48 — 처음에는 예시 문서 3개 · 질문 45개 평가에서 0.50 을 골랐고(`EVAL_EMBEDDER=ollama npm run eval:retrieval`, 2026-11-27),
 * 1-3 평가(공유오피스 봇 50문항, 2026-12-04)에서 맞는 근거가 0.48~0.50 에 걸린 질문 둘(사물함 · 정전)을 보고 낮췄다.
 * 답하지 말아야 할 12문항은 그 뒤의 검사(문서에 없는 낱말 · 모델 · 근거 뒤 검사)가 모두 막았다.
 */
export class OllamaEmbedder implements Embedder {
  readonly fake = false;
  readonly defaultMinScore: number;
  readonly key: string;
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  static readonly BATCH = 32;

  constructor({ model = 'bge-m3', baseUrl = 'http://127.0.0.1:11434', timeoutMs = 30_000, fetch: fetchFn = fetch }: OllamaOptions = {}, minScore = 0.48) {
    this.model = model;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.timeoutMs = timeoutMs;
    this.fetchFn = fetchFn;
    this.key = `ollama:${model}`;
    this.defaultMinScore = minScore;
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    const out: Float32Array[] = [];
    for (let i = 0; i < texts.length; i += OllamaEmbedder.BATCH) out.push(...await this.batch(texts.slice(i, i + OllamaEmbedder.BATCH)));
    return out;
  }

  private async batch(input: string[]): Promise<Float32Array[]> {
    let response: Response;
    try {
      response = await this.fetchFn(`${this.baseUrl}/api/embed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: this.model, input }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new EmbeddingError(`로컬 임베딩(Ollama, ${this.baseUrl})에 닿지 못했습니다 — ollama serve 가 떠 있는지 확인해 주세요: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new EmbeddingError(`로컬 임베딩(Ollama)이 ${response.status} 로 답했습니다${response.status === 404 ? ` — ollama pull ${this.model} 을 했는지 확인해 주세요` : ''}. ${detail.slice(0, 200)}`);
    }
    const body = await response.json() as { embeddings?: number[][]; load_duration?: number };
    noteModelLoad(ollamaLoadMs(body));
    const data = body.embeddings ?? [];
    if (data.length !== input.length) throw new EmbeddingError(`임베딩 수가 맞지 않습니다(보낸 것 ${input.length}, 받은 것 ${data.length}).`);
    return data.map((v) => normalize(Float32Array.from(v)));
  }
}
