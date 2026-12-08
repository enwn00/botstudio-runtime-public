// 환경 값. 비밀과 DB 접속 정보는 코드에 두지 않고 환경에서 받는다.
import { NOTIFY_EVENTS, type NotifyEvent } from './notify.ts';
import type { MysqlConfig } from './store/mysql.ts';
import { DEFAULT_TYPO, type TypoLimits } from './engine/typo.ts';

export interface Config {
  host: string;
  port: number;
  internalSecret: string;
  store: 'mysql' | 'memory';
  db: MysqlConfig;
  /** 대화 API(/v1/*)를 한 사람(주소)이 1분에 부를 수 있는 횟수. 0 이면 제한하지 않는다 */
  rateLimitPerMinute: number;
  /** 앞에 둔 프록시의 수. 1 이상이면 X-Forwarded-For 에서 고객 주소를 읽는다(호출 제한에 쓴다) */
  trustProxyHops: number;
  /** 이 시간 동안 아무 입력이 없던 대화 세션을 지운다. 0 이면 지우지 않는다 */
  sessionIdleHours: number;
  /** 오래된 세션을 몇 분마다 찾아 지우는지 */
  sessionSweepMinutes: number;
  /** AI 봇 만들기 실행 기록(에이전트와의 대화)을 남겨 두는 날 수. 지나면 지운다(세션 정리와 같은 간격으로 찾는다) */
  aiBuilderHistoryDays: number;
  /** AI 봇 만들기 Ollama 모드의 문맥 길이(토큰) — Ollama 기본(4096)으로는 도구 설명 · 봇 읽기 결과가 들어가지 않는다 */
  aiBuilderOllamaCtx: number;
  /** AI 봇 만들기 흉내 모드의 답마다 기다리는 시간(ms) — 한순간에 끝나 [멈추기]를 누를 틈이 없지 않게 */
  aiBuilderMockStepMs: number;
  /** 봇마다 남길 릴리스 수. 새 릴리스를 받을 때 그보다 오래된 것을 지운다(하던 대화가 묶인 것은 남긴다). 0 이면 지우지 않는다 */
  releaseKeep: number;
  /**
   * 답을 만드는 곳. anthropic 은 Claude(키 필요), ollama 는 Ollama(OLLAMA_URL, 기본 모델 qwen3:8b — 클라우드로 나가지 않음),
   * extractive 는 조각 옮기기(가장 앞선 근거 조각을 그대로 옮김). 비우면 키가 있으면 anthropic, 없으면 extractive
   */
  llm: { provider: 'anthropic' | 'ollama' | 'extractive'; apiKey: string; model: string; effort: Effort; timeoutMs: number; turnBudgetMs: number; keepAlive: string; groundCheck: boolean; intentAssist: boolean; followUp: boolean };
  /**
   * 임베딩. voyage 는 바깥 API(키 필요), ollama 는 이 컴퓨터의 Ollama(바깥으로 나가지 않음),
   * keyword 는 임베딩 없이 낱말로만 찾는다(키가 없을 때의 기본)
   */
  embedding: { provider: 'voyage' | 'ollama' | 'keyword'; apiKey: string; model: string; dim: number; ollamaUrl: string };
  /** 「근거가 약하다」의 기준(코사인 유사도). 없으면 임베딩 모델의 기본값. 낱말로만 찾을 때는 쓰지 않는다 */
  knowledgeMinScore?: number;
  /** 임베딩 인텐트 맞추기의 확신 기준(코사인, INTENT_EMBED_MIN). 기본 0.8 */
  intentEmbedMin: number;
  /** 버튼 보기 유사도 기준(코사인) — 바로 고름 · 되물음 · 1 · 2위 차이(CHOICE_EMBED_OK · ASK · GAP). 임베딩이 Ollama 일 때만 쓴다 */
  choiceEmbed: { ok: number; ask: number; gap: number };
  /**
   * 봇 낱말 오타 맞추기(engine/typo.ts) — TYPO_FIX(on · off, 기본 on), TYPO_MIN_LEN(기본 2글자), TYPO_MAX_SHORT(두 · 세 글자의 최대 자모 거리, 기본 1),
   * TYPO_MAX_LONG(긴 낱말의 최대 자모 거리, 기본 2), TYPO_LONG_FROM(긴 낱말로 보는 글자 수, 기본 4)
   */
  typo: TypoLimits;
  /** 비용 상한 — 언어 모델(하루 · 대화당), 고객 말 임베딩(하루). 0 이면 제한 없음 */
  usage: { llmDaily: number; llmPerSession: number; embeddingDaily: number; timeZone: string };
  /** 챗봇 화면 위에 띄우는 안내(공개 데모용). 비어 있으면 띄우지 않는다 */
  demoNotice: string;
  /** 공개 채널의 고객 식별 토큰을 검증할 키(CUSTOMER_TOKEN_SECRET). 비우면 토큰을 읽지 않는다(customer-token.ts) */
  customerTokenSecret: string;
  /** 휴대폰 본인인증 제공자(IDV_PROVIDER). 지금은 시험용 흉내(mock)만 — 다른 값이면 본인인증 항목은 「사용할 수 없음」 */
  idvProvider: string;
  /** 상담사 연결 제공자(HANDOFF_PROVIDER). 지금은 흉내(mock)만 — 연결을 알리기만 하고 실제 상담사에게 넘기지 않는다. 챗봇 화면이 「시연이라 연결되지 않아요」를 띄운다 */
  handoffProvider: string;
  /** 관리자가 등록한 API 도구가 부를 수 있는 호스트. 비어 있으면 아무 데도 부르지 않는다(「시스템 오류」) */
  toolAllowedHosts: string[];
  /**
   * 사설 · 내부 주소로 가도 되는 곳(도구 호출 · 이미지 대신 받기 · 웹 콘텐츠 공통) — 「호스트」 또는 「호스트:포트」. 비어 있으면 사설 주소로는 아무 데도 가지 않는다.
   * 개발용 목업(host.docker.internal:8411)처럼 운영자가 일부러 여는 곳만 넣는다
   */
  fetchPrivateHosts: string[];
  /** 이미지 대신 받기(/v1/media)를 한 사람(주소)이 1분에 부를 수 있는 횟수. 0 이면 제한하지 않는다 */
  mediaRateLimitPerMinute: number;
  /** 웹 콘텐츠가 가져올 수 있는 호스트. 비어 있으면 공인 주소 어디든(관리자가 노드에 정한 주소) — 운영에서 좁히고 싶을 때만 넣는다 */
  webAllowedHosts: string[];
  /**
   * 대화 알림(notify.ts) — 새 대화 · 상담사 연결을 운영자의 메신저(슬랙 Incoming Webhook 등)로. url 이 비면 끈다.
   * bots 가 비면 모든 봇, quietMinutes 안에 같은 주소가 다시 시작한 대화는 알리지 않고, 한 시간에 perHour 건까지
   */
  notify: { url: string; bots: string[]; events: NotifyEvent[]; quietMinutes: number; perHour: number };
}

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** 예전 이름 — 키 없이 돌던 방식을 「fake」라고 불렀다. 지금 이름으로 읽는다 */
const LEGACY: Record<string, Record<string, string>> = { LLM_PROVIDER: { fake: 'extractive' }, EMBEDDING_PROVIDER: { fake: 'keyword' } };

