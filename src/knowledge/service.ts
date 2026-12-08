// 지식 서비스 — 릴리스(또는 미리보기 초안)에 실린 문서 조각에서 찾고, 근거가 충분하면 언어 모델로 답을 만든다.
//
//   릴리스를 받을 때(prepare): 처음 보는 조각만 임베딩해 저장한다. 실패하면 던진다 — 설계 서비스가 다시 보낸다.
//   물을 때(knowledgeFor → find):
//     1. 고객의 말에서 개인정보를 가린다
//     2. 낱말(BM25)과 뜻(임베딩)으로 찾아 RRF 로 섞는다 — 상위 5개. 임베딩을 쓰지 않거나 실패하면 낱말로만 찾는다
//     3. 근거가 약하면 모델을 부르지 않고 「근거 없음」
//        - 질문 벡터가 있으면: 가장 가까운 조각의 유사도가 기준(minScore)보다 낮을 때
//        - 없으면: 질문의 내용 낱말이 조각에 충분히 없을 때(search.ts 의 낱말 근거 기준)
//     4. 모델이 근거 조각만으로 답하고 인용을 단다. 인용이 없거나, 거절 · 실패하면 「근거 없음」
//        (언어 모델이 없으면 가장 앞선 조각을 그대로 옮긴다 — llm/answerer.ts 의 ExtractiveAnswerer)
//
// 엔진은 이 결과만 본다(engine/context.ts 의 Knowledge). 모델 · 임베딩 제공자는 server.ts 에서 고른다.
import { createHash } from 'node:crypto';
import type { DocLookup, DocReply, Knowledge } from '../engine/context.ts';
import { ExtractiveAnswerer, type AnswerResult, type Answerer } from '../llm/answerer.ts';
import type { IntentPicker } from '../llm/intent.ts';
import type { QueryRewriter } from '../llm/rewrite.ts';
import type { ListAsker } from '../llm/listask.ts';
import { knowledgeOf, toBot, type Snapshot, type SnapshotKnowledge } from '../snapshot.ts';
import { intentShapes } from '../engine/rules.ts';
import { optionTexts } from '../engine/pick.ts';
import { CHOICE_EMBED } from '../config.ts';
import type { Store } from '../store/store.ts';
import type { SessionUsage, UsageBudget } from './budget.ts';
import type { Embedder } from './embedder.ts';
import { KnowledgeIndex, MIN_COVERAGE, lexicallyGrounded, type Hit } from './search.ts';
import { contentWords, dropSourceLines, maskForModel, predicateWords, wordSource, type WordSource } from './text.ts';
import { timed } from '../timing.ts';
import { absentQuestionWords, bestForCopy, COMMON_SYNONYMS, checkAnswer, docWordsFor, missingWords, mostlyAbsent, nounCoverage } from './ground.ts';

/** 언어 모델 상한에 닿았을 때 답을 대신 만드는 제공자 — 근거 조각을 그대로 옮긴다(모델 호출 · 비용 없음) */
const LIMIT_COPIER: Answerer = new ExtractiveAnswerer();

/** 보기 글 벡터를 붙들어 둘 수 — 보기 하나에 글 몇 개, 봇 여럿의 버튼을 넉넉히 담는다 */
const CHOICE_VECTOR_CAP = 5000;

/** 봇의 모든 버튼 선택 보기 글(이름 · 동의어 · 설명) — 엔진(engine.ts choiceTextsOf)과 같은 글 */
function choiceTexts(bot: ReturnType<typeof toBot>): string[] {
  return bot.flows.flatMap((f) => f.graph.nodes.filter((n) => n.type === 'choice').flatMap((n) => (Array.isArray(n.cfg.options) ? n.cfg.options : []).flatMap(optionTexts)));
}

