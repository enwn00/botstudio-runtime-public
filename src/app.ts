// HTTP 경로. 바깥(챗봇 페이지)에 여는 대화 API 와, 설계 서비스만 부르는 내부 API 를 한 앱에 둔다.
// 계약은 botstudio-docker/docs/설계_MSA_전환.md 의 계약 1(공개 스냅샷) · 계약 2(대화 API)다.
import { randomUUID, timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { verifyCustomerToken } from './customer-token.ts';
import { setToolSecretKey } from './engine/tool-secret.ts';
import { apply, classifyTexts, handedOff, idvTxOf, NotApplicable, previewNode, start, startPreview, statsOf, summarize, view, type Input } from './conversation.ts';
import { maskForModel } from './knowledge/text.ts';
import { sampleHttp, withBot, toolHttp } from './engine/context.ts';
import { apiToolOf, mapOutputs, partById, requestTool } from './engine/catalog.ts';
import { FORM_LIMITS, formSpec } from './engine/form.ts';
import type { GNode } from './engine/types.ts';
import { browserKey, newResumeToken, resumeKey } from './engine/context.ts';
import { idvUrl } from './engine/engine.ts';
import { REAUTH, addTabToken, browserOpen, browserUntil, dropBrowser, finished, reauthCheck, reauthIdvStart, reauthIdvStatus, reauthSend, resumeSettingOf, tabMatches, type ResumeSetting } from './resume-browser.ts';
import { CODE_DELIVERY, CODE_TTL_MS, IDV_TTL_MS, idvMock, setHashKey, setIdvProvider, setToolHosts } from './engine/context.ts';
import { IDV_PAGE_TEXT, IdvTxTable, idvPage, idvPageHeaders, newNonce } from './idv-mock.ts';
import type { Bot } from './engine/types.ts';
import { EmbeddingError } from './knowledge/embedder.ts';
import type { KnowledgeService } from './knowledge/service.ts';
import { bodyShown, idvCheck, idvFinish, type IdvAnswer, probeAddress, probeOptions, takeRanNodes, takeWalked, type Session } from './engine/engine.ts';
import { START_CODE_RE } from './engine/graph.ts';
import { mediaTarget, openMedia, setMediaKey } from './fetch/media.ts';
import { FetchError, setPrivateHosts } from './fetch/safe-fetch.ts';
import { setWebHosts } from './fetch/page.ts';
import { noNotifier, type Notifier } from './notify.ts';
import { openapi } from './openapi.ts';
import { PreviewSessions, type PreviewOptions } from './preview.ts';
import { buildStats, parseRange, STATS_IDLE_MIN } from './stats.ts';
import { botTestSeed, contextOf, turnOf } from './bot-test.ts';
import { RateLimiter, type RateLimitOptions } from './rate-limit.ts';
import { knowledgeOf as snapshotKnowledge, snapshotErrors, toBot, type Snapshot } from './snapshot.ts';
import { Conflict, type SessionRecord, type Store } from './store/store.ts';
import { readTurn, statusOf, turnRoute, TurnMetrics, type TurnLog } from './turn-log.ts';
import { StageTimer, withTimer } from './timing.ts';
import { IMPORT_LIMITS, ImportError, importPdf, importUrl } from './knowledge/import.ts';
import { logoInfo, logoOf, publicSkin } from './logo.ts';
import { AI_KEY_REDACT, aiKeyOf, last4, ollamaProbe, type AiBuilderOptions } from './ai-builder/keys.ts';
import { AGENT_TOKEN_PATTERN, type AgentLink } from './ai-builder/agent-api.ts';
import { AI_MATERIALS_MAX, AI_PROMPT_MAX, AI_RUN_MODES, AiRunBusy, AiRunNotWaiting, AiRuns, settledRun, type AiMaterial, type AiRunMode } from './ai-builder/runs.ts';
import type { AiRunRecord } from './store/store.ts';

/** 고객에게 내놓는 채널 — 이 채널이 있는 봇만 고객 목록에 보인다 */
const WEB_CHANNEL = '웹 채팅';
const OLLAMA_OFF = '이 서비스가 닿는 Ollama 가 꺼져 있습니다. Ollama 를 켜거나 모드를 바꿔 주세요.';

export interface AppOptions {
  store: Store;
  /** 설계 서비스와 나눠 가진 비밀. 내부 API 는 이 값이 X-Internal-Secret 헤더에 있어야 받는다 */
  internalSecret: string;
  /** true 면 pino 로 JSON 로그(서버). 시험은 { stream } 을 넘겨 줄을 받아 본다 */
  logger?: boolean | { level?: string; stream: { write(line: string): void } };
  /** AI 봇 만들기 — Ollama 모드를 쓸 수 있는지 볼 곳. 없으면 Ollama 는 꺼진 것으로 본다 */
  aiBuilder?: AiBuilderOptions;
  /** AI 봇 만들기 실행(반복 · 기록). 없으면 이 저장소로 새로 만든다 */
  aiRuns?: AiRuns;
  /** 대화 턴 지표(GET /internal/metrics). 없으면 새로 만든다 */
  metrics?: TurnMetrics;
  /** 대화 API(/v1/*) 호출 제한. 없으면 제한하지 않는다 */
  rateLimit?: RateLimitOptions;
  /** 앞에 둔 프록시의 수. 1 이상이면 X-Forwarded-For 에서 고객 주소를 읽는다 */
  trustProxyHops?: number;
  /** 미리보기 대화(관리자 테스트 탭)를 얼마나 · 몇 개까지 들고 있을지 */
  preview?: PreviewOptions;
  /** 지식 검색과 답 생성 — 릴리스에 실린 문서 조각에서 찾고 언어 모델이 답한다(knowledge/service.ts) */
  knowledge: KnowledgeService;
  /** 챗봇 화면 위에 띄울 안내(공개 데모용). 비어 있으면 내보내지 않는다 */
  demoNotice?: string;
  /**
   * 봇마다 남길 릴리스 수. 새 릴리스를 받을 때 그보다 오래된 것을 지운다(하던 대화가 묶인 릴리스는 남긴다).
   * 0 이면 지우지 않는다
   */
  keepReleases?: number;
  /** 등록 API 도구가 부를 수 있는 호스트(TOOL_ALLOWED_HOSTS). 비어 있으면 아무 데도 부르지 않는다 */
  toolAllowedHosts?: string[];
  /** 사설 주소로 가도 되는 호스트(FETCH_PRIVATE_HOSTS) — 도구 호출 · 이미지 대신 받기 · 웹 콘텐츠 공통. 비어 있으면 사설 주소로는 아무 데도 가지 않는다 */
  fetchPrivateHosts?: string[];
  /** 이미지 대신 받기(/v1/media) 호출 제한 — 대화 API 와 따로 센다. 없으면 제한하지 않는다 */
  mediaRateLimit?: RateLimitOptions;
  /** 웹 콘텐츠가 가져올 수 있는 호스트(WEB_ALLOWED_HOSTS). 비어 있으면 공인 주소 어디든 */
  webAllowedHosts?: string[];
  /** 새 대화 · 상담사 연결을 운영자에게 알리는 곳(NOTIFY_WEBHOOK_URL, notify.ts). 없으면 알리지 않는다 */
  notifier?: Notifier;
  /** 휴대폰 본인인증 제공자(IDV_PROVIDER). 기본 mock(시험용 흉내 창) — 다른 값이면 본인인증 항목 · 흉내 창 경로를 쓰지 않는다 */
  idvProvider?: string;
  /** 상담사 연결 제공자(HANDOFF_PROVIDER). 기본 mock — 봇 정보에 handoffMock 으로 알려 챗봇 화면이 시연 안내를 띄운다 */
  handoffProvider?: string;
  /** 새로 고쳐도 대화 이어짐 — 마지막 입력 뒤 몇 시간까지 지난 말을 돌려줄지(세션 정리 SESSION_IDLE_HOURS 와 같게, 꺼져 있으면 24) */
  resumeHours?: number;
  /** 공개 채널의 고객 식별 토큰 키 — 비우면 토큰을 읽지 않는다(customer-token.ts) */
  customerTokenSecret?: string;
}

/** 안 쓰는 벡터는 만든 지 이만큼 지난 것만 지운다 — 막 임베딩했지만 릴리스가 아직 저장되지 않은 조각을 지우지 않게 */
const UNUSED_VECTOR_MIN_AGE_MS = 3_600_000;

const MAX_TEXT_LENGTH = 500;
const MAX_CLASSIFY_TEXTS = 100;
/** 대화 기록 목록을 한 번에 몇 개까지 주는지 */
const MAX_SESSION_LIST = 100;
/** 통계를 낼 때 보는 대화 수와 기간의 상한 */
const STATS_SESSIONS = 1000;
const MAX_STATS_DAYS = 90;
/** 릴리스 · 미리보기 스냅샷의 최대 크기 — 지식 문서 조각이 실린다 */
const RELEASE_BODY_LIMIT = 20 * 1024 * 1024;
const INPUT_TYPES = 'text · choice · form · form_step · form_exit · form_options · form_address · send_code · check_code · pick · form_pick · idv_start · idv_status';

/** 브라우저 이어 보기 토큰을 새로 만든다(CH-1) — 원문은 응답에만, 상태에는 HMAC 과 지금을 마지막 입력 시각으로 */
function newBrowserToken(state: Session): string {
  const token = newResumeToken();
  state.resumeB = browserKey(token);
  state.inputAt = Date.now();
  return token;
}

const fail = (reply: FastifyReply, status: number, message: string, errors?: string[]) => reply.code(status).send({ message, ...(errors ? { errors } : {}) });

function sameSecret(given: unknown, expected: string): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 요청 본문을 입력으로 읽는다. 모양이 틀리면 사람이 읽을 문장(들)을 돌려준다. */
/** 길이 상한에 걸린 입력 — 응답 문장을 「입력한 내용이 너무 깁니다」로 해서 화면이 고객에게 그대로 보여 줄 수 있게 한다 */
const tooLong = (why: string): string[] => Object.assign([why], { tooLong: true });
const inputFailure = (errors: string[]) => ((errors as { tooLong?: boolean }).tooLong ? '입력한 내용이 너무 깁니다. 줄여서 다시 보내 주세요.' : '입력의 모양이 맞지 않습니다.');

/** 폼 값 — 항목 이름과 글자 값의 묶음. 상한은 폼 노드의 상한(form.ts FORM_LIMITS)과 같다. 대화 상태(DB) · 변수에 들어가는 값이라 요청 본문 상한보다 좁게 본다 */
function formValuesOf(values: unknown): Record<string, string> | string[] {
  const isTextMap = typeof values === 'object' && values !== null && !Array.isArray(values) && Object.values(values).every((value) => typeof value === 'string');
  if (!isTextMap) return ['values 는 항목 이름과 글자 값의 묶음이어야 합니다.'];
  const entries = Object.entries(values as Record<string, string>);
  if (entries.length > FORM_LIMITS.values) return tooLong(`한 번에 ${FORM_LIMITS.values}개 항목까지 낼 수 있습니다.`);
  const long = entries.find(([, v]) => [...v].length > FORM_LIMITS.value);
  if (long) return tooLong(`「${long[0].slice(0, 40)}」 값은 ${FORM_LIMITS.value}자까지입니다.`);
  if (Buffer.byteLength(JSON.stringify(values)) > FORM_LIMITS.valueBytes) return tooLong(`낸 값이 모두 합쳐 ${FORM_LIMITS.valueBytes / 1024}KB 를 넘습니다.`);
  return values as Record<string, string>;
}

export function parseInput(body: unknown): Input | string[] {
  const fields = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const textOf = (key: string): string | null => (typeof fields[key] === 'string' ? (fields[key] as string) : null);

  switch (fields.type) {
    case 'text': {
      const text = textOf('text');
      if (text === null) return ['text 에 보낼 말을 넣어 주세요.'];
      if (text.length > MAX_TEXT_LENGTH) return tooLong(`한 번에 ${MAX_TEXT_LENGTH}자까지 보낼 수 있습니다.`);
      if (fields.values === undefined) return { type: 'text', text };
      const values = formValuesOf(fields.values);
      return Array.isArray(values) ? values : { type: 'text', text, values };
    }
    case 'choice': {
      const label = textOf('label');
      if (label === null) return ['label 에 고른 보기를 넣어 주세요.'];
      return { type: 'choice', label };
    }
    case 'form': {
      const values = formValuesOf(fields.values);
      return Array.isArray(values) ? values : { type: 'form', values };
    }
    case 'form_step': {
      // 단계형 시트의 [다음] — 누른 단계(0부터)와 폼 전체 값
      const step = fields.step;
      if (typeof step !== 'number' || !Number.isInteger(step) || step < 0 || step >= FORM_LIMITS.steps) return [`step 에 단계 번호(0~${FORM_LIMITS.steps - 1})를 넣어 주세요.`];
      const values = formValuesOf(fields.values);
      return Array.isArray(values) ? values : { type: 'form_step', step, values };
    }
    case 'form_options': {
      // API 선택지 조회 — 항목 저장 이름과 지금 폼 값(조회에 쓰는 항목만 읽는다)
      const field = textOf('field');
      if (field === null || !/^[a-z][a-z0-9_]{0,40}$/.test(field)) return ['field 에 항목의 저장 이름(영문 소문자 · 숫자 · 밑줄 41자까지)을 넣어 주세요.'];
      const values = formValuesOf(fields.values ?? {});
      return Array.isArray(values) ? values : { type: 'form_options', field, values };
    }
    case 'form_address': {
      // 주소 찾기 — 주소 항목 저장 이름과 검색어(검색어는 어디에도 남기지 않는다)
      const field = textOf('field');
      const query = textOf('query');
      if (field === null || !/^[a-z][a-z0-9_]{0,40}$/.test(field)) return ['field 에 항목의 저장 이름(영문 소문자 · 숫자 · 밑줄 41자까지)을 넣어 주세요.'];
      if (query === null) return ['query 에 찾을 주소(도로명 · 건물 이름)를 넣어 주세요.'];
      if ([...query].length > FORM_LIMITS.addressQuery) return tooLong(`검색어는 ${FORM_LIMITS.addressQuery}자까지 보낼 수 있습니다.`);
      return { type: 'form_address', field, query };
    }
    case 'form_exit':
      return { type: 'form_exit' };
    case 'send_code': {
      const field = textOf('field');
      const phone = textOf('phone');
      if (field === null || phone === null) return ['field 와 phone 을 넣어 주세요.'];
      if (field.length > 64 || phone.length > 30) return tooLong('field · phone 이 너무 깁니다.');
      return { type: 'send_code', field, phone };
    }
    case 'check_code': {
      const field = textOf('field');
      const code = textOf('code');
      if (field === null || code === null) return ['field 와 code 를 넣어 주세요.'];
      if (field.length > 64 || code.length > 12) return tooLong('field · code 가 너무 깁니다.');
      return { type: 'check_code', field, code };
    }
    case 'pick': {
      if (!Number.isInteger(fields.index)) return ['index 에 고른 항목의 순번을 넣어 주세요.'];
      return { type: 'pick', index: fields.index as number };
    }
    case 'form_pick': {
      // 폼 안 목록의 줄 고르기 — 항목 저장 이름 · 그린 줄의 순번(0부터) · 지금 폼 값
      const field = textOf('field');
      if (field === null || !/^[a-z][a-z0-9_]{0,40}$/.test(field)) return ['field 에 항목의 저장 이름(영문 소문자 · 숫자 · 밑줄 41자까지)을 넣어 주세요.'];
      if (!Number.isInteger(fields.index) || (fields.index as number) < 0) return ['index 에 고른 줄의 순번(0부터)을 넣어 주세요.'];
      const values = formValuesOf(fields.values ?? {});
      return Array.isArray(values) ? values : { type: 'form_pick', field, index: fields.index as number, values };
    }
    case 'idv_start':
    case 'idv_status': {
      const field = textOf('field');
      if (field === null || !/^[a-z][a-z0-9_]{0,40}$/.test(field)) return ['field 에 본인인증 항목의 저장 이름을 넣어 주세요.'];
      if (fields.type === 'idv_start') {
        if (fields.values === undefined) return { type: 'idv_start', field };
        const values = formValuesOf(fields.values);
        return Array.isArray(values) ? values : { type: 'idv_start', field, values };
      }
      if (fields.closed !== undefined && typeof fields.closed !== 'boolean') return ['closed 는 참 · 거짓이어야 합니다.'];
      return { type: 'idv_status', field, ...(fields.closed === true ? { closed: true } : {}) };
    }
    default:
      return [`type 은 ${INPUT_TYPES} 중 하나여야 합니다.`];
  }
}

/** 시험 상황 — 도구 id(와 'handoff')마다 돌려줄 결과 이름. 모양이 틀리면 null */
function toolResultsOf(value: unknown): Record<string, string> | null {
  if (value === undefined) return {};
  const isTextMap = typeof value === 'object' && value !== null && !Array.isArray(value) && Object.values(value).every((v) => typeof v === 'string');
  return isTextMap ? { ...(value as Record<string, string>) } : null;
}

export function buildApp({ store, internalSecret, logger = false, rateLimit, trustProxyHops = 0, preview, knowledge, demoNotice = '', keepReleases = 0, toolAllowedHosts = [], fetchPrivateHosts = [], mediaRateLimit, webAllowedHosts = [], notifier = noNotifier, metrics = new TurnMetrics(), idvProvider = 'mock', handoffProvider = 'mock', resumeHours = 24, customerTokenSecret = '', aiBuilder, aiRuns = new AiRuns(store) }: AppOptions): FastifyInstance {
  /**
   * 입력 하나를 처리하는 동안 쓸 지식(같은 질문은 한 번만 찾고 답한다).
   * 대화 상태를 주면 그 대화에서 언어 모델을 부른 횟수를 거기에 센다(대화당 비용 상한 — 상태와 함께 저장된다).
   */
  const knowledgeOf = (snapshot: Snapshot, state?: Session) => knowledge.knowledgeFor(snapshot, state ? { session: (state.usage ??= { llm: 0 }) } : {});
  // 프록시를 몇 단계 믿을지: 가까운 쪽부터 trustProxyHops 개의 주소는 프록시로 보고, 그 바로 앞 주소를 고객 주소로 쓴다
  const trustProxy = (_address: string, hop: number) => hop < trustProxyHops;
  // AI 봇 만들기의 키 머리(X-AI-Key)는 어떤 로그에도 남기지 않는다
  const app = Fastify({ logger: logger === false ? false : { ...(logger === true ? {} : logger), redact: { paths: AI_KEY_REDACT, censor: '[가림]' } }, bodyLimit: 2 * 1024 * 1024, trustProxy });
  const probeOllama = aiBuilder ? ollamaProbe(aiBuilder) : async () => ({ on: false, model: '' });
  // 휴대폰 번호의 대조 값을 만드는 열쇠 — 내부 비밀에서 갈라 쓴다(같은 값을 다른 용도로 그대로 쓰지 않는다)
  setHashKey('phone-key:' + internalSecret);
  setToolHosts(toolAllowedHosts);
  setPrivateHosts(fetchPrivateHosts);
  setWebHosts(webAllowedHosts);
  // 이미지 대신 받기 주소의 서명 열쇠 — 이것도 내부 비밀에서 갈라 쓴다(내부 비밀을 바꾸면 이미 열려 있던 화면의 이미지만 깨진다)
  setMediaKey('media-key:' + internalSecret);
  setToolSecretKey(internalSecret);
  setIdvProvider(idvProvider);
  // 흉내 본인인증 거래 → 대화(실시간 · 미리보기). 창 요청이 어느 대화의 것인지 찾는 데만 쓴다
  const idvTxs = new IdvTxTable(IDV_TTL_MS);
  // 미리보기 대화 — 내부 API 와 흉내 본인인증 창이 함께 본다
  const previews = new PreviewSessions(preview);
  const noteIdv = (input: Input, state: Session, kind: 'live' | 'preview', id: string) => {
    if (input.type !== 'idv_start') return;
    const tx = idvTxOf(state, input.field);
    if (tx) idvTxs.put(tx, kind, id);
  };

  // 스냅샷을 엔진용 봇으로 바꾼 것을 잠깐 들고 있는다(봇 · 릴리스가 같으면 내용이 같다)
  const bots = new Map<string, Bot>();
  const botOf = (snapshot: Snapshot): Bot => {
    const key = `${snapshot.botId}:${snapshot.release}`;
    let bot = bots.get(key);
    if (!bot) {
      bot = toBot(snapshot);
      if (bots.size >= 50) bots.delete(bots.keys().next().value!);
      bots.set(key, bot);
    }
    return bot;
  };

  // 응답은 모두 JSON 이고 대화 내용이 들어 있다 — 브라우저가 내용 종류를 짐작해 바꿔 읽지 않게 하고, 중간 저장소(프록시 · 브라우저)에 남기지 않는다.
  // 챗봇 페이지(Next)가 넘겨주는 응답에는 그 앱의 보안 헤더가 붙지 않으므로 여기서 직접 붙인다
  app.addHook('onSend', async (_request, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
  });

  // 프레임워크가 내는 오류(깨진 JSON · 빈 본문 · 없는 주소 …)도 사람이 읽을 문장으로 돌려준다 — 챗봇 화면은 message 를 그대로 보여 준다
  const REQUEST_ERRORS: Record<string, string> = {
    FST_ERR_CTP_INVALID_JSON_BODY: '요청 본문이 올바른 JSON 이 아닙니다.',
    FST_ERR_CTP_EMPTY_JSON_BODY: '요청 본문이 비어 있습니다.',
    FST_ERR_CTP_INVALID_MEDIA_TYPE: 'Content-Type 은 application/json 이어야 합니다.',
    FST_ERR_CTP_BODY_TOO_LARGE: '요청이 너무 큽니다.',
  };
  app.setErrorHandler((error: { code?: string; statusCode?: number }, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) {
      request.log.error(error);
      return fail(reply, 500, '잠시 문제가 생겼어요. 다시 시도해 주세요.');
    }
    return fail(reply, status, REQUEST_ERRORS[error.code ?? ''] ?? '요청을 처리할 수 없습니다.');
  });
  app.setNotFoundHandler((_request, reply) => fail(reply, 404, '없는 주소입니다.'));

  // 지식 검색이 진짜 모델을 쓰는지(키는 보여 주지 않는다)와 오늘의 언어 모델 · 임베딩 사용량 · 상한
  app.get('/health', async () => ({ ok: true, service: 'botstudio-runtime', node: process.version, verification: { delivery: CODE_DELIVERY, ttlSeconds: CODE_TTL_MS / 1000 }, knowledge: { ...knowledge.describe(), usage: await knowledge.usage() } }));

  /* ── 내부 API: 설계 서비스가 공개 스냅샷을 넘긴다 ── */
  app.register(async (internal) => {
    internal.addHook('onRequest', async (request, reply) => {
      if (!sameSecret(request.headers['x-internal-secret'], internalSecret)) return fail(reply, 401, '내부 호출에는 올바른 X-Internal-Secret 이 필요합니다.');
    });

    // AI 봇 만들기 — 지금 쓸 수 있는 모드의 재료(Ollama 켜짐)와, 키가 실려 왔는지(끝 4자리만). 키는 담아 두지 않는다
    internal.get('/ai-builder/status', async (request) => {
      const key = aiKeyOf(request);
      return { ollama: await probeOllama(), key: { received: key !== '', last4: last4(key) }, limits: aiRuns.limits() };
    });

    // AI 봇 만들기 실행 — 시작하면 id 를 바로 돌려주고 뒤에서 돈다. 진행 · 결과는 실행 기록의 진행 줄로 읽는다(30일 뒤 지움)
    // 계획을 보이면 멈추고 관리자 확인을 기다린다(waiting). 이어 가기(continue)마다 api 가 키 · 새 실행 토큰을 다시 넘긴다
    internal.post('/ai-builder/runs', async (request, reply) => {
      const body = (request.body ?? {}) as { botId?: unknown; prompt?: unknown; mode?: unknown; agent?: unknown; materials?: unknown };
      const errors: string[] = [];
      if (typeof body.botId !== 'string' || !/^[A-Za-z0-9_]{1,40}$/.test(body.botId)) errors.push('botId 는 영문 · 숫자 · 밑줄 1~40자여야 합니다.');
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt || prompt.length > AI_PROMPT_MAX) errors.push(`요청 문장은 ${AI_PROMPT_MAX}자 안으로 넣어 주세요.`);
      if (!AI_RUN_MODES.includes(body.mode as AiRunMode)) errors.push(`mode 는 ${AI_RUN_MODES.join(' · ')} 가운데 하나여야 합니다.`);
      const agent = agentLinkOf(body.agent, errors);
      const materials = materialsOf(body.materials, errors);
      if (errors.length) return fail(reply, 422, errors[0], errors);
      const mode = body.mode as AiRunMode;
      const key = aiKeyOf(request);
      if (mode === 'claude' && !key) return fail(reply, 422, 'Claude 모드에는 키(X-AI-Key)가 필요합니다.');
      if (mode === 'ollama' && !(await probeOllama()).on) return fail(reply, 422, OLLAMA_OFF);
      try {
        const { id } = await aiRuns.start({ botId: body.botId as string, prompt, mode, key: mode === 'claude' ? key : '', agent, materials });
        return reply.code(202).send({ id });
      } catch (e) {
        if (e instanceof AiRunBusy) return fail(reply, 409, e.message);
        throw e;
      }
    });
    // 이어 가기 — confirm: 계획 확인(쓰기 도구가 열림) · message: 고쳐 줘 · 이어 말하기
    internal.post<{ Params: { runId: string } }>('/ai-builder/runs/:runId/continue', async (request, reply) => {
      const body = (request.body ?? {}) as { kind?: unknown; text?: unknown; agent?: unknown; materials?: unknown };
      const errors: string[] = [];
      if (body.kind !== 'confirm' && body.kind !== 'message') errors.push('kind 는 confirm · message 가운데 하나여야 합니다.');
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (body.text !== undefined && typeof body.text !== 'string') errors.push('text 는 글이어야 합니다.');
      if (text.length > AI_PROMPT_MAX || (body.kind === 'message' && !text)) errors.push(`말은 1~${AI_PROMPT_MAX}자로 넣어 주세요.`);
      const agent = agentLinkOf(body.agent, errors);
      const materials = materialsOf(body.materials, errors);
      if (errors.length) return fail(reply, 422, errors[0], errors);
      const run = /^[a-f0-9]{32}$/.test(request.params.runId) ? await store.aiRun(request.params.runId) : null;
      if (!run) return fail(reply, 404, '없는 실행 기록입니다(30일이 지나 지워졌을 수 있습니다).');
      const key = aiKeyOf(request);
      if (run.state.mode === 'claude' && !key) return fail(reply, 422, 'Claude 모드에는 키(X-AI-Key)가 필요합니다.');
      if (run.state.mode === 'ollama' && !(await probeOllama()).on) return fail(reply, 422, OLLAMA_OFF);
      try {
        await aiRuns.continue(run.id, { kind: body.kind as 'confirm' | 'message', text, materials, key: run.state.mode === 'claude' ? key : '', agent });
      } catch (e) {
        if (e instanceof AiRunBusy || e instanceof AiRunNotWaiting) return fail(reply, 409, e.message);
        throw e;
      }
      return reply.code(202).send(runView(settledRun((await store.aiRun(run.id))!), 0));
    });
    internal.get<{ Params: { runId: string }; Querystring: { after?: string } }>('/ai-builder/runs/:runId', async (request, reply) => {
      const run = /^[a-f0-9]{32}$/.test(request.params.runId) ? await store.aiRun(request.params.runId) : null;
      if (!run) return fail(reply, 404, '없는 실행 기록입니다(30일이 지나 지워졌을 수 있습니다).');
      return runView(settledRun(run), Math.max(0, Math.floor(Number(request.query.after) || 0)));
    });
    internal.post<{ Params: { runId: string } }>('/ai-builder/runs/:runId/stop', async (request) => ({ stopping: await aiRuns.stop(request.params.runId) }));
    internal.get<{ Params: { botId: string }; Querystring: { limit?: string } }>('/ai-builder/bots/:botId/runs', async (request) => {
      const limit = Math.min(100, Math.max(1, Number(request.query.limit) || 20));
      const runs = (await store.recentAiRuns(request.params.botId, limit)).map((r) => settledRun(r));
      return { runs: runs.map((r) => ({ id: r.id, status: r.status, waitingFor: r.state.waitingFor ?? null, prompt: r.state.prompt ?? '', createdAt: r.createdAt, updatedAt: r.updatedAt })) };
    });

    // 릴리스에는 지식 문서의 조각까지 실리므로 대화 API 보다 크게 받는다
    internal.put<{ Params: { botId: string; release: string } }>('/bots/:botId/releases/:release', { bodyLimit: RELEASE_BODY_LIMIT }, async (request, reply) => {
      const errors = snapshotErrors(request.body);
      if (errors.length) return fail(reply, 422, '스냅샷의 모양이 맞지 않습니다.', errors);
      const snapshot = request.body as Snapshot;
      if (snapshot.botId !== request.params.botId || String(snapshot.release) !== request.params.release) {
        return fail(reply, 422, '주소의 봇 · 릴리스와 본문의 botId · release 가 다릅니다.');
      }
      // 처음 보는 지식 조각을 임베딩해 둔다. 못 하면 받지 않는다 — 설계 서비스가 이유를 보여 주고 다시 보낸다
      let prepared: { chunks: number; embedded: number };
      try {
        prepared = await knowledge.prepare(snapshot);
      } catch (error) {
        if (error instanceof EmbeddingError) return fail(reply, 503, `지식 문서를 임베딩하지 못해 릴리스를 받지 않았습니다. ${error.message}`);
        throw error;
      }
      bots.delete(`${snapshot.botId}:${snapshot.release}`);
      const current = await store.putRelease(snapshot);
      // 릴리스는 받을 때마다 한 벌씩 늘어난다. 오래된 것과, 그것에만 있던 조각의 벡터를 지운다.
      // 정리가 실패해도 받은 릴리스는 그대로다 — 다음에 받을 때 다시 정리한다
      let removed = { releases: 0, vectors: 0 };
      if (keepReleases > 0) {
        try {
          const releases = await store.removeOldReleases(snapshot.botId, keepReleases);
          removed = { releases, vectors: releases > 0 ? await store.removeUnusedVectors(UNUSED_VECTOR_MIN_AGE_MS) : 0 };
          if (releases > 0) request.log.info(`옛 릴리스 ${releases}개 · 안 쓰는 벡터 ${removed.vectors}개를 지웠습니다(봇 ${snapshot.botId}, 최신 ${keepReleases}개와 하던 대화의 릴리스는 남김).`);
        } catch (error) {
          request.log.error(`옛 릴리스를 정리하지 못했습니다: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      // 늦게 도착한 옛 릴리스도 받아 두지만(그 버전으로 하던 대화가 있을 수 있다), 「지금 것」은 번호가 가장 큰 것이다
      return { botId: snapshot.botId, release: snapshot.release, current, serving: current === snapshot.release, knowledge: prepared, removed };
    });

    // 실행 서비스가 가진 봇과 지금 릴리스 — 설계 서비스가 지운 봇이 남아 있는지 견줄 때 본다
    // 최근 대화 턴의 지표(턴 수 · 지연 p50/p95 · 오류율, 나누기 결과별) — 메모리에 든 최근 턴만(turn-log.ts)
    internal.get('/metrics', async () => metrics.snapshot());

    internal.get('/bots', async () => ({ bots: (await store.currentReleases()).map((s) => ({ id: s.botId, release: s.release })) }));

    internal.delete<{ Params: { botId: string } }>('/bots/:botId', async (request) => {
      await store.removeBot(request.params.botId);
      for (const key of [...bots.keys()]) {
        if (key.startsWith(request.params.botId + ':')) bots.delete(key);
      }
      return { botId: request.params.botId, removed: true };
    });

    /* ── 대화 기록: 관리자 화면이 설계 서비스를 거쳐 부른다. 지난 대화의 목록과, 대화 하나의 메시지 · 실행 기록 ── */
    internal.get<{ Params: { botId: string }; Querystring: { limit?: string } }>('/bots/:botId/sessions', async (request) => {
      const limit = Math.min(MAX_SESSION_LIST, Math.max(1, Number.parseInt(request.query.limit ?? '', 10) || 30));
      const records = await store.recentSessions(request.params.botId, limit);
      return { botId: request.params.botId, sessions: records.map(summarize) };
    });

    // 최근 며칠의 대화를 결과별로 세고, 못 알아들은 말을 모은다(대시보드 · 대화 기록 화면). 한 번에 최근 STATS_SESSIONS 개까지 본다
    internal.get<{ Params: { botId: string }; Querystring: { days?: string } }>('/bots/:botId/sessions/stats', async (request) => {
      const days = Math.min(MAX_STATS_DAYS, Math.max(1, Number.parseInt(request.query.days ?? '', 10) || 7));
      const records = await store.recentSessions(request.params.botId, STATS_SESSIONS, Date.now() - days * 86_400_000);
      return { botId: request.params.botId, ...statsOf(records, days, STATS_SESSIONS) };
    });

    // 봇 운영 통계(4-ST) — 기간(한국 시간 날짜, 1~90일) 안에 시작한 대화의 결과 · 날짜별 · 시나리오별 수. 고객 말 · 대화 id 는 싣지 않는다
    internal.get<{ Params: { botId: string }; Querystring: { from?: string; to?: string } }>('/bots/:botId/stats', async (request, reply) => {
      const now = Date.now();
      const range = parseRange(request.query.from, request.query.to, now);
      if (typeof range === 'string') return fail(reply, 422, range);
      const rows = await store.statsRows(request.params.botId, range.fromMs, range.toMs, now - STATS_IDLE_MIN * 60_000);
      return buildStats(request.params.botId, range, rows, await store.eventsSince(), now);
    });

    internal.get<{ Params: { sessionId: string } }>('/sessions/:sessionId', async (request, reply) => {
      const record = await store.session(request.params.sessionId);
      if (!record) return fail(reply, 404, '대화를 찾을 수 없어요. 오래된 대화는 정리되어 지워졌을 수 있습니다.');
      const snapshot = await store.release(record.botId, record.release);
      if (!snapshot) return fail(reply, 404, '이 대화가 쓰던 릴리스를 더 이상 찾을 수 없어요.');
      // 고객 화면과 같은 메시지에 「어디서 나온 답인지」(via)와 실행 기록을 더한다. 변수는 내보내지 않는다 — 대화에 드러난 것만 보여 준다
      const shown = view(botOf(snapshot), record.state, { debug: true });
      return { botId: record.botId, summary: summarize(record), messages: shown.messages, trace: shown.debug.trace };
    });

    internal.get<{ Params: { botId: string } }>('/bots/:botId/release', async (request) => {
      const snapshot = await store.currentRelease(request.params.botId);
      return { botId: request.params.botId, current: snapshot ? snapshot.release : null };
    });

    /* ── 미리보기: 관리자 테스트 탭이 설계 서비스를 거쳐 부른다. 공개 전 초안을 같은 엔진으로 돌리고 실행 기록을 함께 돌려준다 ── */
    const bodyOf = (body: unknown) => (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;

    internal.post('/preview/sessions', { bodyLimit: RELEASE_BODY_LIMIT }, async (request, reply) => {
      const body = bodyOf(request.body);
      const errors = snapshotErrors(body.snapshot, { preview: true });
      if (errors.length) return fail(reply, 422, '미리보기 스냅샷의 모양이 맞지 않습니다.', errors);
      const toolResults = toolResultsOf(body.toolResults);
      if (!toolResults) return fail(reply, 422, 'toolResults 는 도구 이름과 결과 이름의 묶음이어야 합니다.');
      const bot = toBot(body.snapshot as Snapshot);
      const from = typeof body.from === 'string' && body.from ? body.from : null;
      if (from && !bot.flows.some((f) => f.id === from)) return fail(reply, 422, `시작할 흐름 「${from}」이 스냅샷에 없습니다.`);
      // 봇 테스트의 시작 변수 · 테스트 입력값 — sys_ 이름은 시스템 값이라 받지 않는다
      const seeded = botTestSeed(body);
      if ('errors' in seeded) return fail(reply, 422, seeded.errors[0], seeded.errors);
      const snapshot = body.snapshot as Snapshot;
      knowledge.warm(snapshot); // 인텐트 예시 · 보기 글 벡터 만들기 시작(기다리지 않음)
      // fetch: false — 읽기 전용 데모(설계 서비스가 붙인다). 웹 콘텐츠를 가져오지 않고 이미지 주소도 서명하지 않는다
      const state = await startPreview(bot, from, toolResults, knowledgeOf(snapshot), body.fetch === false, seeded.seed);
      const record = previews.create(bot, state, snapshot);
      const turn = await turnOf(bot, state, null, knowledgeOf(snapshot), 0);
      return reply.code(201).send({ sessionId: record.id, ...view(bot, record.state, { debug: true }), turn, context: contextOf(state, bot) });
    });

    internal.post<{ Params: { sessionId: string } }>('/preview/sessions/:sessionId/input', async (request, reply) => {
      const body = bodyOf(request.body);
      const input = parseInput(body.input);
      if (Array.isArray(input)) return fail(reply, 422, inputFailure(input), input);
      const toolResults = toolResultsOf(body.toolResults);
      if (!toolResults) return fail(reply, 422, 'toolResults 는 도구 이름과 결과 이름의 묶음이어야 합니다.');
      const record = previews.get(request.params.sessionId);
      if (!record) return fail(reply, 404, '미리보기 대화가 끝났거나 오래되어 지워졌어요. 처음부터 다시 시작해 주세요.');
      if (record.busy) return fail(reply, 409, '앞의 입력을 아직 처리하고 있어요.');
      record.busy = true;
      const traceFrom = record.state.trace.length;
      let turn;
      try {
        // 시험 상황은 테스트 중에도 바꿀 수 있다 — 보낸 것이 있으면 이번 입력부터 쓴다
        if (body.toolResults !== undefined) record.state.toolResults = toolResults;
        takeWalked(record.state); // 앞 턴이 실패(409)로 끝나 남은 지나간 노드를 버린다
        await apply(record.bot, record.state, input, knowledgeOf(record.snapshot, record.state));
        noteIdv(input, record.state, 'preview', record.id);
        turn = await turnOf(record.bot, record.state, input, knowledgeOf(record.snapshot), traceFrom);
      } catch (error) {
        if (error instanceof NotApplicable) return fail(reply, 409, error.message);
        throw error;
      } finally {
        record.busy = false;
      }
      return { ...view(record.bot, record.state, { debug: true }), turn, context: contextOf(record.state, record.bot) };
    });

    // 봇 테스트 창을 닫았을 때 — 미리보기 대화를 바로 지운다(없으면 이미 지워진 것이라 그대로 204)
    internal.delete<{ Params: { sessionId: string } }>('/preview/sessions/:sessionId', async (request, reply) => {
      previews.delete(request.params.sessionId);
      return reply.code(204).send();
    });

    /* ── 지식 문서 넣기: 설계 서비스가 PDF · URL 을 문서 초안으로 바꿀 때 부른다(knowledge/import.ts). 실패는 422 와 사람이 읽을 문장 ── */
    internal.post('/knowledge/import-url', async (request, reply) => {
      const url = (request.body as { url?: unknown } | undefined)?.url;
      if (typeof url !== 'string' || !url.trim() || url.length > 2000) return fail(reply, 422, '가져올 주소를 2000자 안으로 넣어 주세요.');
      try { return await importUrl(url.trim()); } catch (e) {
        if (e instanceof ImportError) return fail(reply, 422, e.message);
        throw e;
      }
    });
    // PDF 는 base64 로 JSON 에 싣는다(10MB 파일이 base64 로 약 13.4MB)
    internal.post('/knowledge/import-pdf', { bodyLimit: Math.ceil(IMPORT_LIMITS.pdfBytes * 1.4) + 4096 }, async (request, reply) => {
      const body = (request.body ?? {}) as { data?: unknown; fileName?: unknown };
      if (typeof body.data !== 'string' || !body.data) return fail(reply, 422, 'PDF 내용(data)이 없습니다.');
      const fileName = typeof body.fileName === 'string' ? body.fileName.slice(0, 200) : '문서.pdf';
      try { return await importPdf(new Uint8Array(Buffer.from(body.data, 'base64')), fileName); } catch (e) {
        if (e instanceof ImportError) return fail(reply, 422, e.message);
        throw e;
      }
    });

    // 노드 하나의 미리보기 — 목록 · 웹 콘텐츠 설정 창. 저장하기 전의 설정과 시험 값으로 고객에게 보일 메시지를 돌려준다
    internal.post('/preview/node', { bodyLimit: RELEASE_BODY_LIMIT }, async (request, reply) => {
      const body = bodyOf(request.body);
      const errors = snapshotErrors(body.snapshot, { preview: true });
      if (errors.length) return fail(reply, 422, '미리보기 스냅샷의 모양이 맞지 않습니다.', errors);
      const node = body.node as GNode | undefined;
      if (!node || typeof node !== 'object' || !['list', 'web', 'form', 'chart'].includes(String(node.type)) || typeof node.cfg !== 'object' || node.cfg === null) return fail(reply, 422, 'node 는 목록 · 웹 콘텐츠 · 입력 폼 · 차트 노드여야 합니다({ type, cfg }).');
      const vars = typeof body.vars === 'object' && body.vars !== null && !Array.isArray(body.vars) ? body.vars as Record<string, unknown> : {};
      const snapshot = body.snapshot as Snapshot;
      const one: GNode = { id: String(node.id || 'preview'), type: node.type, title: String(node.title || '미리보기'), cfg: node.cfg, x: 0, y: 0 };
      const { view: shown, port } = await previewNode(toBot(snapshot), one, vars, knowledgeOf(snapshot), body.fetch === false);
      return { messages: shown.messages, port, trace: shown.debug.trace };
    });

    // 등록 도구 시험 호출 — 목록 설정 창이 도구가 실제로 돌려주는 항목으로 미리 볼 때. 도구 정의는 저장된 봇 설정(스냅샷)에서만 읽는다
    internal.post('/preview/tool', { bodyLimit: RELEASE_BODY_LIMIT }, async (request, reply) => {
      const body = bodyOf(request.body);
      const errors = snapshotErrors(body.snapshot, { preview: true });
      if (errors.length) return fail(reply, 422, '미리보기 스냅샷의 모양이 맞지 않습니다.', errors);
      const inputs = typeof body.inputs === 'object' && body.inputs !== null && !Array.isArray(body.inputs) ? body.inputs as Record<string, unknown> : {};
      return withBot(toBot(body.snapshot as Snapshot), async () => {
        const part = partById(String(body.tool ?? ''));
        if (!part || !part.call) return fail(reply, 422, `등록된 API 도구 「${String(body.tool ?? '')}」가 없습니다.`);
        const given = Object.fromEntries(part.inputs.map((i) => [i.label, maskForModel(String(inputs[i.label] ?? ''))]));
        const miss = part.inputs.find((i) => i.req && !given[i.label]);
        if (miss) return fail(reply, 422, `필수 입력 「${miss.label}」에 시험 값을 넣어 주세요.`);
        try {
          // 등록 도구 · 예시 API 도구는 받은 응답도 함께(가린 값, 8KB — 관리자가 경로를 눌러 넣는다)
          const api = apiToolOf(part.id);
          if (api) {
            const res = await requestTool(api.tool, given, api.sample ? sampleHttp : toolHttp);
            const out = mapOutputs(api.tool, res);
            return { result: out.result, vars: out.vars, ...bodyShown(res) };
          }
          const out = await part.call(given, part.sample ? sampleHttp : toolHttp);
          return { result: out.result, vars: out.vars };
        } catch (error) {
          return { result: '시스템 오류', vars: {}, why: error instanceof Error ? error.message : String(error) };
        }
      });
    });

    // API 선택지 시험 호출 — 입력 폼 설정 창의 [시험 호출]. 항목 설정(field — 저장하기 전의 것)과 도구 입력마다의 시험 값으로 보기를 꺼내 본다. 저장 · 횟수 셈 없음
    internal.post('/preview/options', { bodyLimit: RELEASE_BODY_LIMIT }, async (request, reply) => {
      const body = bodyOf(request.body);
      const errors = snapshotErrors(body.snapshot, { preview: true });
      if (errors.length) return fail(reply, 422, '미리보기 스냅샷의 모양이 맞지 않습니다.', errors);
      const field = typeof body.field === 'object' && body.field !== null && !Array.isArray(body.field) ? body.field as Record<string, unknown> : null;
      const spec = field ? formSpec({ fields: [field] }).fields[0] : null, src = spec?.source;
      if (!src || !src.tool) return fail(reply, 422, 'field 는 보기를 API 로 불러오는 항목 설정이어야 합니다({ source: { tool, list, value, label } }).');
      if (!src.value) return fail(reply, 422, '저장값 경로(source.value)를 적어 주세요.');
      const given = typeof body.inputs === 'object' && body.inputs !== null && !Array.isArray(body.inputs) ? body.inputs as Record<string, unknown> : {};
      const inputs = Object.fromEntries(Object.entries(given).filter(([, v]) => typeof v === 'string' || typeof v === 'number').map(([k, v]) => [k, String(v).slice(0, FORM_LIMITS.value)]));
      return withBot(toBot(body.snapshot as Snapshot), () => probeOptions(src, inputs, body.fetch === false, spec?.type === 'date'));
    });

    // 주소 찾기 시험 호출 — 입력 폼 설정 창의 주소 찾기 [시험 호출]. 항목 설정(field — 저장하기 전의 것)과 검색어로 찾아 본다. 저장 · 횟수 셈 없음
    internal.post('/preview/address', { bodyLimit: RELEASE_BODY_LIMIT }, async (request, reply) => {
      const body = bodyOf(request.body);
      const errors = snapshotErrors(body.snapshot, { preview: true });
      if (errors.length) return fail(reply, 422, '미리보기 스냅샷의 모양이 맞지 않습니다.', errors);
      const field = typeof body.field === 'object' && body.field !== null && !Array.isArray(body.field) ? body.field as Record<string, unknown> : null;
      const search = field ? formSpec({ fields: [field] }).fields[0]?.search : null;
      if (!search || !search.tool || !search.input) return fail(reply, 422, 'field 는 주소 찾기 도구가 있는 주소 항목 설정이어야 합니다({ search: { tool, input, list, road } }).');
      if (!search.road) return fail(reply, 422, '기본주소 경로(search.road)를 적어 주세요.');
      const query = typeof body.query === 'string' ? body.query.trim() : '';
      if ([...query].length < 2 || [...query].length > FORM_LIMITS.addressQuery) return fail(reply, 422, `query 에 2~${FORM_LIMITS.addressQuery}자의 검색어를 넣어 주세요.`);
      return withBot(toBot(body.snapshot as Snapshot), () => probeAddress(search, query, body.fetch === false));
    });

    // 검색 시험 — 관리자 지식 화면. 찾은 조각(뜻 · 낱말 · 섞은 점수)과 만든 답을 함께 돌려준다
    internal.post('/preview/knowledge', { bodyLimit: RELEASE_BODY_LIMIT }, async (request, reply) => {
      const body = bodyOf(request.body);
      const errors = snapshotErrors(body.snapshot, { preview: true });
      if (errors.length) return fail(reply, 422, '미리보기 스냅샷의 모양이 맞지 않습니다.', errors);
      const query = typeof body.query === 'string' ? body.query.trim() : '';
      if (!query || query.length > MAX_TEXT_LENGTH) return fail(reply, 422, `query 에 1~${MAX_TEXT_LENGTH}자의 질문을 넣어 주세요.`);
      const minScore = typeof body.minScore === 'number' && body.minScore > 0 && body.minScore < 1 ? body.minScore : undefined;
      return { ...await knowledge.probe(body.snapshot as Snapshot, query, { minScore }), service: knowledge.describe() };
    });

    internal.post('/preview/classify', { bodyLimit: RELEASE_BODY_LIMIT }, async (request, reply) => {
      const body = bodyOf(request.body);
      const errors = snapshotErrors(body.snapshot, { preview: true });
      if (errors.length) return fail(reply, 422, '미리보기 스냅샷의 모양이 맞지 않습니다.', errors);
      const texts = body.texts;
      if (!Array.isArray(texts) || !texts.every((t) => typeof t === 'string')) return fail(reply, 422, 'texts 는 문장 배열이어야 합니다.');
      if (texts.length > MAX_CLASSIFY_TEXTS) return fail(reply, 422, `한 번에 ${MAX_CLASSIFY_TEXTS}문장까지 볼 수 있습니다.`);
      if (texts.some((t) => t.length > MAX_TEXT_LENGTH)) return fail(reply, 422, `문장은 ${MAX_TEXT_LENGTH}자까지 볼 수 있습니다.`);
      const snapshot = body.snapshot as Snapshot;
      // 나누기 확인은 문장이 많을 수 있어 모델을 부르지 않는다 — 문서로 가는지만 보고, 답 대신 가장 가까운 조각을 돌려준다
      return { results: await classifyTexts(toBot(snapshot), texts, knowledge.knowledgeFor(snapshot, { generate: false })) };
    });
  }, { prefix: '/internal' });

  /* ── 이미지 대신 받기: 목록 · 웹 콘텐츠의 바깥 이미지. 실행 서비스가 서명한 주소만 받는다. 호출 제한은 대화 API 와 따로 센다(목록 하나에 이미지가 20장일 수 있다) ── */
  app.register(async (media) => {
    if (mediaRateLimit) {
      const limiter = new RateLimiter(mediaRateLimit);
      media.addHook('onRequest', async (request, reply) => {
        const decision = limiter.take(request.ip);
        if (!decision.allowed) {
          reply.header('retry-after', String(decision.retryAfterSeconds));
          return fail(reply, 429, '잠시 요청이 너무 많아요. 조금 뒤에 다시 시도해 주세요.');
        }
      });
    }
    media.get<{ Querystring: { u?: string; s?: string } }>('/media', async (request, reply) => {
      const url = mediaTarget(request.query.u, request.query.s);
      if (!url) return fail(reply, 404, '이미지를 찾을 수 없어요.');
      let got;
      try {
        got = await openMedia(url);
      } catch (error) {
        request.log.info(`이미지를 대신 받지 못했습니다: ${error instanceof FetchError ? error.message : String(error)}`);
        return fail(reply, 502, '이미지를 불러오지 못했어요.');
      }
      if (got.status < 200 || got.status >= 300) {
        got.body.resume();
        return fail(reply, 502, '이미지를 불러오지 못했어요.');
      }
      // 이미지로만 쓰이게 한다 — 주소를 직접 열어도 스크립트가 돌지 않고(sandbox), 다른 사이트가 끌어다 쓰지 못한다(CORP)
      reply
        .header('content-type', got.type)
        .header('cache-control', 'public, max-age=86400')
        .header('content-security-policy', "default-src 'none'; sandbox")
        .header('cross-origin-resource-policy', 'same-site');
      return reply.send(got.body);
    });
  }, { prefix: '/v1' });

  /* ── 대화 API: 챗봇 페이지가 부른다. 로그인 없이 열려 있으므로 고객 주소마다 호출 수를 제한한다 ── */
  app.register(async (v1) => {
    // 대화 한 턴(시작 · 입력)마다 JSON 한 줄 로그와 지표 — 핸들러가 채운 내용(어디로 갔나)에 상태 코드 · 걸린 시간을 더한다.
    // 호출 제한(429)에 걸린 턴도 세도록 제한보다 먼저 건다. 오류(5xx) · 거절(4xx)로 핸들러가 내용을 못 채운 턴도 남긴다. 고객이 한 말은 넣지 않는다
    const turns = new WeakMap<object, Partial<TurnLog>>();
    const TURN_ROUTES: Record<string, TurnLog['step']> = { '/v1/bots/:botId/sessions': 'start', '/v1/sessions/:sessionId/input': 'input' };
    v1.addHook('onRequest', async (request) => {
      const step = request.method === 'POST' ? TURN_ROUTES[request.routeOptions.url ?? ''] : undefined;
      if (step) turns.set(request, { step });
    });
    v1.addHook('onResponse', async (request, reply) => {
      const seen = turns.get(request);
      if (!seen) return;
      const turn = { route: 'other', ...seen, status: statusOf(reply.statusCode), code: reply.statusCode, ms: Math.round(reply.elapsedTime) } as TurnLog;
      metrics.record(turn);
      request.log.info({ turn }, 'turn');
    });
    // answered: 턴 앞에서 기다리던 것(고객이 이번 턴에 답한 것). route 를 노드 종류로 나누는 데 쓴다(turn-log.ts 의 turnRoute)
    const noteTurn = (request: object, bot: string, state: Session, traceFrom: number, msgsFrom: number, shown: { messages: { type: string; sources?: string[] }[] }, answered: string | null, extra: Partial<TurnLog> = {}) => {
      // 「처음으로」는 기록을 비우고 다시 시작한다 — 그때는 처음부터 읽는다
      const read = readTurn(state.trace.slice(state.trace.length >= traceFrom ? traceFrom : 0), shown.messages.slice(shown.messages.length >= msgsFrom ? msgsFrom : 0));
      const nodes = takeRanNodes(state);
      Object.assign(turns.get(request) ?? {}, {
        bot, route: turnRoute(read.route, nodes, answered, turns.get(request)?.step === 'start'), nodes, intent: read.intent, sources: read.sources.length, llmFailures: read.llmFailures,
        waiting: state.wait?.type ?? (state.ended ? 'ended' : 'free'), ...extra,
      });
    };

    // 엔진이 도는 동안의 단계별 시간(timing.ts) — 로그 한 줄의 stages 로. 실패한 턴도 잰 만큼 남긴다
    const timedTurn = async <T>(request: object, fn: () => Promise<T>): Promise<T> => {
      const timer = new StageTimer(), started = performance.now();
      try { return await withTimer(timer, fn); } finally {
        timer.finish(performance.now() - started);
        const stages = timer.result(), loads = timer.loads();
        if (Object.keys(stages).length) Object.assign(turns.get(request) ?? {}, { stages, ...(Object.keys(loads).length ? { loads } : {}) });
      }
    };

    if (rateLimit) {
      const limiter = new RateLimiter(rateLimit);
      v1.addHook('onRequest', async (request, reply) => {
        const decision = limiter.take(request.ip);
        if (!decision.allowed) {
          reply.header('retry-after', String(decision.retryAfterSeconds));
          return fail(reply, 429, '잠시 요청이 너무 많아요. 조금 뒤에 다시 시도해 주세요.');
        }
      });
    }

    /* ── 흉내 휴대폰 본인인증 창: chat 프록시(/runtime/v1/*)로 열린다. 거래 id 와 창 주소 값(t)이 맞아야 한다 ── */
    // 거래의 대화를 찾아 fn 을 돌리고, 바뀐 상태를 저장한다(실시간 대화). 표에 없으면 만료로 본다(서비스가 다시 떴거나 10분 지남)
    const withIdv = async (tx: string, fn: (state: Session) => IdvAnswer): Promise<IdvAnswer | 'busy'> => {
      const row = idvTxs.get(tx);
      if (!row) return 'expired';
      if (row.kind === 'preview') {
        const record = previews.get(row.id);
        if (!record) return 'expired';
        if (record.busy) return 'busy';
        return fn(record.state);
      }
      const record = await store.session(row.id);
      if (!record) return 'expired';
      // 상태가 바뀌면(완료 · 실패 · 만료) 실행 기록이 한 줄 는다 — 그때만 저장한다
      const traced = record.state.trace.length;
      const answer = fn(record.state);
      if (record.state.trace.length !== traced) {
        try { await store.saveSession(record); } catch (error) { if (error instanceof Conflict) return 'busy'; throw error; }
      }
      return answer;
    };
    const IDV_STATUS = { not_found: 404, expired: 410, closed: 409, busy: 409 } as const;
    const IDV_JSON = { not_found: IDV_PAGE_TEXT.notFound, expired: IDV_PAGE_TEXT.expired, closed: IDV_PAGE_TEXT.closed, busy: '앞의 입력을 아직 처리하고 있어요. 잠시 뒤 다시 눌러 주세요.' } as const;
    const tokenOf = (v: unknown) => (typeof v === 'string' && v.length <= 64 ? v : '');

    v1.get<{ Params: { tx: string }; Querystring: { t?: string } }>('/idv/mock/:tx', async (request, reply) => {
      if (!idvMock()) return fail(reply, 404, '없는 주소입니다.');
      const answer = await withIdv(request.params.tx, (state) => idvCheck(state, request.params.tx, tokenOf(request.query.t)));
      const nonce = newNonce();
      reply.headers(idvPageHeaders(nonce));
      if (answer === 'ok') return reply.send(idvPage(nonce));
      return reply.code(IDV_STATUS[answer]).send(idvPage(nonce, IDV_JSON[answer]));
    });

    v1.post<{ Params: { tx: string } }>('/idv/mock/:tx', async (request, reply) => {
      if (!idvMock()) return fail(reply, 404, '없는 주소입니다.');
      const body = (typeof request.body === 'object' && request.body !== null ? request.body : {}) as Record<string, unknown>;
      const t = tokenOf(body.t);
      if (!t) return fail(reply, 422, 't 에 창 주소의 값을 넣어 주세요.');
      let pick: number | null;
      if (body.fail === true) pick = null;
      else if (Number.isInteger(body.pick) && (body.pick as number) >= 0 && (body.pick as number) <= 2) pick = body.pick as number;
      else return fail(reply, 422, 'pick 에 0 · 1 · 2 가운데 하나, 또는 fail: true 를 넣어 주세요.');
      reply.header('referrer-policy', 'no-referrer');
      const answer = await withIdv(request.params.tx, (state) => idvFinish(state, request.params.tx, t, pick));
      if (answer === 'ok') return { ok: true };
      return fail(reply, IDV_STATUS[answer], IDV_JSON[answer]);
    });

    // 이 API 의 계약 문서 — 응답 모양을 이 문서의 스키마로 검사하는 테스트가 있어 코드와 따로 놀지 않는다(openapi.ts)
    v1.get('/openapi.json', async () => openapi);

    // 대화할 수 있는 봇 — 지금 릴리스에 흐름이 하나라도 있는 봇. 순서는 관리자 목록과 같게(봇을 만든 때 → id).
    // public: 고객에게 내놓은 봇 — 「웹 채팅」 채널이 있는 봇. 사내 채널(MS Teams 등)에만 붙인 봇은 false 라 고객 목록에서 뺀다
    v1.get('/bots', async () => (await store.currentReleases())
      .filter((s) => s.flows.length > 0)
      .sort((a, b) => (a.botCreatedAt ?? '').localeCompare(b.botCreatedAt ?? '') || (a.botId < b.botId ? -1 : a.botId > b.botId ? 1 : 0))
      .map((s) => ({ id: s.botId, name: s.name, channels: s.channels, public: s.channels.includes(WEB_CHANNEL) })));

    v1.get<{ Params: { botId: string } }>('/bots/:botId', async (request, reply) => {
      const snapshot = await store.currentRelease(request.params.botId);
      if (!snapshot) return fail(reply, 404, '이 주소의 챗봇을 찾을 수 없어요.');
      // docs: 공개된 지식 문서 수(0 이면 화면이 「문서에서 찾아 답해요」를 뺀다), handoffMock: 상담사 연결이 흉내인지
      // logo: 봇 로고 주소와 가로세로(없으면 null — 화면은 봇 얼굴 + 봇 이름). 그림은 아래 /logo 가 따로 내준다
      return { id: snapshot.botId, name: snapshot.name, release: snapshot.release, skin: publicSkin(snapshot.skin), logo: logoInfo(snapshot), intro: snapshot.intro, docs: snapshotKnowledge(snapshot).docs.length, handoffMock: handoffProvider === 'mock', ...(demoNotice ? { notice: demoNotice } : {}) };
    });

    // 봇 로고 그림 — 주소의 ?v=(해시)가 지금 로고와 같으면 오래 두고 쓰게 한다. 그림만 내주고 아무것도 실행되지 않게 막는다
    v1.get<{ Params: { botId: string }; Querystring: { v?: string } }>('/bots/:botId/logo', async (request, reply) => {
      const snapshot = await store.currentRelease(request.params.botId);
      const logo = snapshot ? logoOf(snapshot) : null;
      if (!logo) return fail(reply, 404, '이 챗봇에는 로고가 없어요.');
      return reply
        .header('content-type', logo.type)
        .header('cache-control', request.query.v === logo.hash ? 'public, max-age=31536000, immutable' : 'public, max-age=300')
        .header('x-content-type-options', 'nosniff')
        .header('content-security-policy', "default-src 'none'; sandbox")
        .header('cross-origin-resource-policy', 'same-site')
        .send(logo.bytes);
    });

    v1.post<{ Params: { botId: string } }>('/bots/:botId/sessions', async (request, reply) => {
      const snapshot = await store.currentRelease(request.params.botId);
      if (!snapshot) return fail(reply, 404, '이 주소의 챗봇을 찾을 수 없어요.');
      const bot = botOf(snapshot);
      // 시작 코드 — 챗봇 페이지가 주소의 ?start= 를 넘긴다. 모양이 틀리면 없는 것으로 보고 기본 시작 인사로 연다(고객 주소라 막지 않는다)
      const body = request.body as { startCode?: unknown; customerToken?: unknown } | undefined;
      const code = body?.startCode;
      const startCode = typeof code === 'string' && START_CODE_RE.test(code.trim()) ? code.trim() : '';
      // 고객 식별 토큰 — 고객사 서버가 서명한 것만 sys_customer_id 로. 틀린 토큰은 막지 않고 없는 것으로 연다(까닭만 서버 기록에, 토큰은 남기지 않음)
      let customerId = '';
      if (customerTokenSecret && body?.customerToken !== undefined) {
        const checked = verifyCustomerToken(body.customerToken, customerTokenSecret, snapshot.botId);
        if (checked.ok) customerId = checked.id; else request.log.warn({ bot: snapshot.botId, why: checked.why }, '고객 식별 토큰을 받지 않음');
      }
      const record = { id: randomUUID().replaceAll('-', ''), botId: snapshot.botId, release: snapshot.release, rev: 0, state: await timedTurn(request, () => start(bot, snapshot.intro.use, knowledgeOf(snapshot), startCode, customerId)) };
      // 이어 보기 토큰 — 원문은 이 응답에만 싣고, 대화 상태에는 HMAC 만 둔다
      const resumeToken = newResumeToken();
      record.state.resume = resumeKey(resumeToken);
      // 「이 브라우저에서 이어 보기」 봇이면 브라우저 토큰도(CH-1) — 탭 토큰과 따로, 상태에는 HMAC 만
      const setting = resumeSettingOf(snapshot.skin);
      const browserToken = setting.scope === 'browser' ? newBrowserToken(record.state) : '';
      await store.createSession(record);
      const shown = view(bot, record.state);
      noteTurn(request, snapshot.botId, record.state, 0, 0, shown, null, { session: record.id, release: record.release });
      // 알림은 기다리지 않는다(notify.ts) — 고객 주소는 같은 사람의 다시 시작을 가려내는 데만 쓴다
      notifier.sessionStarted({ botId: snapshot.botId, botName: snapshot.name, sessionId: record.id, visitor: request.ip });
      if (shown.handoff) notifier.handedOff({ botId: snapshot.botId, botName: snapshot.name, sessionId: record.id });
      return reply.code(201).send({ sessionId: record.id, release: record.release, resumeToken, ...(browserToken ? { browserToken, browserUntil: browserUntil(record.state, setting, resumeHours) } : {}), ...shown });
    });

    /* ── 브라우저 이어 보기(CH-1): 봇이 「이 브라우저에서 이어 보기」일 때 localStorage 의 브라우저 토큰(X-Browser-Token)으로 연다 ── */
    const GONE = '대화를 찾을 수 없어요. 새로 시작해 주세요.';
    const headerOf = (request: FastifyRequest, name: string) => { const h = request.headers[name]; return typeof h === 'string' && h.length <= 100 ? h : ''; };
    // 고객 식별값(⑤) — 대화에 있으면 같은 고객의 토큰이어야 하고, 대화에 없는데 토큰이 오면 다른 고객으로 본다. 서명 비밀이 없으면 대화에도 없으므로 보지 않는다
    const sameCustomer = (request: FastifyRequest, state: Session, botId: string) => {
      if (!customerTokenSecret) return true;
      const header = request.headers['x-customer-token'];
      const had = typeof state.vars.sys_customer_id === 'string' ? state.vars.sys_customer_id : '';
      if (header === undefined) return !had;
      const checked = verifyCustomerToken(header, customerTokenSecret, botId);
      return checked.ok && !!had && checked.id === had;
    };
    type Opened = { record: SessionRecord; setting: ResumeSetting; snapshot: Snapshot };
    // 브라우저 토큰 확인 ①~⑤ — 하나라도 어긋나면 null(화면에는 어느 것인지 알리지 않고 같은 404)
    const openBrowser = async (request: FastifyRequest<{ Params: { sessionId: string } }>): Promise<Opened | null> => {
      const token = headerOf(request, 'x-browser-token');
      const record = token ? await store.session(request.params.sessionId) : null;
      if (!record) return null;
      const current = await store.currentRelease(record.botId);
      const setting = current ? resumeSettingOf(current.skin) : null;
      if (!browserOpen(record.state, token, setting, resumeHours, record.updatedAt ?? record.createdAt ?? 0, handedOff(record.state))) return null;
      if (!sameCustomer(request, record.state, record.botId)) return null;
      const snapshot = await store.release(record.botId, record.release);
      return snapshot ? { record, setting: setting!, snapshot } : null;
    };
    // 열린 대화를 바꾸고 저장한다 — 같은 대화의 입력과 겹치면 새로 읽어 다시(세 번까지). change 가 undefined 를 돌려주면 저장하지 않는다
    const changeBrowser = async <T>(request: FastifyRequest<{ Params: { sessionId: string } }>, change: (o: Opened) => T | undefined): Promise<{ opened: Opened; out: T | undefined } | null | 'busy'> => {
      for (let i = 0; i < 3; i++) {
        const opened = await openBrowser(request);
        if (!opened) return null;
        const out = change(opened);
        if (out === undefined) return { opened, out };
        try { await store.saveSession(opened.record); return { opened, out }; } catch (error) { if (!(error instanceof Conflict)) throw error; }
      }
      return 'busy';
    };
    const BUSY = '앞의 입력을 아직 처리하고 있어요. 잠시 뒤 다시 해 주세요.';
    // 이어 받은 대화 — 지난 말(탭 토큰 길과 같은 모양) + 이 탭의 새 탭 토큰 + 만료 시각
    const resumedInBrowser = ({ record, setting, snapshot }: Opened, resumeToken: string) => ({
      sessionId: record.id, release: record.release, resumeToken, browserUntil: browserUntil(record.state, setting, resumeHours), ...view(botOf(snapshot), record.state, { history: true }),
    });
    const reauthOf = (state: Session) => ({ kind: state.verified!.kind, ...(state.verified!.kind === 'phone' && state.verified!.hint ? { hint: state.verified!.hint } : {}) });

    // 새로 고쳐도 대화 이어짐 — 이어 보기 토큰(X-Resume-Token)이 맞을 때만 지난 말을 돌려준다. 틀림 · 없음 · 오래됨은 모두 같은 404
    // 탭 토큰 없이 브라우저 토큰(X-Browser-Token)만 오면 브라우저 이어 보기 — 인증한 대화면 지난 말 대신 다시 인증 요청(⑦)
    v1.get<{ Params: { sessionId: string } }>('/sessions/:sessionId', async (request, reply) => {
      const gone = () => fail(reply, 404, GONE);
      if (request.headers['x-resume-token'] === undefined && request.headers['x-browser-token'] !== undefined) {
        const done = await changeBrowser(request, ({ record }) => (record.state.verified ? undefined : addTabToken(record.state)));
        if (done === 'busy') return fail(reply, 409, BUSY);
        if (!done) return gone();
        if (done.out === undefined) return { sessionId: done.opened.record.id, reauth: reauthOf(done.opened.record.state) };
        return resumedInBrowser(done.opened, done.out);
      }
      const token = headerOf(request, 'x-resume-token');
      const record = await store.session(request.params.sessionId);
      if (!record || !tabMatches(token, record.state)) return gone();
      const at = record.updatedAt ?? record.createdAt ?? 0;
      if (Date.now() - at > resumeHours * 3_600_000) return gone();
      const snapshot = await store.release(record.botId, record.release);
      if (!snapshot) return gone();
      return { sessionId: record.id, release: record.release, ...view(botOf(snapshot), record.state, { history: true }) };
    });

    v1.post<{ Params: { sessionId: string } }>('/sessions/:sessionId/input', async (request, reply) => {
      const input = parseInput(request.body);
      if (Array.isArray(input)) return fail(reply, 422, inputFailure(input), input);
      const record = await store.session(request.params.sessionId);
      if (!record) return fail(reply, 404, '대화를 찾을 수 없어요. 새로 시작해 주세요.');
      const snapshot = await store.release(record.botId, record.release);
      if (!snapshot) return fail(reply, 409, '이 대화가 쓰던 버전을 더 이상 찾을 수 없어요. 새로 시작해 주세요.');
      const bot = botOf(snapshot);
      const wasHandedOff = handedOff(record.state);
      Object.assign(turns.get(request) ?? {}, { input: input.type, bot: record.botId, session: record.id, release: record.release });
      const traceFrom = record.state.trace.length, msgsFrom = view(bot, record.state).messages.length;
      const answered = record.state.wait?.type ?? null;
      takeRanNodes(record.state); // 앞 턴이 실패(409)로 끝나 남은 것이 있으면 버린다
      if (record.state.resumeB) record.state.inputAt = Date.now(); // 브라우저 이어 보기의 N시간은 마지막 입력부터
      try {
        await timedTurn(request, () => apply(bot, record.state, input, knowledgeOf(snapshot, record.state)));
        await store.saveSession(record);
        noteIdv(input, record.state, 'live', record.id);
      } catch (error) {
        if (error instanceof NotApplicable || error instanceof Conflict) return fail(reply, 409, error.message);
        throw error;
      }
      const shown = view(bot, record.state);
      noteTurn(request, record.botId, record.state, traceFrom, msgsFrom, shown, answered);
      if (shown.handoff && !wasHandedOff) notifier.handedOff({ botId: record.botId, botName: snapshot.name, sessionId: record.id });
      // 브라우저 이어 보기 — 새 만료 시각. 봇이 「탭마다」로 바뀌었거나 대화가 끝났으면 싣지 않는다(화면은 기록을 지운다)
      if (record.state.resumeB && !finished(record.state, shown.handoff)) {
        const current = await store.currentRelease(record.botId);
        const setting = current ? resumeSettingOf(current.skin) : null;
        if (setting?.scope === 'browser') return { ...shown, browserUntil: browserUntil(record.state, setting, resumeHours) };
      }
      return shown;
    });

    // 다시 인증(API-11) — 인증한 대화를 브라우저 토큰으로 열 때. 휴대폰은 처음 인증한 번호로만, 본인인증은 흉내 창을 한 번 더
    v1.post<{ Params: { sessionId: string } }>('/sessions/:sessionId/reauth', async (request, reply) => {
      const body = (typeof request.body === 'object' && request.body !== null ? request.body : {}) as Record<string, unknown>;
      const type = body.type;
      if (type !== 'send' && type !== 'check' && type !== 'idv' && type !== 'idv_status') return fail(reply, 422, 'type 은 send · check · idv · idv_status 가운데 하나여야 합니다.');
      const code = typeof body.code === 'string' && body.code.length <= 10 ? body.code : null;
      if (type === 'check' && code === null) return fail(reply, 422, 'code 에 받은 인증번호를 넣어 주세요.');
      if (type === 'idv' && !idvMock()) return fail(reply, 409, '지금은 본인인증을 다시 할 수 없어요. 새 대화를 시작해 주세요.');
      type Out = ReturnType<typeof reauthSend> | ReturnType<typeof reauthIdvStatus> | ReturnType<typeof reauthIdvStart> | 'none';
      const done = await changeBrowser<Out>(request, ({ record }) => {
        const state = record.state;
        if (!state.verified) return 'none';
        if (type === 'send') return reauthSend(state);
        if (type === 'check') return reauthCheck(state, code!);
        if (type === 'idv') return reauthIdvStart(state);
        return reauthIdvStatus(state, body.closed === true);
      });
      if (done === 'busy') return fail(reply, 409, BUSY);
      if (!done) return fail(reply, 404, GONE);
      const { opened } = done, out = done.out!, state = opened.record.state;
      if (out === 'none') return fail(reply, 409, '다시 인증할 대화가 아니에요. 대화를 다시 불러와 주세요.');
      const left = Math.max(0, REAUTH.tries - (state.reauth?.tries ?? 0));
      if ('tx' in out && out.ok) {
        idvTxs.put(out.tx, 'live', opened.record.id);
        return { sessionId: opened.record.id, reauth: { kind: 'idv', state: 'open', url: idvUrl(out.tx), left } };
      }
      if (!out.ok && out.status === 200) return { sessionId: opened.record.id, reauth: { kind: 'idv', state: out.state, ...(out.tx ? { url: idvUrl(out.tx) } : {}), left } };
      if (!out.ok) return reply.code(out.status).send({ message: out.error, ...('left' in out && out.left !== undefined ? { left: out.left } : {}) });
      if (type === 'send') {
        const r = state.reauth!;
        return { sessionId: opened.record.id, reauth: { ...reauthOf(state), sent: true, until: new Date(r.until!).toISOString(), left, ...(r.shown ? { testCode: r.shown } : {}) } };
      }
      // 통과 — 이 탭에 새 탭 토큰을 주고 지난 말을 돌려준다(새 토큰은 저장해야 하므로 한 번 더 저장)
      const again = await changeBrowser(request, ({ record }) => addTabToken(record.state));
      if (again === 'busy') return fail(reply, 409, BUSY);
      if (!again) return fail(reply, 404, GONE);
      return resumedInBrowser(again.opened, again.out!);
    });

    // 이 브라우저 이어 보기 끊기(API-12) — 「새 대화 시작」 · 「처음으로」로 떠날 때. 대화 자체는 지우지 않는다(대화 기록 · 통계에 남음)
    v1.delete<{ Params: { sessionId: string } }>('/sessions/:sessionId/browser', async (request, reply) => {
      const token = headerOf(request, 'x-resume-token');
      for (let i = 0; i < 3; i++) {
        const record = token ? await store.session(request.params.sessionId) : null;
        if (!record || !tabMatches(token, record.state)) return fail(reply, 404, GONE);
        if (!record.state.resumeB && !record.state.reauth) return reply.code(204).send();
        dropBrowser(record.state);
        try { await store.saveSession(record); return reply.code(204).send(); } catch (error) { if (!(error instanceof Conflict)) throw error; }
      }
      return fail(reply, 409, BUSY);
    });
  }, { prefix: '/v1' });

  return app;
}

/** 실행 기록을 화면 모양으로 — after 보다 뒤의 진행 줄만. 대화 원문(messages)은 길어서 싣지 않는다 */
function runView(run: AiRunRecord, after: number) {
  const state: Record<string, unknown> = { ...run.state };
  for (const hidden of ['messages', 'made', 'mockAt']) delete state[hidden];
  const events = (Array.isArray(state.events) ? state.events : []) as { seq: number }[];
  return { id: run.id, botId: run.botId, status: run.status, createdAt: run.createdAt, updatedAt: run.updatedAt, ...state, events: events.filter((e) => e.seq > after) };
}

/** 만들기 도구가 부를 설계 서비스의 도구 경로와 그 차례에만 쓰는 토큰(AIB-26). 없으면 계획 도구만 쓴다 */
function agentLinkOf(value: unknown, errors: string[]): AgentLink | undefined {
  if (value === undefined) return undefined;
  const agent = value as { url?: unknown; token?: unknown } | null;
  if (typeof agent !== 'object' || agent === null
    || typeof agent.url !== 'string' || !/^https?:\/\/[^\s]{1,500}$/.test(agent.url)
    || typeof agent.token !== 'string' || !AGENT_TOKEN_PATTERN.test(agent.token)) {
    errors.push('agent 는 도구 경로 주소(url)와 실행 토큰(token)이어야 합니다.');
    return undefined;
  }
  return { url: agent.url, token: agent.token };
}

/** 자료 문서(AIB-11) — api 가 지식 문서 초안으로 넣은 것의 키 · 제목 */
function materialsOf(value: unknown, errors: string[]): AiMaterial[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > AI_MATERIALS_MAX) { errors.push(`materials 는 ${AI_MATERIALS_MAX}개까지의 목록이어야 합니다.`); return []; }
  const out: AiMaterial[] = [];
  for (const m of value as { docKey?: unknown; title?: unknown }[]) {
    if (!m || typeof m.docKey !== 'string' || !/^[A-Za-z0-9_]{1,40}$/.test(m.docKey) || typeof m.title !== 'string' || !m.title.trim() || m.title.length > 120) {
      errors.push('materials 의 칸은 문서 키(docKey)와 제목(title)이어야 합니다.');
      return [];
    }
    out.push({ docKey: m.docKey, title: m.title.trim() });
  }
  return out;
}
