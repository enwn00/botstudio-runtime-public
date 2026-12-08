// 하이브리드 검색 — 낱말(BM25)과 뜻(임베딩 코사인)으로 따로 순위를 매기고, 두 순위를 RRF 로 섞는다.
// 낱말 검색은 「주차」 같은 정확한 낱말에, 임베딩은 「차 가져가도 되나요」처럼 낱말이 다른 같은 뜻에 강하다.
// 질문 벡터가 없으면(임베딩을 쓰지 않거나 실패했을 때) 낱말로만 찾고, 질문의 내용 낱말이 조각에 얼마나 있는지(coverage)로 줄을 세운다.
import type { KnowledgeChunk, SnapshotKnowledge } from '../snapshot.ts';
import { Bm25 } from './bm25.ts';
import { cosine } from './embedder.ts';
import { contentWords, isQuantity, wordIn, wordSource, type WordSource } from './text.ts';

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
  /** 질문의 내용 낱말 가운데 이 조각에 있는 몫(0~1). 드문 낱말일수록 무겁게 센다. 내용 낱말이 없는 질문이면 0 */
  coverage: number;
  /**
   * 조각에 있는 내용 낱말 중에 드문 것(조각 넷 중 하나 이하에만 나오는 낱말)이 있는가 — 「회의실」 · 「예약」처럼 어디에나 있는 낱말만 맞은 조각은 근거로 보지 않는다.
   * 수량(3명 · 2시간)만 맞은 조각도 근거로 보지 않는다 — 수량이 아닌 낱말이 하나는 같이 맞아야 한다.
   */
  specific: boolean;
}

/**
 * 벡터 없이 낱말로만 찾았을 때 「근거가 있다」고 보는 기준 — 드문 낱말이 하나는 맞고, 내용 낱말의 무게로 이만큼은 조각에 있어야 한다.
 * 0.3 은 예시 문서 3개 · 질문 45개 평가에서 고른 값이다(`npm run eval:keyless`, 2026-11-27).
 */
export const MIN_COVERAGE = 0.3;

/** 낱말로 본 근거가 충분한가 */
export const lexicallyGrounded = (hit: Pick<Hit, 'coverage' | 'specific'>): boolean => hit.specific && hit.coverage >= MIN_COVERAGE;

/** RRF 의 상수 — 순위가 낮은 것의 몫을 얼마나 줄일지. 흔히 쓰는 60 */
const RRF_K = 60;

export class KnowledgeIndex {
  private readonly bm25: Bm25;
  /** 조각마다 내용 낱말을 찾아볼 글(chunks 와 같은 순서) */
  private readonly sources: WordSource[];
  private readonly titles: Map<string, string>;
  readonly knowledge: SnapshotKnowledge;
  private readonly vectors: (Float32Array | null)[];

  /** vectors 는 chunks 와 같은 순서(없는 조각은 null) */
  constructor(knowledge: SnapshotKnowledge, vectors: (Float32Array | null)[]) {
    this.knowledge = knowledge;
    this.vectors = vectors;
    const texts = knowledge.chunks.map((c) => `${c.heading}\n${c.text}`);
    this.bm25 = new Bm25(texts);
    this.sources = texts.map((text, i) => ({ has: (term) => this.bm25.has(i, term), text: text.toLowerCase() }));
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

    const lexical = this.lexical(query);
    const rrf = new Map<number, number>();
    const add = (ranked: typeof rows) => ranked.slice(0, candidates).forEach((r, rank) => rrf.set(r.i, (rrf.get(r.i) ?? 0) + 1 / (RRF_K + rank + 1)));
    if (queryVector) add([...rows].sort((a, b) => b.cosine - a.cosine));
    // 벡터가 없으면 내용 낱말이 많이 맞는 조각부터, 같으면 낱말 점수가 높은 것부터
    const byWords = rows.filter((r) => r.bm25 > 0).sort((a, b) => (queryVector ? 0 : lexical[b.i].coverage - lexical[a.i].coverage) || b.bm25 - a.bm25);
    add(byWords);

    return rows
      .filter((r) => rrf.has(r.i))
      .map((r) => ({ chunk: r.chunk, title: this.titles.get(r.chunk.doc) ?? r.chunk.doc, cosine: r.cosine, bm25: r.bm25, rrf: rrf.get(r.i)!, ...lexical[r.i] }))
      .sort((a, b) => b.rrf - a.rrf)
      .slice(0, limit);
  }

  /**
   * 질문이 문서 제목만 가리키면(「환불 규정 알려줘」) 그 문서와 소제목들을 돌려준다 — 조각 하나로는 답할 수 없는 넓은 질문이다.
   * 질문의 내용 낱말이 모두 한 문서의 제목에 있어야 한다. 맞는 문서가 없거나 둘 이상이면 null.
   */
  outline(query: string, sources: string[] | null = null): { doc: string; title: string; sections: string[] } | null {
    const words = contentWords(query);
    if (!words.length) return null;
    const matched = this.knowledge.docs.filter((d) => {
      if (sources?.length && !sources.includes(d.id)) return false;
      const title = wordSource(d.title);
      return words.every((word) => wordIn(word, title));
    });
    if (matched.length !== 1) return null;
    const [{ id, title }] = matched;
    const prefix = `${title} › `;
    const sections = [...new Set(this.knowledge.chunks.filter((c) => c.doc === id && c.heading.startsWith(prefix)).map((c) => c.heading.slice(prefix.length)))];
    // 소제목이 하나뿐인 문서는 목차가 곧 그 조각이다 — 「이런 내용이 있어요: (하나)」 대신 그 조각으로 답하게 null
    return sections.length >= 2 ? { doc: id, title, sections } : null;
  }

  /**
   * 조각마다의 낱말 근거(chunks 와 같은 순서). 낱말의 무게는 그 낱말이 나오는 조각이 적을수록 크다 —
   * 문서 어디에도 없는 낱말(「강아지」)이 가장 무거워서, 그런 낱말이 섞인 질문은 겹침이 낮게 나온다.
   */
  private lexical(query: string): { coverage: number; specific: boolean }[] {
    const n = this.knowledge.chunks.length;
    const words = contentWords(query);
    const found = words.map((word) => this.sources.map((source) => wordIn(word, source)));
    const df = found.map((row) => row.filter(Boolean).length);
    const weight = df.map((d) => Math.log(1 + n / (d + 1)));
    const total = weight.reduce((sum, w) => sum + w, 0);
    const rare = Math.max(1, Math.floor(n / 4));
    const topical = words.map((word) => !isQuantity(word));
    return this.knowledge.chunks.map((_c, i) => ({
      coverage: total ? found.reduce((sum, row, j) => sum + (row[i] ? weight[j] : 0), 0) / total : 0,
      specific: found.some((row, j) => row[i] && df[j] <= rare) && found.some((row, j) => row[i] && topical[j]),
    }));
  }
}