export interface KnowledgeServiceOptions {
  store: Store;
  /** 임베딩. null 이면 쓰지 않고 낱말로만 찾는다(키 없는 모드) */
  embedder: Embedder | null;
  answerer: Answerer;
  /** 근거가 약하다고 보는 기준(코사인). 없으면 임베딩 모델의 기본값 */
  minScore?: number;
  /** 메모리에 들고 있는 색인 수(봇 · 릴리스마다 하나) */
  cacheSize?: number;
  /** 못 알아들은 말의 인텐트 보조(없으면 쓰지 않는다) */
  intentPicker?: IntentPicker;
  /** 이어지는 질문의 검색어 다시 쓰기(없으면 쓰지 않는다) */
  rewriter?: QueryRewriter;
  /** 목록을 보며 묻는 말에 목록 줄만 근거로 답하는 모델. 없으면 그런 말은 지금처럼 문서 · 모름으로 간다 */
  listAsker?: ListAsker;
  /** 비용 상한(없으면 제한하지 않는다) */
  budget?: UsageBudget;
  /**
   * 언어 모델이 실패했을 때(꺼져 있음 · 시간 초과 · 연결 실패) 대신 쓸 답 — 조각 옮기기. 모델 없이 옮길 때의 엄한 기준
   * (낱말 근거가 있거나 유사도가 기준보다 훨씬 높음)을 넘는 조각만 옮긴다. 없으면 지금처럼 답하지 않는다
   */
  fallback?: Answerer;
  /**
   * 한 턴(고객의 입력 하나)에서 언어 모델을 기다리는 시간의 합(LLM_TURN_BUDGET_MS, 기본 25초). 화면 · 중계의 시간 제한(Next rewrites 30초,
   * 설계 서비스 미리보기 30초)보다 짧아야 한다 — 그래야 느린 모델이어도 고객 화면이 끊기기 전에 턴이 끝난다. 다시 쓰기 · 인텐트 보조는 짧게 떼어 주고,
   * 답 만들기에는 남은 시간만 준다. 다 쓰면 모델 실패와 같이 조각 옮기기로 떨어진다
   */
  turnBudgetMs?: number;
  /**
   * 임베딩 인텐트 맞추기의 확신 기준(코사인, INTENT_EMBED_MIN). 낱말 분류가 확신하지 못한 말을 이 값 이상이면 그 인텐트로 확신한다.
   * 기본 0.80 은 bge-m3 로 쇼핑몰 말 168개를 잰 값이다 — 상품 찾기 104/110 이 넘고, 범위 밖 말은 가장 높은 것이 0.67(2026-11-29)
   */
  intentMinScore?: number;
  /** 버튼 보기 유사도 기준 — 없으면 기본값(config CHOICE_EMBED). 임베딩이 Ollama 일 때만 쓴다(choiceEmbedOn 으로 시험에서 바꿀 수 있다) */
  choiceEmbed?: { ok: number; ask: number; gap: number };
  /** 보기 유사도를 켤지 — 없으면 임베딩이 Ollama 인지로 정한다 */
  choiceEmbedOn?: boolean;
  /**
   * 모델 답의 근거 뒤 검사(ground.ts) — 인용한 조각이 질문의 근거인지, 답의 규격 · 수치가 조각에 글 그대로 있는지, 답 낱말의 근거 몫.
   * 작은 로컬 모델(Ollama)은 기본으로 켜고, 자체 인용이 있는 Claude 는 기본으로 끈다(LLM_GROUND_CHECK)
   */
  groundCheck?: boolean;
}

/** 한 턴의 대기 예산 기본값 — README 「시간 제한의 순서」 */
export const TURN_BUDGET_MS = 25_000;
/** 다시 쓰기 · 인텐트 보조 한 번에 주는 시간의 상한(작은 JSON 하나라 몇 초면 충분하다) — 남은 예산의 1/4 을 넘지 않게도 줄인다 */
const ASSIST_MAX_MS = 6_000;
/** 이보다 적게 남았으면 부르지 않는다 — 보조는 건너뛰고, 답은 조각 옮기기로 */
const ASSIST_MIN_MS = 300;
const ANSWER_MIN_MS = 1_000;

/** 한 턴의 마감 — 이 턴에서 모델을 부를 때마다 남은 시간을 본다 */
export class TurnClock {
  private readonly deadline: number;
  constructor(deadline: number) { this.deadline = deadline; }
  static start(budgetMs: number) { return new TurnClock(Date.now() + budgetMs); }
  left() { return this.deadline - Date.now(); }
  /** 보조 한 번에 줄 시간. 너무 적게 남았으면 null(건너뜀) */
  assist(): number | null { const t = Math.min(ASSIST_MAX_MS, Math.floor(this.left() / 4)); return t >= ASSIST_MIN_MS ? t : null; }
  /** 답 만들기에 줄 시간. 너무 적게 남았으면 null(조각 옮기기로) */
  answer(): number | null { const t = this.left(); return t >= ANSWER_MIN_MS ? t : null; }
}

/** 조각을 임베딩할 때 넣는 글 — 제목 경로를 함께 넣어 「제2조」 같은 짧은 조각도 문맥을 갖게 한다 */
const chunkText = (c: { heading: string; text: string }) => `${c.heading}\n${c.text}`;

/**
 * 언어 모델 없이 조각을 옮길 때, 낱말 근거가 없는 조각은 유사도가 기준보다 이만큼 더 높아야 답한다.
 * 뜻이 가까운 것만으로는 「문서에 없는 것을 묻는 말」을 가리지 못하기 때문이다(「주차장에 충전기 있나요?」는 주차 조각과 가깝다).
 * 0.15 는 bge-m3 · 질문 45개 평가에서 고른 값이다(답하지 말아야 할 질문의 최고 유사도 0.61 < 0.50 + 0.15).
 */
const UNVERIFIED_MARGIN = 0.15;
const round = (n: number) => Math.round(n * 100) / 100;

export class KnowledgeService {
  private readonly store: Store;
  private readonly embedder: Embedder | null;
  private readonly answerer: Answerer;
  private readonly minScore: number;
  private readonly cacheSize: number;
  private readonly intentPicker?: IntentPicker;
  private readonly rewriter?: QueryRewriter;
  private readonly listAsker?: ListAsker;
  private readonly budget?: UsageBudget;
  private readonly fallback?: Answerer;
  private readonly turnBudgetMs: number;
  private readonly groundCheck: boolean;
  private readonly intentMinScore: number;
  private readonly choiceEmbed: { ok: number; ask: number; gap: number };
  private readonly choiceEmbedOn: boolean;
  /** 버튼 보기 글 → 벡터(만드는 중이면 null). 릴리스를 받을 때 미리 만든다 — 턴마다 새로 재는 것은 고객의 말 하나 */
  private readonly choiceVectors = new Map<string, Float32Array | null>();
  /** 인텐트 예시 묶음 → 예시 벡터. 만드는 중이면 ready 가 거짓 — 고객의 턴은 기다리지 않고 건너뛴다(예시 수백 개는 수십 초 걸린다) */
  private readonly intentVectors = new Map<string, { ready: boolean; rows: { name: string; text: string; v: Float32Array }[] }>();
  /** 조각 hash 묶음 → 색인(만드는 중이면 Promise) */
  private readonly indexes = new Map<string, Promise<KnowledgeIndex>>();