/** 이름 있는 고르기 값을 읽는다. 비어 있으면 기본값(키가 있으면 바깥 모델, 없으면 키 없는 방식) */
function choice<T extends string>(env: NodeJS.ProcessEnv, key: string, allowed: T[], fallback: T): T {
  const given = (env[key] ?? '').trim();
  const raw = LEGACY[key]?.[given] ?? given;
  if (!raw) return fallback;
  if (!allowed.includes(raw as T)) throw new Error(`${key} 는 ${allowed.join(' · ')} 중 하나여야 합니다(지금 값: ${raw}).`);
  return raw as T;
}

/** 0 이상의 정수인 환경 값을 읽는다. 비어 있으면 기본값, 숫자가 아니면 사람이 읽을 문장으로 멈춘다 */
function wholeNumber(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${key} 는 0 이상의 정수여야 합니다(지금 값: ${raw}).`);
  return value;
}

/** 0~1 사이의 소수. 비어 있으면 없음 */
function minScore(env: NodeJS.ProcessEnv): number | undefined {
  const raw = (env.KNOWLEDGE_MIN_SCORE ?? '').trim();
  if (!raw) return undefined;
  const value = Number(raw);
  if (!(value > 0 && value < 1)) throw new Error(`KNOWLEDGE_MIN_SCORE 는 0 과 1 사이의 소수여야 합니다(지금 값: ${raw}).`);
  return value;
}

/** 0 과 1 사이의 기준값(없으면 기본값) */
function unitScore(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = (env[name] ?? '').trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!(value > 0 && value < 1)) throw new Error(`${name} 는 0 과 1 사이의 소수여야 합니다(지금 값: ${raw}).`);
  return value;
}

/** 챗봇 화면의 안내 문장 — 300자까지 */
function demoNotice(env: NodeJS.ProcessEnv): string {
  const text = (env.DEMO_NOTICE ?? '').trim();
  if (text.length > 300) throw new Error('DEMO_NOTICE 는 300자까지 넣을 수 있습니다.');
  return text;
}

/** 하루를 가르는 시간대 — Intl 이 아는 이름이어야 한다 */
function timeZone(env: NodeJS.ProcessEnv): string {
  const raw = (env.USAGE_TIMEZONE ?? '').trim() || 'Asia/Seoul';
  try { new Intl.DateTimeFormat('en-CA', { timeZone: raw }); } catch { throw new Error(`USAGE_TIMEZONE 은 Asia/Seoul 같은 시간대 이름이어야 합니다(지금 값: ${raw}).`); }
  return raw;
}

/** 알림을 보낼 주소 — 비밀이라 틀려도 값을 오류 문장에 넣지 않는다 */
function notifyUrl(env: NodeJS.ProcessEnv): string {
  const raw = (env.NOTIFY_WEBHOOK_URL ?? '').trim();
  if (!raw) return '';
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('NOTIFY_WEBHOOK_URL 은 https:// 로 시작하는 주소여야 합니다(값은 비밀이라 여기에 적지 않음).'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('NOTIFY_WEBHOOK_URL 은 https:// 로 시작하는 주소여야 합니다(값은 비밀이라 여기에 적지 않음).');
  return raw;
}

/** 알릴 일(쉼표로 여럿) — 비우면 둘 다 */
function notifyEvents(env: NodeJS.ProcessEnv): NotifyEvent[] {
  const given = hostList(env.NOTIFY_EVENTS);
  if (!given.length) return [...NOTIFY_EVENTS];
  const wrong = given.filter((e) => !NOTIFY_EVENTS.includes(e as NotifyEvent));
  if (wrong.length) throw new Error(`NOTIFY_EVENTS 는 ${NOTIFY_EVENTS.join(' · ')} 를 쉼표로 이은 것이어야 합니다(모르는 값: ${wrong.join(', ')}).`);
  return [...new Set(given)] as NotifyEvent[];
}

/** 쉼표로 이은 호스트 목록 */
const hostList = (raw: string | undefined): string[] => (raw ?? '').split(',').map((h) => h.trim()).filter(Boolean);

/**
 * 버튼 보기 유사도 기준의 기본값(bge-m3) — 4-8-c 개발 세트(choice-eval-dev, 80문장)로 정함. 보기 이름이 짧아 점수가 인텐트 예시보다 낮다:
 * 고르면 안 되는 말의 가장 높은 점수가 0.682 라 바로 고르는 기준을 그 위 0.70 에 두고, 되물음은 그 말에 되묻는 것이 하나뿐인 0.62(docker 평가 문서 4-8-c)
 */
export const CHOICE_EMBED = { ok: 0.7, ask: 0.62, gap: 0.05 } as const;

/** 고객 식별 토큰 키 — 비우면 끔, 넣으면 32자 이상(짧은 키는 서명을 맞혀 볼 수 있다) */
function customerTokenSecret(env: NodeJS.ProcessEnv): string {
  const v = (env.CUSTOMER_TOKEN_SECRET ?? '').trim();
  if (v && v.length < 32) throw new Error('CUSTOMER_TOKEN_SECRET 은 32자 이상으로 넣어 주세요(비우면 고객 식별 토큰을 쓰지 않음).');
  return v;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const internalSecret = env.INTERNAL_SECRET ?? '';
  if (internalSecret.length < 16) throw new Error('INTERNAL_SECRET 을 16자 이상으로 넣어 주세요(설계 서비스와 같은 값).');
  const sessionSweepMinutes = wholeNumber(env, 'SESSION_SWEEP_MINUTES', 10);
  if (sessionSweepMinutes < 1) throw new Error('SESSION_SWEEP_MINUTES 는 1 이상이어야 합니다.');
  const aiBuilderHistoryDays = wholeNumber(env, 'AI_BUILDER_HISTORY_DAYS', 30);
  const aiBuilderOllamaCtx = wholeNumber(env, 'AI_BUILDER_OLLAMA_CTX', 16_384);
  const aiBuilderMockStepMs = wholeNumber(env, 'AI_BUILDER_MOCK_STEP_MS', 400);
  if (aiBuilderOllamaCtx < 4096) throw new Error('AI_BUILDER_OLLAMA_CTX 는 4096 이상이어야 합니다.');
  if (aiBuilderHistoryDays < 1) throw new Error('AI_BUILDER_HISTORY_DAYS 는 1 이상이어야 합니다.');
  if (env.LLM_PROVIDER === 'anthropic' && !env.ANTHROPIC_API_KEY) throw new Error('LLM_PROVIDER=anthropic 이면 ANTHROPIC_API_KEY 를 넣어 주세요.');
  if (env.EMBEDDING_PROVIDER === 'voyage' && !env.VOYAGE_API_KEY) throw new Error('EMBEDDING_PROVIDER=voyage 이면 VOYAGE_API_KEY 를 넣어 주세요.');
  const embeddingProvider = choice(env, 'EMBEDDING_PROVIDER', ['voyage', 'ollama', 'keyword'], env.VOYAGE_API_KEY ? 'voyage' : 'keyword');
  const llmProvider = choice(env, 'LLM_PROVIDER', ['anthropic', 'ollama', 'extractive'], env.ANTHROPIC_API_KEY ? 'anthropic' : 'extractive');
  return {
    host: env.HOST ?? '0.0.0.0',
    port: wholeNumber(env, 'PORT', 3000),
    internalSecret,
    store: env.STORE === 'memory' ? 'memory' : 'mysql',
    db: {
      host: env.RUNTIME_DB_HOST ?? '127.0.0.1',
      port: wholeNumber(env, 'RUNTIME_DB_PORT', 3306),
      user: env.RUNTIME_DB_USER ?? 'runtime',
      password: env.RUNTIME_DB_PASSWORD ?? '',
      database: env.RUNTIME_DB_NAME ?? 'botstudio_runtime',
    },
    rateLimitPerMinute: wholeNumber(env, 'RATE_LIMIT_PER_MINUTE', 120),
    trustProxyHops: wholeNumber(env, 'TRUST_PROXY_HOPS', 0),
    // 대화 기록이 아직 없으므로(R5) 세션을 지우면 그 대화는 다시 볼 수 없다 — 그래서 기본은 끔
    sessionIdleHours: wholeNumber(env, 'SESSION_IDLE_HOURS', 0),
    sessionSweepMinutes,
    aiBuilderHistoryDays,
    aiBuilderOllamaCtx,
    aiBuilderMockStepMs,
    releaseKeep: wholeNumber(env, 'RELEASE_KEEP', 5),
    llm: {
      provider: llmProvider,
      apiKey: env.ANTHROPIC_API_KEY ?? '',
      // 비우면 제공자의 기본 모델 — Claude 는 claude-opus-5-5, Ollama 는 qwen3:8b
      model: (env.LLM_MODEL ?? '').trim() || (llmProvider === 'ollama' ? 'qwen3:8b' : 'claude-opus-5-5'),
      effort: choice(env, 'LLM_EFFORT', EFFORTS, 'low'),
      // Ollama(qwen3:8b)는 이 맥에서 답 하나에 8~25초가 걸렸다 — 기본을 더 길게 둔다
      timeoutMs: wholeNumber(env, 'LLM_TIMEOUT_MS', llmProvider === 'ollama' ? 40_000 : 20_000),
      // 한 턴(입력 하나)에서 모델을 기다리는 시간의 합 — 화면 · 중계의 시간 제한(30초)보다 짧아야 한다(README 「시간 제한의 순서」)
      turnBudgetMs: wholeNumber(env, 'LLM_TURN_BUDGET_MS', 25_000),
      // Ollama 가 모델을 메모리에 붙들어 둘 시간(예: 5m · 30m · -1). 비우면 Ollama 기본값
      keepAlive: (env.OLLAMA_KEEP_ALIVE ?? '').trim(),
      // 모델 답의 근거 뒤 검사 — 작은 로컬 모델은 질문의 값을 근거 없이 되풀이하기도 해서 Ollama 는 기본으로 켠다. Claude 는 자체 인용이 있어 기본으로 끈다
      groundCheck: choice(env, 'LLM_GROUND_CHECK', ['on', 'off'], llmProvider === 'ollama' ? 'on' : 'off') === 'on',
      // 못 알아들은 말의 인텐트 보조 — 진짜 모델이 있을 때만, 끄려면 off
      intentAssist: choice(env, 'LLM_INTENT_ASSIST', ['on', 'off'], 'on') === 'on',
      // 이어지는 질문(「그럼 판교점은요?」)의 검색어 다시 쓰기 — 모델을 한 번 더 부르므로 끌 수 있다
      followUp: choice(env, 'LLM_FOLLOWUP', ['on', 'off'], 'on') === 'on',
    },
    embedding: {
      provider: embeddingProvider,
      apiKey: env.VOYAGE_API_KEY ?? '',
      model: (env.EMBEDDING_MODEL ?? '').trim() || (embeddingProvider === 'ollama' ? 'bge-m3' : 'voyage-4'),
      dim: wholeNumber(env, 'EMBEDDING_DIM', 1024),
      ollamaUrl: (env.OLLAMA_URL ?? '').trim() || 'http://127.0.0.1:11434',
    },
    knowledgeMinScore: minScore(env),
    intentEmbedMin: unitScore(env, 'INTENT_EMBED_MIN', 0.8),
    choiceEmbed: { ok: unitScore(env, 'CHOICE_EMBED_OK', CHOICE_EMBED.ok), ask: unitScore(env, 'CHOICE_EMBED_ASK', CHOICE_EMBED.ask), gap: unitScore(env, 'CHOICE_EMBED_GAP', CHOICE_EMBED.gap) },
    typo: {
      on: choice(env, 'TYPO_FIX', ['on', 'off'], 'on') === 'on',
      minLen: wholeNumber(env, 'TYPO_MIN_LEN', DEFAULT_TYPO.minLen),
      maxShort: wholeNumber(env, 'TYPO_MAX_SHORT', DEFAULT_TYPO.maxShort),
      maxLong: wholeNumber(env, 'TYPO_MAX_LONG', DEFAULT_TYPO.maxLong),
      longFrom: wholeNumber(env, 'TYPO_LONG_FROM', DEFAULT_TYPO.longFrom),
    },
    usage: {
      // 공개 데모를 생각한 기본값 — 언어 모델은 하루 300번 · 대화당 20번, 고객 말 임베딩은 하루 3000번
      llmDaily: wholeNumber(env, 'LLM_DAILY_LIMIT', 300),
      llmPerSession: wholeNumber(env, 'LLM_SESSION_LIMIT', 20),
      embeddingDaily: wholeNumber(env, 'EMBEDDING_DAILY_LIMIT', 3000),
      timeZone: timeZone(env),
    },
    demoNotice: demoNotice(env),
    customerTokenSecret: customerTokenSecret(env),
    idvProvider: (env.IDV_PROVIDER ?? '').trim() || 'mock',
    handoffProvider: (env.HANDOFF_PROVIDER ?? '').trim() || 'mock',
    toolAllowedHosts: hostList(env.TOOL_ALLOWED_HOSTS),
    fetchPrivateHosts: hostList(env.FETCH_PRIVATE_HOSTS),
    mediaRateLimitPerMinute: wholeNumber(env, 'MEDIA_RATE_LIMIT_PER_MINUTE', 600),
    webAllowedHosts: hostList(env.WEB_ALLOWED_HOSTS),
    notify: {
      url: notifyUrl(env),
      bots: hostList(env.NOTIFY_BOTS),
      events: notifyEvents(env),
      quietMinutes: wholeNumber(env, 'NOTIFY_QUIET_MINUTES', 30),
      perHour: wholeNumber(env, 'NOTIFY_PER_HOUR', 30),
    },
  };
}
