// 비용 상한 — 공개된 데모에서 누가 계속 물어봐도 언어 모델 · 임베딩 요금이 끝없이 나가지 않게 한다.
//   언어 모델: 하루 총 호출 수와 대화(세션)당 호출 수. 답 만들기 · 인텐트 보조 · 이어지는 질문 다시 쓰기를 모두 센다.
//   임베딩: 고객의 말을 임베딩하는 하루 호출 수. 넘으면 막지 않고 낱말 검색으로만 찾는다(값이 아주 작아서 답을 끊을 만큼은 아니다).
// 하루 집계는 저장소(MySQL)에 있어 재시작해도 이어지고, 날짜는 정한 시간대(기본 Asia/Seoul)로 가른다. 0 이면 제한하지 않는다.
import type { Store } from '../store/store.ts';

export interface UsageLimits {
  /** 언어 모델을 하루에 부를 수 있는 횟수(0 이면 제한 없음) */
  llmDaily: number;
  /** 대화 하나에서 언어 모델을 부를 수 있는 횟수(0 이면 제한 없음) */
  llmPerSession: number;
  /** 고객의 말을 하루에 임베딩할 수 있는 횟수(0 이면 제한 없음) */
  embeddingDaily: number;
  /** 하루를 가르는 시간대 */
  timeZone: string;
}

/** 대화마다 센 언어 모델 호출 — 대화 상태에 저장된다 */
export interface SessionUsage { llm: number }

export type Refusal = 'daily' | 'session';

export class UsageBudget {
  private readonly store: Store;
  readonly limits: UsageLimits;
  private readonly now: () => Date;
  private readonly dayFormat: Intl.DateTimeFormat;

  constructor(store: Store, limits: UsageLimits, now: () => Date = () => new Date()) {
    this.store = store;
    this.limits = limits;
    this.now = now;
    // en-CA 는 YYYY-MM-DD 모양으로 쓴다
    this.dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: limits.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  }

  day(): string { return this.dayFormat.format(this.now()); }

  /**
   * 언어 모델 한 번을 쓸 수 있는지 보고, 쓸 수 있으면 센다. 대화 상한을 먼저 본다(대화 상한으로 막힐 때는 하루 집계를 쓰지 않는다).
   * session 이 없으면(관리자 검색 시험 등) 하루 상한만 본다.
   */
  async takeLlm(session?: SessionUsage): Promise<Refusal | null> {
    if (session && this.limits.llmPerSession > 0 && session.llm >= this.limits.llmPerSession) return 'session';
    const { ok } = await this.store.takeDaily(this.day(), 'llm', this.limits.llmDaily);
    if (!ok) return 'daily';
    if (session) session.llm += 1;
    return null;
  }

  /** 고객의 말 임베딩 한 번 — 하루 상한 안이면 세고 true */
  async takeEmbedding(): Promise<boolean> {
    return (await this.store.takeDaily(this.day(), 'embedding', this.limits.embeddingDaily)).ok;
  }

  /** /health 에 보여 줄 오늘의 사용량과 상한(0 은 제한 없음) */
  async report() {
    const used = await this.store.daily(this.day());
    return {
      day: this.day(),
      timeZone: this.limits.timeZone,
      llm: { used: used.llm ?? 0, dailyLimit: this.limits.llmDaily, perSessionLimit: this.limits.llmPerSession },
      embedding: { used: used.embedding ?? 0, dailyLimit: this.limits.embeddingDaily },
    };
  }
}