  constructor({ store, embedder, answerer, minScore, cacheSize = 50, intentPicker, rewriter, listAsker, budget, fallback, turnBudgetMs = TURN_BUDGET_MS, groundCheck = false, intentMinScore = 0.8, choiceEmbed = CHOICE_EMBED, choiceEmbedOn }: KnowledgeServiceOptions) {
    this.choiceEmbed = choiceEmbed;
    this.choiceEmbedOn = !!embedder && !embedder.fake && (choiceEmbedOn ?? embedder.key.startsWith('ollama:'));
    this.intentMinScore = intentMinScore;
    this.fallback = fallback;
    this.groundCheck = groundCheck;
    this.turnBudgetMs = turnBudgetMs;
    this.intentPicker = intentPicker;
    this.rewriter = rewriter;
    this.listAsker = listAsker;
    this.budget = budget;
    this.store = store;
    this.embedder = embedder;
    this.answerer = answerer;
    this.minScore = minScore ?? embedder?.defaultMinScore ?? 0;
    this.cacheSize = cacheSize;
  }

  /** 벡터를 저장 · 색인할 때의 열쇠. 임베딩을 쓰지 않으면 'keyword' */
  private get embeddingKey(): string { return this.embedder?.key ?? 'keyword'; }

  /**
   * /health 와 관리자 화면에 보여 줄 것 — 키는 넣지 않는다.
   * fake 는 바깥 모델 없이 도는 부분이 있다는 뜻이다(임베딩을 쓰지 않거나, 답을 조각 옮기기로 만든다).
   * minScore 는 유사도 기준(임베딩이 있을 때), minCoverage 는 낱말 근거 기준(질문 벡터가 없을 때)이다.
   */
  describe() {
    return { embedding: this.embeddingKey, answer: this.answerer.name, fake: !this.embedder || this.embedder.fake || this.answerer.fake, minScore: this.minScore, minCoverage: MIN_COVERAGE, intentAssist: this.intentPicker?.name ?? null, followUp: this.rewriter?.name ?? null };
  }

  /** 오늘의 사용량과 상한(상한을 두지 않았으면 null) */
  usage() {
    return this.budget ? this.budget.report() : Promise.resolve(null);
  }

  /** 언어 모델 한 번 — 상한 안이면 null, 넘었으면 어느 상한인지 */
  private takeLlm(session?: SessionUsage) {
    return this.budget ? this.budget.takeLlm(session) : Promise.resolve(null);
  }

  /**
   * 릴리스를 받을 때 부른다. 처음 보는 조각만 임베딩해 저장하고, 몇 개를 새로 했는지 돌려준다.
   * 임베딩이 실패하면 EmbeddingError 를 던진다 — 받는 쪽(app.ts)이 503 으로 답하면 설계 서비스가 다시 보낸다.
   */
  /** 인텐트 예시 · 버튼 보기 글의 벡터를 기다리지 않고 만들기 시작한다 — 릴리스 준비와 미리보기 세션을 열 때(관리자 시험 대화의 첫 턴부터 쓰게) */
  warm(snapshot: Snapshot): void {
    if (!this.embedder || this.embedder.fake) return;
    const bot = toBot(snapshot);
    this.intentIndex(intentShapes(bot));
    if (this.choiceEmbedOn) this.choiceIndex(choiceTexts(bot));
  }

  async prepare(snapshot: Snapshot): Promise<{ chunks: number; embedded: number }> {
    // 인텐트 예시 · 보기 글 벡터는 기다리지 않고 만들기 시작한다(다 되기 전의 턴은 임베딩 비교를 건너뛴다)
    this.warm(snapshot);
    const k = knowledgeOf(snapshot);
    const embedded = await this.ensureVectors(k);
    return { chunks: k.chunks.length, embedded };
  }

  /**
   * 이 스냅샷으로 문서를 찾는 지식(엔진에 넘긴다). 입력 하나를 처리하는 동안 같은 질문은 한 번만 찾고 답한다 —
   * 말을 나눌 때(classify)와 「못 알아들었을 때」 흐름의 문서 검색 노드가 같은 말을 다시 찾기 때문이다.
   * generate 가 false 면 모델을 부르지 않고 가장 가까운 조각을 그대로 돌려준다(관리자 화면의 나누기 확인용).
   */
  /** 인텐트 예시 묶음의 벡터 — 없으면 만들기 시작하고(기다리지 않음) 지금 상태를 돌려준다. 묶음이 같으면(같은 예시 · 엔터티) 릴리스가 달라도 재사용한다 */
  private intentIndex(intents: { name: string; examples: string[] }[]) {
    const key = createHash('sha1').update(this.embeddingKey + JSON.stringify(intents)).digest('hex');
    let entry = this.intentVectors.get(key);
    if (entry) return entry;
    entry = { ready: false, rows: [] };
    this.intentVectors.set(key, entry);
    if (this.intentVectors.size > 20) this.intentVectors.delete(this.intentVectors.keys().next().value!);
    const rows = intents.flatMap((it) => [...new Set(it.examples)].filter(Boolean).map((text) => ({ name: it.name, text })));
    const made = entry;
    this.embedder!.embed(rows.map((r) => r.text), 'document')
      .then((vs) => { made.rows = rows.map((r, i) => ({ ...r, v: vs[i] })); made.ready = true; })
      .catch(() => this.intentVectors.delete(key)); // 실패하면 다음 턴에 다시 만든다
    return entry;
  }

