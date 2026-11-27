// 평가 스크립트가 함께 쓰는 것 — 평가 세트, 설계 서비스가 만든 스냅샷(예시 문서 3개), 환경 값으로 고른 임베딩 · 모델.
import { readFileSync } from 'node:fs';
import { HashEmbedder, OllamaEmbedder, VoyageEmbedder, type Embedder } from '../src/knowledge/embedder.ts';
import type { Snapshot } from '../src/snapshot.ts';

export interface EvalItem { q: string; expect: string[] | null; tag: string }

/** EVAL_SET=heldout — 손대지 않고 남겨 둔 질문 40개. 규칙을 다 고친 뒤 확인할 때만 돌린다(이 질문에 맞춰 고치지 않는다) */
export const heldOut = process.env.EVAL_SET === 'heldout';
const SET_FILE = heldOut ? 'knowledge-eval-heldout.json' : 'knowledge-eval.json';

export const evalSet = (): EvalItem[] => (JSON.parse(readFileSync(new URL(`../test/fixtures/${SET_FILE}`, import.meta.url), 'utf8')) as { items: EvalItem[] }).items;

export const designSnapshot = (): Snapshot => JSON.parse(readFileSync(new URL('../test/fixtures/snapshot-from-design-service.json', import.meta.url), 'utf8')) as Snapshot;

/** EVAL_EMBEDDER=none — 검색 평가를 임베딩 없이 낱말(BM25)로만 돌린다(비교 기준) */
export const keywordOnly = process.env.EVAL_EMBEDDER === 'none';

/**
 * EVAL_EMBEDDER=ollama 면 이 컴퓨터의 Ollama(OLLAMA_URL · OLLAMA_MODEL, 기본 bge-m3 — 바깥으로 보내지 않음),
 * 그 밖에는 VOYAGE_API_KEY 가 있으면 Voyage, 없으면 해시 벡터
 */
export function embedderFromEnv(): Embedder {
  if (process.env.EVAL_EMBEDDER === 'ollama') return new OllamaEmbedder({ model: process.env.OLLAMA_MODEL || 'bge-m3', baseUrl: process.env.OLLAMA_URL || undefined });
  const key = process.env.VOYAGE_API_KEY;
  return key
    ? new VoyageEmbedder({ apiKey: key, model: process.env.EMBEDDING_MODEL || 'voyage-4', dim: Number(process.env.EMBEDDING_DIM || 1024) })
    : new HashEmbedder();
}

export const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 1000) / 10}%` : '-');
export const quantile = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
