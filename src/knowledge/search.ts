// 하이브리드 검색 — 낱말(BM25)과 뜻(임베딩 코사인)으로 따로 순위를 매기고, 두 순위를 RRF 로 섞는다.
// 낱말 검색은 「주차」 같은 정확한 낱말에, 임베딩은 「차 가져가도 되나요」처럼 낱말이 다른 같은 뜻에 강하다.
import type { KnowledgeChunk, SnapshotKnowledge } from '../snapshot.ts';
import { Bm25 } from './bm25.ts';
import { cosine } from './embedder.ts';

export interface Hit {
  chunk: KnowledgeChunk;
  /** 문서 제목 */
  title: string;
  /** 뜻으로 본 가까움(코사인 유사도, 0~1 근처). 벡터가 없으면 0 */
  cosine: number;
  /** 낱말로 본 점수(BM25). 0 이면 겹치는 낱말이 없다 */
  bm25: number;
  /** 두 순위를 섞은 점수 — 이 순서로 고른다 */
  rrf: number;
}

/** RRF 의 상수 — 순위가 낮은 것의 몫을 얼마나 줄일지. 흔히 쓰는 60 */
const RRF_K = 60;

export class KnowledgeIndex {
  private readonly bm25: Bm25;
  private readonly titles: Map<string, string>;
  readonly knowledge: SnapshotKnowledge;
  private readonly vectors: (Float32Array | null)[];

  /** vectors 는 chunks 와 같은 순서(없는 조각은 null) */
  constructor(knowledge: SnapshotKnowledge, vectors: (Float32Array | null)[]) {
    this.knowledge = knowledge;
    this.vectors = vectors;
    this.bm25 = new Bm25(knowledge.chunks.map((c) => `${c.heading}\n${c.text}`));
    this.titles = new Map(knowledge.docs.map((d) => [d.id, d.title]));
  }

  get size(): number { return this.knowledge.chunks.length; }

  /**
   * 질문에 가까운 조각들. sources 가 있으면 그 문서들 안에서만 찾는다(비어 있거나 null 이면 모든 문서).
   * queryVector 가 없으면(임베딩 실패) 낱말로만 찾는다.
   */
  search(query: string, queryVector: Float32Array | null, { sources = null, limit = 5, candidates = 20 }: { sources?: string[] | null; limit?: number; candidates?: number } = {}): Hit[] {
    const allowed = (c: KnowledgeChunk) => !sources || !sources.length || sources.includes(c.doc);
    const bm = this.bm25.scores(query);
    const rows = this.knowledge.chunks.map((chunk, i) => ({
      i, chunk,
      cosine: queryVector && this.vectors[i] ? cosine(queryVector, this.vectors[i]!) : 0,
      bm25: bm[i],
    })).filter((r) => allowed(r.chunk));

    const rrf = new Map<number, number>();
    const add = (ranked: typeof rows) => ranked.slice(0, candidates).forEach((r, rank) => rrf.set(r.i, (rrf.get(r.i) ?? 0) + 1 / (RRF_K + rank + 1)));
    if (queryVector) add([...rows].sort((a, b) => b.cosine - a.cosine));
    add(rows.filter((r) => r.bm25 > 0).sort((a, b) => b.bm25 - a.bm25));

    return rows
      .filter((r) => rrf.has(r.i))
      .map((r) => ({ chunk: r.chunk, title: this.titles.get(r.chunk.doc) ?? r.chunk.doc, cosine: r.cosine, bm25: r.bm25, rrf: rrf.get(r.i)! }))
      .sort((a, b) => b.rrf - a.rrf)
      .slice(0, limit);
  }
}