  /** 버튼 보기 글의 벡터 — 없는 글만 만들기 시작하고(기다리지 않음) 다 준비됐는지 돌려준다. 너무 많아지면 오래된 것부터 버린다 */
  private choiceIndex(texts: string[]): boolean {
    const missing = [...new Set(texts)].filter((x) => !this.choiceVectors.has(x));
    if (!missing.length) return texts.every((x) => this.choiceVectors.get(x));
    missing.forEach((x) => this.choiceVectors.set(x, null));
    while (this.choiceVectors.size > CHOICE_VECTOR_CAP) this.choiceVectors.delete(this.choiceVectors.keys().next().value!);
    this.embedder!.embed(missing, 'document')
      .then((vs) => missing.forEach((x, i) => this.choiceVectors.set(x, vs[i])))
      .catch(() => missing.forEach((x) => this.choiceVectors.delete(x))); // 실패하면 다음 턴에 다시 만든다
    return false;
  }

  knowledgeFor(snapshot: Snapshot, { generate = true, session }: { generate?: boolean; session?: SessionUsage } = {}): Knowledge {
    const k = knowledgeOf(snapshot);
    const allDocs = k.docs.map((d) => d.id);
    const groups = synonymGroups(snapshot);
    const memo = new Map<string, Promise<DocLookup>>();
    const picker = generate ? this.intentPicker : undefined;
    const rewriter = generate ? this.rewriter : undefined;
    const listAsker = generate ? this.listAsker : undefined;
    // 이 입력 하나(한 턴)의 마감 — 다시 쓰기 · 인텐트 보조 · 답 만들기가 함께 쓴다
    const clock = TurnClock.start(this.turnBudgetMs);
    return {
      ...(rewriter ? {
        rewrite: async (utterance: string, history: { who: 'me' | 'bot'; text: string }[]) => {
          const refused = await this.takeLlm(session);
          if (refused) return { query: utterance, notes: [`이어지는 질문: 언어 모델 ${refused === 'daily' ? '하루' : '대화당'} 상한에 닿아 다시 쓰지 않음`] };
          const timeoutMs = clock.assist();
          if (timeoutMs === null) return { query: utterance, notes: ['이어지는 질문: 한 턴의 모델 대기 예산이 남지 않아 다시 쓰지 않음'] };
          const r = await timed('rewrite', () => rewriter.rewrite({ utterance: maskForModel(utterance), history: history.map((t) => ({ who: t.who, text: maskForModel(t.text) })), timeoutMs }));
          return { query: r.query, notes: [`이어지는 질문: ${r.reason} (${r.model} · ${r.ms}ms)`] };
        },
      } : {}),
      ...(listAsker ? {
        askList: async (question: string, rows: string[], title: string) => {
          const refused = await this.takeLlm(session);
          if (refused) return { answer: null, notes: [`목록 질문: 언어 모델 ${refused === 'daily' ? '하루' : '대화당'} 상한에 닿아 건너뜀`] };
          const timeoutMs = clock.assist();
          if (timeoutMs === null) return { answer: null, notes: ['목록 질문: 한 턴의 모델 대기 예산이 남지 않아 건너뜀'] };
          const r = await timed('list_ask', () => listAsker.ask({ question: maskForModel(question), rows: rows.map(maskForModel), title, timeoutMs }));
          return { answer: r.answer, notes: [`목록 질문: ${r.reason} (${r.model} · ${r.ms}ms)`] };
        },
      } : {}),
      ...(picker ? {
        pickIntent: async (utterance: string, intents: { name: string; desc: string; examples: string[] }[]) => {
          if (!intents.length) return { intent: null, notes: [] };
          const refused = await this.takeLlm(session);
          if (refused) return { intent: null, notes: [`인텐트 보조: 언어 모델 ${refused === 'daily' ? '하루' : '대화당'} 상한에 닿아 건너뜀`] };
          const timeoutMs = clock.assist();
          if (timeoutMs === null) return { intent: null, notes: ['인텐트 보조: 한 턴의 모델 대기 예산이 남지 않아 건너뜀'] };
          const masked = maskForModel(utterance);
          const r = await timed('intent_assist', () => picker.pick({ utterance: masked, intents, timeoutMs }));
          return { intent: r.intent, notes: [`인텐트 보조: ${r.reason} (${r.model} · ${r.ms}ms)`] };
        },
      } : {}),
      ...(this.embedder && !this.embedder.fake ? {
        matchIntent: async (utterance: string, intents: { name: string; examples: string[] }[]) => {
          const none = (why: string) => ({ intent: null, score: 0, example: '', confident: false, notes: [`임베딩 인텐트: ${why}`] });
          const entry = this.intentIndex(intents);
          if (!entry.ready) return none('예시 벡터를 만드는 중이라 건너뜀');
          if (!entry.rows.length) return none('예시가 없음');
          if (this.budget && !(await this.budget.takeEmbedding())) return none('질문 임베딩 하루 상한에 닿아 건너뜀');
          let v: Float32Array;
          try { [v] = await timed('embed', () => this.embedder!.embed([maskForModel(utterance)], 'query')); } catch (error) { return none(`임베딩 실패(${error instanceof Error ? error.message : String(error)})`); }
          let best = entry.rows[0], score = -1;
          for (const row of entry.rows) { let s = 0; for (let d = 0; d < v.length; d++) s += v[d] * row.v[d]; if (s > score) { score = s; best = row; } }
          const rounded = Math.round(score * 1000) / 1000, confident = rounded >= this.intentMinScore;
          return { intent: best.name, score: rounded, example: best.text, confident, notes: [`임베딩 인텐트: ${best.name} ${rounded}(기준 ${this.intentMinScore}${confident ? ' 넘음' : ' 못 미침'}) ↔ 「${best.text}」`] };
        },
      } : {}),
      ...(this.choiceEmbedOn ? {
        matchChoice: async (utterance: string, options: { label: string; texts: string[] }[]) => {
          const none = (why: string) => ({ pick: null, ask: [], notes: [`보기 유사도: ${why}`] });
          if (!this.choiceIndex(options.flatMap((o) => o.texts))) return none('보기 벡터 준비 중이라 건너뜀');
          if (this.budget && !(await this.budget.takeEmbedding())) return none('질문 임베딩 하루 상한에 닿아 건너뜀');
          let v: Float32Array;
          try { [v] = await timed('embed', () => this.embedder!.embed([maskForModel(utterance)], 'query')); } catch (error) { return none(`임베딩 실패(${error instanceof Error ? error.message : String(error)})`); }
          const ranked = options.map((o) => {
            let score = -1, by = '';
            for (const x of o.texts) { const w = this.choiceVectors.get(x)!; let d = 0; for (let k = 0; k < v.length; k++) d += v[k] * w[k]; if (d > score) { score = d; by = x; } }
            return { label: o.label, score: Math.round(score * 1000) / 1000, by };
          }).sort((a, b) => b.score - a.score);
          const [top, second] = ranked, gap = Math.round((top.score - (second?.score ?? 0)) * 1000) / 1000;
          const { ok, ask } = this.choiceEmbed;
          const note = `보기 유사도: 「${top.label}」 ${top.score}${top.by !== top.label ? `(「${top.by}」)` : ''} · 2위와 차이 ${gap}(바로 ${ok} · 되물음 ${ask} · 차이 ${this.choiceEmbed.gap})`;
          if (top.score >= ok && gap >= this.choiceEmbed.gap) return { pick: top.label, ask: [], notes: [note] };
          if (top.score >= ask) return { pick: null, ask: second && gap < this.choiceEmbed.gap ? [top.label, second.label] : [top.label], notes: [note] };
          return { pick: null, ask: [], notes: [note] };
        },
      } : {}),
      find: async (query, { minScore, sources = null } = {}) => {
        // 지식에 없는 문서는 뺀다. 고른 문서가 하나도 없으면(지식이 들어가기 전의 그래프: 「환불규정.pdf」 같은 이름) 모든 문서에서 찾는다
        const known = (sources ?? []).filter((d) => allDocs.includes(d));
        const unknown = (sources ?? []).filter((d) => !allDocs.includes(d));
        // 모든 문서를 고른 것은 고르지 않은 것과 같다 — 같은 질문을 두 번 찾지 않게 열쇠를 맞춘다
        const scope = !known.length || allDocs.every((d) => known.includes(d)) ? null : [...known].sort();
        const key = JSON.stringify([query, minScore ?? null, scope]);
        let found = memo.get(key);
        if (!found) {
          found = timed('search', () => this.find(k, query, { minScore: minScore ?? this.minScore, sources: scope, generate, session, clock, groups }));
          memo.set(key, found);
        }
        const result = await found;
        if (!unknown.length) return result;
        const note = `노드가 고른 문서 중 지식에 없는 것은 빼고 찾음: ${unknown.join(', ')}${known.length ? '' : ' — 남은 것이 없어 모든 문서에서 찾음'}`;
        return { ...result, notes: [note, ...result.notes] };
      },
    };
  }

