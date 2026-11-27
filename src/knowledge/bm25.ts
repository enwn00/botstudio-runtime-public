// 낱말 검색 — BM25. 조각마다 낱말 조각(terms)이 얼마나 자주, 얼마나 드물게 나오는지로 점수를 매긴다.
import { terms } from './text.ts';

export class Bm25 {
  private readonly docs: Map<string, number>[];
  private readonly lengths: number[];
  private readonly avgLength: number;
  private readonly df = new Map<string, number>();
  private readonly k1: number;
  private readonly b: number;

  constructor(texts: string[], k1 = 1.2, b = 0.75) {
    this.k1 = k1;
    this.b = b;
    this.docs = texts.map((text) => {
      const counts = new Map<string, number>();
      terms(text).forEach((t) => counts.set(t, (counts.get(t) ?? 0) + 1));
      counts.forEach((_n, t) => this.df.set(t, (this.df.get(t) ?? 0) + 1));
      return counts;
    });
    this.lengths = this.docs.map((d) => [...d.values()].reduce((a, n) => a + n, 0));
    this.avgLength = this.lengths.reduce((a, n) => a + n, 0) / Math.max(1, this.lengths.length);
  }

  /** i 번째 조각에 이 낱말 조각이 있는가 */
  has(i: number, term: string): boolean {
    return this.docs[i].has(term);
  }

  /** 조각마다의 점수(같은 순서). 질문의 낱말 조각이 하나도 없으면 0 */
  scores(query: string): number[] {
    const q = [...new Set(terms(query))];
    const n = this.docs.length;
    return this.docs.map((doc, i) => q.reduce((sum, t) => {
      const tf = doc.get(t);
      if (!tf) return sum;
      const df = this.df.get(t) ?? 0;
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
      return sum + idf * (tf * (this.k1 + 1)) / (tf + this.k1 * (1 - this.b + this.b * this.lengths[i] / (this.avgLength || 1)));
    }, 0));
  }
}
