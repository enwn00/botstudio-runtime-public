// 시작점: 환경 값을 읽고, 저장소를 열고, HTTP 서버를 띄운다. 무엇을 쓸지는 여기서만 정하고 buildApp 에 넘긴다.
import { buildApp } from './app.ts';
import { readConfig } from './config.ts';
import { OllamaEmbedder, VoyageEmbedder, type Embedder } from './knowledge/embedder.ts';
import { UsageBudget } from './knowledge/budget.ts';
import { KnowledgeService } from './knowledge/service.ts';
import { ExtractiveAnswerer } from './llm/answerer.ts';
import { ClaudeAnswerer } from './llm/claude.ts';
import { ClaudeIntentPicker } from './llm/intent.ts';
import { ClaudeQueryRewriter } from './llm/rewrite.ts';
import { ClaudeListAsker } from './llm/listask.ts';
import { OllamaAnswerer, OllamaIntentPicker, OllamaQueryRewriter } from './llm/ollama.ts';
import { WebhookNotifier } from './notify.ts';
import { startSessionSweeper } from './session-sweeper.ts';
import { AiRuns, startAiRunSweeper } from './ai-builder/runs.ts';
import { MemoryStore } from './store/memory.ts';
import { MysqlStore } from './store/mysql.ts';
import type { Store } from './store/store.ts';
import { setTypoLimits } from './engine/typo.ts';

const config = readConfig();