  /**
   * 검색 시험(관리자 지식 화면) — 고객 대화와 같은 순서로 찾고 답하되, 찾은 조각과 점수를 모두 돌려준다.
   */
  async probe(snapshot: Snapshot, query: string, { minScore, generate = true }: { minScore?: number; generate?: boolean } = {}) {
    const k = knowledgeOf(snapshot);
    let hits: Hit[] = [];
    if (k.chunks.length) {
      const index = await this.indexOf(k);
      const masked = maskForModel(query);
      const [queryVector] = this.embedder ? await this.embedder.embed([masked], 'query').catch(() => [null]) : [null];
      hits = index.search(masked, queryVector, { limit: 5 });
    }
    const { reply, notes } = await this.find(k, query, { minScore: minScore ?? this.minScore, sources: null, generate, clock: TurnClock.start(this.turnBudgetMs), groups: synonymGroups(snapshot) });
    return {
      minScore: minScore ?? this.minScore,
      minCoverage: MIN_COVERAGE,
      hits: hits.map((h) => ({ id: h.chunk.id, title: h.title, heading: h.chunk.heading, text: h.chunk.text, cosine: round(h.cosine), bm25: round(h.bm25), rrf: Math.round(h.rrf * 10000) / 10000, coverage: round(h.coverage), specific: h.specific })),
      reply,
      notes,
    };
  }

  private async find(k: SnapshotKnowledge, query: string, { minScore, sources, generate, session, clock, groups = [] }: { minScore: number; sources: string[] | null; generate: boolean; session?: SessionUsage; clock: TurnClock; groups?: string[][] }): Promise<DocLookup> {
    const notes: string[] = [];
    let covered = false;
    const none = (why: string): DocLookup => ({ reply: null, notes: [...notes, why], ...(covered ? { covered } : {}) });
    if (!k.chunks.length) return none('지식 문서가 없음');

    const masked = maskForModel(query);
    if (masked !== query) notes.push('개인정보를 가린 뒤 찾음');

    let index: KnowledgeIndex;
    try {
      index = await this.indexOf(k);
    } catch (error) {
      return none(`색인을 만들지 못함: ${error instanceof Error ? error.message : String(error)}`);
    }
    // 고객의 말이 문서에 없고 같은 뜻의 문서 말이 있으면 그 말을 덧붙여 찾는다(인터넷 → 와이파이). 판정은 고객이 한 말(masked) 그대로
    const docWords = docWordsFor(masked, this.vocabOf(index, k), groups);
    const searchText = docWords.length ? `${masked} (${docWords.join(' ')})` : masked;
    if (docWords.length) notes.push(`문서 말을 덧붙여 찾음: ${docWords.join(' · ')}`);
    let queryVector: Float32Array | null = null;
    if (!this.embedder) {
      // 임베딩을 쓰지 않는 구성 — 낱말로만 찾는다(상한도 세지 않는다)
    } else if (this.budget && !(await this.budget.takeEmbedding())) {
      notes.push('질문 임베딩 하루 상한에 닿아 낱말로만 찾음');
    } else {
      try {
        [queryVector] = await timed('embed', () => this.embedder!.embed([searchText], 'query'));
      } catch (error) {
        notes.push(`질문 임베딩 실패 — 낱말로만 찾음(${error instanceof Error ? error.message : String(error)})`);
      }
    }

    const hits = index.search(searchText, queryVector, { sources, limit: 5 });
    if (!hits.length) return none('맞는 조각 없음');
    const percent = (n: number) => `${Math.round(n * 100)}%`;
    notes.push('찾은 조각: ' + hits.slice(0, 3).map((h) => (queryVector
      ? `${h.chunk.heading}(뜻 ${h.cosine.toFixed(2)} · 낱말 ${h.bm25.toFixed(1)})`
      : `${h.chunk.heading}(낱말 겹침 ${percent(h.coverage)} · 낱말 ${h.bm25.toFixed(1)})`)).join(', '));

    // 문서 제목만 가리키는 넓은 질문(「환불 규정 알려줘」) — 조각 하나를 옮겨서는 답이 되지 않는다.
    // 언어 모델이 없으면 그 문서에 어떤 내용이 있는지(소제목)를 안내한다. 모델이 있으면 찾은 조각들로 모델이 답한다
    if (!this.answerer.verifies) {
      const outline = index.outline(masked, sources);
      if (outline) {
        notes.push(`문서 제목만 가리키는 질문 — 「${outline.title}」의 소제목 ${outline.sections.length}개를 안내함`);
        const answer = `「${outline.title}」에는 이런 내용이 있어요: ${outline.sections.join(' · ')}.\n이 가운데 궁금한 것을 물어봐 주세요.`;
        return { reply: { answer, label: outline.title, source: outline.title, sources: [outline.title], score: 1 }, notes };
      }
    }

    // 근거가 약하면 모델을 부르지 않는다. 벡터가 있으면 유사도로, 없으면 질문의 내용 낱말이 조각에 있는지로 본다
    let best: number;
    const basis: DocReply['basis'] = { by: queryVector ? 'vector' : 'words', min: queryVector ? minScore : MIN_COVERAGE, grounded: lexicallyGrounded(hits[0]) };
    if (queryVector) {
      best = Math.max(...hits.map((h) => h.cosine));
      if (best < minScore) return none(`근거가 약함 — 가장 가까운 조각 ${best.toFixed(2)} < 기준 ${minScore}`);
      // 모델이 걸러 주지 않을 때는 뜻이 가깝다는 것만으로 옮기지 않는다 — 낱말 근거가 있거나, 유사도가 훨씬 높아야 한다
      const strong = Math.min(0.99, minScore + UNVERIFIED_MARGIN);
      if (!this.answerer.verifies && !lexicallyGrounded(hits[0]) && hits[0].cosine < strong) {
        return none(`근거가 약함 — 뜻은 가깝지만(${hits[0].cosine.toFixed(2)}) 낱말 근거가 없고, 모델 없이 옮기기에는 ${strong.toFixed(2)} 에 못 미침`);
      }
    } else {
      best = hits[0].coverage;
      if (!lexicallyGrounded(hits[0])) {
        return none(hits[0].specific
          ? `근거가 약함 — 질문의 낱말이 조각에 충분히 없음(겹침 ${percent(best)} < 기준 ${percent(MIN_COVERAGE)})`
          : '근거가 약함 — 어느 문서에나 있는 낱말이나 수량만 겹침');
      }
    }

    // 문서가 다루지 않는 것을 물었다 — 질문의 명사 절반 이상이 찾은 조각 어디에도 없다(근거 뒤 검사를 켰을 때). 모델을 부르면 그럴듯하게 지어낸다.
    // 낱말 모드(조각 옮기기)에는 걸지 않는다 — 바꿔 말한 질문의 맞는 답까지 막았다(키 없는 모드 평가 기준선이 깨짐). 그 모드는 원문을 옮길 뿐 지어내지 않는다
    if (this.groundCheck) {
      const words = absentQuestionWords(masked, hits, { predicates: predicateWords(masked), groups });
      if (mostlyAbsent(words)) return none(`답하지 않음 — 질문의 ${words.absent.slice(0, 3).map((w) => `「${w}」`).join(' · ')}이 찾은 문서 어디에도 없음(질문의 명사 ${words.nouns.length}개 중 ${words.absent.length}개 — 문서가 다루지 않는 것)`);
      if (words.absent.length) notes.push(`문서에 없는 질문 낱말 ${words.absent.map((w) => `「${w}」`).join(' · ')}(명사 ${words.nouns.length}개 중 ${words.absent.length}개 — 절반에 못 미쳐 답을 만듦)`);
    }
    // 여기까지 왔으면 문서가 다루는 질문이다 — 뒤에서 답을 막아도 인텐트 보조로 넘기지 않는다
    covered = true;

    if (!generate) return { reply: this.replyOf(hits[0].chunk.text, [hits[0]], best, basis), notes };

    // 근거가 충분할 때만 상한을 쓴다 — 답할 근거가 없는 말에는 모델을 부르지도 세지도 않는다.
    // 모델이 아닌 답 제공자(조각 옮기기)는 세지 않는다 — LLM 을 끈 운영 데모가 하루 300번 뒤 문서 답을 모두 막던 것
    const refused = this.answerer.verifies ? await this.takeLlm(session) : null;
    // 모델 없이 조각을 그대로 옮긴다(모델 실패 · 상한) — 모델이 걸러 주지 않으므로 키 없는 모드와 같은 엄한 기준을 넘는 조각만 옮긴다.
    // 옮길 조각은 융합 1위가 아니라 낱말 근거가 가장 큰 것 — 뜻으로만 가까운 옆 조각(「세탁」을 물었는데 「소재」)을 옮기지 않게
    const copy = async (copier: Answerer): Promise<{ reply: DocReply; model: string } | null> => {
      const strong = Math.min(0.99, minScore + UNVERIFIED_MARGIN);
      const ordered = bestForCopy(hits);
      const pool = lexicallyGrounded(ordered[0]) ? ordered : queryVector && hits[0].cosine >= strong ? hits : null;
      if (!pool) return null;
      const copied = await copier.answer({ question: masked, hits: pool });
      return copied.kind === 'answered' ? { reply: this.replyOf(copied.text, copied.cited.map((i) => pool[i]), best, basis), model: copied.model } : null;
    };
    if (refused) {
      // 상한에 닿아도 근거가 충분하면 문서 답을 막지 않는다 — 모델을 부르지 않으므로 세지 않고 비용도 없다. 옮길 만큼 근거가 굳지 않을 때만 상한 안내로
      const which = refused === 'daily' ? '하루' : '대화당';
      const copied = await copy(this.fallback ?? LIMIT_COPIER);
      if (copied) return { reply: copied.reply, notes: [...notes, `언어 모델 상한 — 조각 옮기기로 답함(${which} 상한 · ${copied.model})`] };
      return { reply: null, notes: [...notes, `언어 모델 ${which} 상한에 닿았고, 모델 없이 옮기기에는 근거가 약해 답을 만들지 않음`], limited: refused };
    }
    // 남은 예산만 준다 — 다 썼으면 부르지 않고 모델 실패와 같은 길(조각 옮기기)로
    const timeoutMs = clock.answer();
    const result: AnswerResult = timeoutMs === null
      ? { kind: 'failed', reason: '한 턴의 모델 대기 예산을 다 씀', model: this.answerer.name, ms: 0 }
      : await timed('answer', () => this.answerer.answer({ question: masked, hits, timeoutMs }));
    const spent = `${result.model} · ${result.ms}ms${result.kind === 'answered' && result.usage ? ` · 토큰 ${result.usage.input}+${result.usage.output}` : ''}`;
    if (result.kind === 'failed' && this.fallback) {
      // 모델이 꺼져 있거나 늦으면 조각 옮기기로
      const copied = await copy(this.fallback);
      if (copied) {
        notes.push(`언어 모델 실패 — ${result.reason} (${spent}) → 조각을 그대로 옮김(${copied.model})`);
        return { reply: copied.reply, notes };
      }
      return none(`언어 모델 실패 — ${result.reason} (${spent}). 모델 없이 옮기기에는 근거가 약해 답하지 않음`);
    }
    if (result.kind !== 'answered') return none(`답하지 않음 — ${result.reason} (${spent})`);
    if (this.groundCheck) {
      const cited = result.cited.map((i) => hits[i]);
      const strong = Math.min(0.99, minScore + UNVERIFIED_MARGIN);
      const predicates = predicateWords(masked);
      // 낱말 겹침 · 유사도가 약해도 인용한 조각이 질문의 명사를 절반 이상 덮으면 근거로 본다(군말이 많은 질문: 「입었던 옷인데 불량이면 수선 받을 수 있나요」)
      const groundedQuestion = cited.some((h) => lexicallyGrounded(h) || (queryVector !== null && h.cosine >= strong)) || nounCoverage(masked, cited, { predicates, groups }) >= 0.5;
      const verdict = await timed('ground', () => checkAnswer({ answer: result.text, cited, groundedQuestion, missingQuestionWords: missingWords(masked, cited, { predicates, groups }), questionWords: contentWords(masked), question: masked, others: hits.filter((_h, i) => !result.cited.includes(i)), predicates, groups }));
      if (!verdict.ok) return none(`답하지 않음 — ${verdict.reason} (${spent})`);
      notes.push(`근거 뒤 검사 통과 — 답 낱말의 ${Math.round(verdict.support * 100)}% 가 인용한 조각에 있음`);
    }
    notes.push(`답을 만듦 (${spent}) · 인용 ${result.cited.length}개`);
    return { reply: this.replyOf(result.text, result.cited.map((i) => hits[i]), best, basis), notes };
  }