/** DB 가 아직 뜨는 중일 수 있어 잠깐씩 기다리며 다시 붙는다 */
async function openStore(): Promise<Store> {
  if (config.store === 'memory') return new MemoryStore();
  for (let attempt = 1; ; attempt++) {
    try {
      return await MysqlStore.open(config.db);
    } catch (error) {
      if (attempt >= 30) throw error;
      console.log(`[runtime] DB 를 기다립니다(${attempt}/30): ${error instanceof Error ? error.message : error}`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

const store = await openStore();
// 키가 없으면 임베딩 없이 낱말로 찾고, 찾은 조각을 그대로 옮겨 답한다(/health 의 knowledge.fake 로 알 수 있다).
// EMBEDDING_PROVIDER=ollama 면 이 컴퓨터의 Ollama 로 뜻까지 찾는다 — 문서와 고객의 말이 바깥으로 나가지 않는다.
const embedders: Record<typeof config.embedding.provider, () => Embedder | null> = {
  voyage: () => new VoyageEmbedder({ apiKey: config.embedding.apiKey, model: config.embedding.model, dim: config.embedding.dim }),
  ollama: () => new OllamaEmbedder({ model: config.embedding.model, baseUrl: config.embedding.ollamaUrl }),
  keyword: () => null,
};
const embedder = embedders[config.embedding.provider]();
// 언어 모델 — Claude(키) · Ollama(OLLAMA_URL, 운영자가 정한 주소라 공인 주소 검사를 거치지 않는다) · 조각 옮기기
const ollama = { baseUrl: config.embedding.ollamaUrl, model: config.llm.model, timeoutMs: config.llm.timeoutMs, keepAlive: config.llm.keepAlive };
const claude = { apiKey: config.llm.apiKey, model: config.llm.model, timeoutMs: config.llm.timeoutMs };
const answerer = config.llm.provider === 'anthropic' ? new ClaudeAnswerer({ ...claude, effort: config.llm.effort })
  : config.llm.provider === 'ollama' ? new OllamaAnswerer(ollama)
  : new ExtractiveAnswerer();
const intentPicker = !config.llm.intentAssist ? undefined
  : config.llm.provider === 'anthropic' ? new ClaudeIntentPicker(claude)
  : config.llm.provider === 'ollama' ? new OllamaIntentPicker(ollama)
  : undefined;
const rewriter = !config.llm.followUp ? undefined
  : config.llm.provider === 'anthropic' ? new ClaudeQueryRewriter(claude)
  : config.llm.provider === 'ollama' ? new OllamaQueryRewriter(ollama)
  : undefined;
// Ollama 는 집 안의 다른 컴퓨터일 수 있다 — 꺼져 있으면 조각 옮기기로 떨어진다(키 없는 모드와 같은 엄한 기준을 넘을 때만)
const fallback = config.llm.provider === 'ollama' ? new ExtractiveAnswerer() : undefined;
// 비용 상한 — 하루 집계는 저장소에 남아 재시작해도 이어진다
const budget = new UsageBudget(store, config.usage);
setTypoLimits(config.typo);
// 목록 질문 — Claude 일 때만(이어지는 질문 설정을 함께 따른다)
const listAsker = config.llm.followUp && config.llm.provider === 'anthropic' ? new ClaudeListAsker(claude) : undefined;
const knowledge = new KnowledgeService({ store, embedder, answerer, minScore: config.knowledgeMinScore, intentPicker, rewriter, listAsker, budget, fallback, turnBudgetMs: config.llm.turnBudgetMs, groundCheck: config.llm.groundCheck, intentMinScore: config.intentEmbedMin, choiceEmbed: config.choiceEmbed });
// 새 대화 · 상담사 연결 알림 — 주소가 있을 때만. 보내지 못하면 기록에 경고 한 줄(주소는 적지 않는다)
const notifier = config.notify.url
  ? new WebhookNotifier({ ...config.notify, timeZone: config.usage.timeZone, log: (message) => app.log.warn(message) })
  : undefined;
// AI 봇 만들기 실행 — 키는 내부 요청 머리로만 받아 실행이 도는 동안 메모리에 둔다
// Ollama 모드 — 답 만들기와 같은 Ollama. 모델은 답 만들기가 Ollama 면 그 모델, 아니면 qwen3:8b
const aiOllamaModel = config.llm.provider === 'ollama' ? config.llm.model : 'qwen3:8b';
const aiRuns = new AiRuns(store, { mockStepMs: config.aiBuilderMockStepMs, ollama: { url: config.embedding.ollamaUrl, model: aiOllamaModel, numCtx: config.aiBuilderOllamaCtx, keepAlive: config.llm.keepAlive } });
const app = buildApp({
  aiRuns,
  knowledge,
  notifier,
  store,
  internalSecret: config.internalSecret,
  logger: true,
  rateLimit: config.rateLimitPerMinute > 0 ? { max: config.rateLimitPerMinute, windowMs: 60_000 } : undefined,
  trustProxyHops: config.trustProxyHops,
  demoNotice: config.demoNotice,
  customerTokenSecret: config.customerTokenSecret,
  idvProvider: config.idvProvider,
  handoffProvider: config.handoffProvider,
  resumeHours: config.sessionIdleHours > 0 ? config.sessionIdleHours : 24,
  keepReleases: config.releaseKeep,
  toolAllowedHosts: config.toolAllowedHosts,
  fetchPrivateHosts: config.fetchPrivateHosts,
  webAllowedHosts: config.webAllowedHosts,
  mediaRateLimit: config.mediaRateLimitPerMinute > 0 ? { max: config.mediaRateLimitPerMinute, windowMs: 60_000 } : undefined,
  // AI 봇 만들기의 Ollama 모드가 켜졌는지 볼 곳
  aiBuilder: { ollamaUrl: config.embedding.ollamaUrl, ollamaModel: aiOllamaModel },
});

const stopSweeper = config.sessionIdleHours > 0
  ? startSessionSweeper(store, { idleMs: config.sessionIdleHours * 3_600_000, everyMs: config.sessionSweepMinutes * 60_000, log: app.log })
  : () => {};
// 에이전트와의 대화 기록은 정한 날(기본 30일)이 지나면 지운다
const stopAiRunSweeper = startAiRunSweeper(store, { maxAgeMs: config.aiBuilderHistoryDays * 86_400_000, everyMs: config.sessionSweepMinutes * 60_000, log: app.log });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    stopSweeper();
    stopAiRunSweeper();
    void aiRuns.close().then(() => app.close()).then(() => store.close()).then(() => process.exit(0));
  });
}

await app.listen({ host: config.host, port: config.port });
const described = knowledge.describe();
app.log.info(`지식 검색: 임베딩 ${embedder ? embedder.key : '없음 — 낱말로만 찾음'} · 답 ${answerer.name}${answerer.fake ? '(조각 옮기기 — ANTHROPIC_API_KEY 없음)' : ''}${fallback ? '(모델이 꺼져 있으면 조각 옮기기)' : ''} · 근거 기준 ${embedder ? `유사도 ${described.minScore}` : `낱말 겹침 ${described.minCoverage}`} · 임베딩 인텐트 ${embedder && !embedder.fake ? `기준 ${config.intentEmbedMin}` : '끔'} · 보기 유사도 ${embedder?.key.startsWith('ollama:') ? `${config.choiceEmbed.ok} · ${config.choiceEmbed.ask} · 차이 ${config.choiceEmbed.gap}` : '끔(Ollama 아님)'} · 오타 맞춤 ${config.typo.on ? `자모 거리 ${config.typo.maxShort}(${config.typo.longFrom}글자 이상 ${config.typo.maxLong})` : '끔'} · 인텐트 보조 ${intentPicker ? intentPicker.name : '끔'} · 이어지는 질문 ${rewriter ? rewriter.name : '끔'} · 목록 질문 ${listAsker ? listAsker.name : '끔'}`);
const limit = (n: number) => (n > 0 ? `${n}번` : '제한 없음');
app.log.info(`비용 상한(${config.usage.timeZone} 하루): 언어 모델 하루 ${limit(config.usage.llmDaily)} · 대화당 ${limit(config.usage.llmPerSession)} · 고객 말 임베딩 하루 ${limit(config.usage.embeddingDaily)} · 데모 안내 ${config.demoNotice ? '켬' : '끔'}`);
app.log.info(`바깥 호출: 도구 허용 호스트 ${config.toolAllowedHosts.join(', ') || '없음'} · 사설 주소 허용 ${config.fetchPrivateHosts.join(', ') || '없음'} · 이미지 대신 받기 ${config.mediaRateLimitPerMinute > 0 ? `주소마다 1분에 ${config.mediaRateLimitPerMinute}번` : '제한 없음'}`);
const { notify } = config;
app.log.info(`대화 알림: ${notify.url ? `켬 — ${notify.events.map((e) => (e === 'start' ? '새 대화' : '상담사 연결')).join(' · ')} · 봇 ${notify.bots.join(', ') || '전부'} · 같은 주소가 ${notify.quietMinutes}분 안에 다시 시작하면 생략 · 한 시간 ${notify.perHour > 0 ? `${notify.perHour}건까지` : '제한 없음'}` : '끔(NOTIFY_WEBHOOK_URL 없음)'}`);
app.log.info(`호출 제한: ${config.rateLimitPerMinute > 0 ? `주소마다 1분에 ${config.rateLimitPerMinute}번` : '끔'} · 오래된 세션 정리: ${config.sessionIdleHours > 0 ? `${config.sessionIdleHours}시간 입력이 없으면 지움` : '끔'} · 옛 릴리스 정리: ${config.releaseKeep > 0 ? `봇마다 최신 ${config.releaseKeep}개와 하던 대화의 릴리스만 남김` : '끔'}`);