  private replyOf(answer: string, cited: Hit[], score: number, basis: DocReply['basis']): DocReply {
    const sources = [...new Set(cited.map((h) => h.chunk.heading))];
    // 출처 줄 · 문서 끝 꼬리말은 본문에서 뺀다 — 근거는 sources 로 답 아래에 보인다(고칠목록 E-8)
    return { answer: dropSourceLines(answer), label: cited[0].title, source: sources[0], sources, score: round(score), basis };
  }

  /** 지식 문서 전체의 낱말(문서 말로 바꿔 찾기에 씀) — 색인마다 한 번 만든다 */
  private readonly vocabs = new WeakMap<KnowledgeIndex, WordSource>();
  private vocabOf(index: KnowledgeIndex, k: SnapshotKnowledge): WordSource {
    let v = this.vocabs.get(index);
    if (!v) { v = wordSource(k.chunks.map((c) => `${c.heading}\n${c.text}`).join('\n')); this.vocabs.set(index, v); }
    return v;
  }

  /** 지식의 색인 — 조각 hash 묶음이 같으면 같은 색인을 쓴다(릴리스 번호가 달라도) */
  private indexOf(k: SnapshotKnowledge): Promise<KnowledgeIndex> {
    const key = createHash('sha256').update(this.embeddingKey + '\n' + k.chunks.map((c) => c.hash).join('\n')).digest('hex');
    let index = this.indexes.get(key);
    if (index) {
      this.indexes.delete(key);
      this.indexes.set(key, index); // 최근에 쓴 것을 뒤로 — 오래 안 쓴 것부터 버린다
      return index;
    }
    index = this.build(k);
    index.catch(() => this.indexes.delete(key)); // 실패한 것은 다음에 다시 만든다
    this.indexes.set(key, index);
    while (this.indexes.size > this.cacheSize) this.indexes.delete(this.indexes.keys().next().value!);
    return index;
  }

  private async build(k: SnapshotKnowledge): Promise<KnowledgeIndex> {
    if (!this.embedder) return new KnowledgeIndex(k, k.chunks.map(() => null));
    await this.ensureVectors(k);
    const vectors = await this.store.vectors(this.embedder.key, k.chunks.map((c) => c.hash));
    return new KnowledgeIndex(k, k.chunks.map((c) => vectors.get(c.hash) ?? null));
  }

  /** 저장된 벡터가 없는 조각만 임베딩해 저장한다. 새로 임베딩한 수를 돌려준다 */
  private async ensureVectors(k: SnapshotKnowledge): Promise<number> {
    if (!this.embedder) return 0;
    const hashes = [...new Set(k.chunks.map((c) => c.hash))];
    const have = await this.store.vectors(this.embedder.key, hashes);
    const missing = k.chunks.filter((c, i, all) => !have.has(c.hash) && all.findIndex((x) => x.hash === c.hash) === i);
    if (!missing.length) return 0;
    const vectors = await this.embedder.embed(missing.map(chunkText), 'document');
    await this.store.putVectors(this.embedder.key, missing.map((c, i) => ({ hash: c.hash, vector: vectors[i] })));
    return missing.length;
  }
}

/** 같은 뜻으로 보는 말 무리 — 봇 목록 엔터티의 값마다 대표값 + 동의어(「세탁」 · 「빨래」 · 「물세탁」). 근거 뒤 검사가 고객과 문서의 다른 말을 맞출 때 쓴다 */
function synonymGroups(snapshot: Snapshot): string[][] {
  return [...(snapshot.entities ?? []).filter((e) => e.type === 'list').flatMap((e) => e.values.map((v) => [v.value, ...v.synonyms].filter(Boolean))), ...COMMON_SYNONYMS];
}
