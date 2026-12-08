// 지금 처리하는 봇과, 그 봇이 문서를 찾는 곳(지식).
// 엔진은 문서 검색 · 언어 모델처럼 기다려야 하는 일을 하므로 입력 하나를 처리하는 중간에 await 가 있다.
// 그래서 「지금 봇」을 모듈 전역 변수가 아니라 AsyncLocalStorage 에 둔다 — 동시에 들어온 다른 요청과 섞이지 않는다.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { ToolHttp } from './catalog.ts';
import type { Bot } from './types.ts';
import { fetchSafe } from '../fetch/safe-fetch.ts';
import { openToolSecret } from './tool-secret.ts';
import { sampleApi } from '../fetch/sample-api.ts';
import { timed } from '../timing.ts';

/**
 * 문서에서 찾은 답 하나.
 * answer 는 고객에게 보일 답, source 는 대표 근거(「환불 규정 › 제2조 …」), sources 는 인용한 근거 전부,
 * label 은 짧은 이름(문서 제목), score 는 근거가 질문과 얼마나 가까운지다(임베딩이 있으면 유사도, 낱말로만 찾았으면 낱말 겹침. 0~1).
 */
export interface DocReply {
  answer: string; label: string; source: string; sources: string[]; score: number;
  /**
   * score 를 무엇으로 쟀나(vector 유사도 · words 낱말 겹침), 그때의 「근거가 약하다」 기준(min), 가장 앞 조각에 질문 낱말 근거가 있는지(grounded).
   * 엔진이 더 엄한 하한(폼 대기 중)을 잴 때 쓴다. 목차 답처럼 없으면 하한을 보지 않는다
   */
  basis?: { by: 'vector' | 'words'; min: number; grounded: boolean };
}

/**
 * 찾은 결과와, 실행 기록에 남길 줄(어느 조각이 몇 점이었는지, 왜 답하지 않았는지).
 * limited 는 언어 모델 비용 상한(하루 · 대화)에 닿아 답을 만들지 않았다는 뜻이다 — 엔진이 고객에게 그 안내를 한다.
 */
/**
 * covered: 답은 못 냈지만 문서가 그 질문을 다룬다(유사도 · 문서에 없는 낱말 게이트를 넘음 — 모델이나 근거 뒤 검사가 막았다).
 * 그런 말을 인텐트 보조에 넘기면 엉뚱한 되묻기(환불 요청 · 이용 요금 문의)로 보냈다 — 보조를 부르지 않는 표시
 */
export interface DocLookup { reply: DocReply | null; notes: string[]; limited?: 'daily' | 'session'; covered?: boolean }

/**
 * 문서를 찾는 곳. 근거가 약하면 답하지 않는다(reply 가 null).
 * minScore 는 「근거가 약하다」의 기준(없으면 기본값), sources 가 있으면 그 문서들 안에서만 찾는다.
 */
export interface Knowledge {
  find(query: string, options?: { minScore?: number; sources?: string[] | null }): Promise<DocLookup>;
  /**
   * 낱말 비교로 못 알아들은 말을 언어 모델이 인텐트 목록 안에서 고른다(없으면 null). 언어 모델이 없거나 나누기 확인일 때는 없다.
   * 고른 인텐트로 바로 시작하지 않는다 — 엔진이 되묻는다.
   */
  pickIntent?(utterance: string, intents: { name: string; desc: string; examples: string[] }[]): Promise<{ intent: string | null; notes: string[] }>;
  /** 앞 말에 기대는 말(「그럼 판교점은요?」)을 앞 대화를 보고 혼자 통하는 검색어로 다시 쓴다. 언어 모델이 없으면 없다 */
  rewrite?(utterance: string, history: { who: 'me' | 'bot'; text: string }[]): Promise<{ query: string; notes: string[] }>;
  /** 목록을 보며 그 내용을 묻는 말(「내 주문에 떡볶이 있어요?」)에 목록 줄만 근거로 답한다. 목록 내용을 묻는 말이 아니면 answer 가 null. 언어 모델이 없으면 없다 */
  askList?(question: string, rows: string[], title: string): Promise<{ answer: string | null; notes: string[] }>;
  /**
   * 임베딩으로 고객의 말과 가장 가까운 인텐트 예시를 찾는다(말과 예시는 intentShape 로 바꾼 모양). 임베딩이 없으면 없다.
   * 모델 답 없이 임베딩 한 번이라 빨라, 시나리오 중간에도 쓴다. confident 는 기준(INTENT_EMBED_MIN) 이상인지
   */
  matchIntent?(utterance: string, intents: { name: string; examples: string[] }[]): Promise<{ intent: string | null; score: number; example: string; confident: boolean; notes: string[] }>;
  /**
   * 버튼 보기 유사도(4단계) — 말과 보기 글(이름 · 동의어 · 설명) 중 가장 가까운 것으로 보기마다 점수를 매겨, 바로 고를 보기(pick) 또는 되물을 보기(ask)를 돌려준다.
   * 임베딩이 Ollama 일 때만 있다(고객의 말이 보기 비교 때문에 바깥으로 가지 않게). 보기 벡터가 준비되지 않았거나 실패하면 둘 다 비어 있다
   */
  matchChoice?(utterance: string, options: { label: string; texts: string[] }[]): Promise<{ pick: string | null; ask: string[]; notes: string[] }>;
}

interface Scope { bot: Bot; knowledge?: Knowledge }
const scope = new AsyncLocalStorage<Scope>();

/** fn 안에서(그 안의 await 뒤에서도) curBot() · curKnowledge() 가 이 봇 · 지식을 돌려준다. 그리기만 할 때는 지식이 없어도 된다 */
export function withBot<T>(bot: Bot, fn: () => T, knowledge?: Knowledge): T {
  return scope.run({ bot, knowledge }, fn);
}

const current = (): Scope => {
  const s = scope.getStore();
  if (!s) throw new Error('withBot 밖에서 엔진을 불렀습니다');
  return s;
};
export const curBot = (): Bot => current().bot;
export const curKnowledge = (): Knowledge => {
  const k = current().knowledge;
  if (!k) throw new Error('지식 없이 문서를 찾으려 했습니다 — withBot 에 지식을 넘겨 주세요');
  return k;
};
export const flowById = (id: string) => curBot().flows.find((f) => f.id === id);

let toolHosts: string[] = [];
/** 등록 API 도구가 부를 수 있는 호스트(설정 TOOL_ALLOWED_HOSTS). 서버가 뜰 때 한 번 정한다 — 비어 있으면 아무 데도 부르지 않는다 */
export const setToolHosts = (hosts: string[]) => { toolHosts = hosts.map((h) => h.trim().toLowerCase()).filter(Boolean); };
/** 도구 호출의 시간 · 크기 상한 */
const TOOL_CONNECT_MS = 3000;
const TOOL_TIMEOUT_MS = 3000;
const TOOL_MAX_BYTES = 1024 * 1024;
/**
 * 등록 도구의 바깥 호출 — 허용 호스트만(리다이렉트한 곳도 다시 검사), 사설 주소는 FETCH_PRIVATE_HOSTS 에 있는 호스트만,
 * 3초 · 1MB, JSON 만. 실패는 예외(엔진이 「시스템 오류」로 본다). 2xx 가 아닌 응답도 본문이 JSON 이면 같이 돌려준다(입력 폼의 제출 시 검증이 실패 문구를 꺼낸다).
 * 예시 API 도구는 이 길을 타지 않는다(sampleHttp) — 등록 도구가 예시 API 주소를 적으면 여기서 허용 호스트 검사에 막힌다
 */
export const toolHttp: ToolHttp = (req) => timed('tool', () => callTool(req));

const callTool: ToolHttp = async ({ method, url, body, headers: sealed }) => {
  // 요청 헤더 — 잠근 값을 이번 호출에서만 푼다(풀지 못하면 부르지 않고 「시스템 오류」). 이름은 소문자로(기본 머리말과 겹쳐 두 번 가지 않게)
  const headers = Object.fromEntries((sealed ?? []).map((h) => [h.name.toLowerCase(), openToolSecret(h.secret ?? '')]));
  const res = await fetchSafe(url, {
    hosts: toolHosts, method, body, connectTimeoutMs: TOOL_CONNECT_MS, timeoutMs: TOOL_TIMEOUT_MS, maxBytes: TOOL_MAX_BYTES,
    types: (type) => type === 'application/json' || type.endsWith('+json') || type === 'text/json' || type === 'text/plain',
    // 도구의 요청 헤더(키 등)는 기본 머리말 뒤에 — 내용 종류는 늘 JSON(설계 서비스가 그 이름은 받지 않는다). 다른 호스트로 리다이렉트되면 safe-fetch 가 accept 만 남긴다
    headers: { accept: 'application/json', ...headers, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
  });
  if (res.status < 200 || res.status >= 300) {
    let data: unknown = null;
    try { data = JSON.parse(res.bytes.toString('utf8')); } catch { /* 본문이 JSON 이 아니면 없음 */ }
    return { status: res.status, data };
  }
  return { status: res.status, data: JSON.parse(res.bytes.toString('utf8')) as unknown };
};

/** 예시 API 도구(catalog.ts SAMPLE_TOOLS)의 호출 — 네트워크로 나가지 않고 흉내 응답으로 답한다. 예시 API 도구만 이것을 쓴다 */
export const sampleHttp: ToolHttp = (req) => timed('tool', () => sampleApi(req));

let hashKey = '';
/** 원문 대신 남길 대조 값을 만들 때 쓰는 열쇠. 서버가 뜰 때 한 번 정한다 */
export const setHashKey = (key: string) => { hashKey = key; vaultKey = null; };

/**
 * 개인 정보 원문 보관용 키(F-4h) — 해시 키에서 HKDF 로 용도 이름을 붙여 따로 파생한다(해시용 바이트를 그대로 쓰지 않음).
 * 해시 키가 없으면 null — 그때는 보관하지 않고 지금처럼 가린 값만 쓴다
 */
let vaultKey: Buffer | null = null;
const vaultKeyOf = (): Buffer | null => {
  if (!hashKey) return null;
  vaultKey ??= Buffer.from(hkdfSync('sha256', hashKey, 'botstudio-runtime', 'private-vault:v1', 32));
  return vaultKey;
};
/** 원문을 AES-256-GCM 으로 감싼다. 항목마다 새 nonce, 가린 모양을 덧붙인 데이터(AAD)로 묶어 다른 칸으로 옮겨 쓸 수 없다 */
export function sealPrivate(raw: string, masked: string): string | null {
  const key = vaultKeyOf();
  if (!key) return null;
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(masked, 'utf8'));
  const body = Buffer.concat([cipher.update(raw, 'utf8'), cipher.final()]);
  return `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')}`;
}
/** 감싼 원문을 푼다 — 키가 없거나 · 모양이 틀리거나 · 풀기에 실패하면 null(부르는 쪽은 가린 값을 그대로 쓴다) */
export function openPrivate(sealed: string, masked: string): string | null {
  const key = vaultKeyOf();
  if (!key || typeof sealed !== 'string' || !sealed.startsWith('v1.')) return null;
  try {
    const all = Buffer.from(sealed.slice(3), 'base64url');
    if (all.length < 29) return null;
    const decipher = createDecipheriv('aes-256-gcm', key, all.subarray(0, 12));
    decipher.setAAD(Buffer.from(masked, 'utf8'));
    decipher.setAuthTag(all.subarray(12, 28));
    return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]).toString('utf8');
  } catch { return null; }
}
/** 이어 보기 토큰(새로 고쳐도 대화 이어짐) — 대화 상태에는 원문 대신 이 값만 둔다 */
export const newResumeToken = (): string => randomBytes(32).toString('base64url');
export const resumeKey = (token: string): string => createHmac('sha256', hashKey).update(`resume:${token}`).digest('hex');
/** 받은 토큰이 저장한 값과 맞는가 — 시간 일정 비교 */
export const resumeMatches = (token: string, expected: string | undefined): boolean => keyMatches(token ? resumeKey(token) : '', expected);
/** 브라우저 이어 보기 토큰(CH-1, 봇이 「이 브라우저에서 이어 보기」일 때) — 탭 토큰과 다른 머리말로 HMAC 해 서로 바꿔 쓸 수 없다 */
export const browserKey = (token: string): string => createHmac('sha256', hashKey).update(`browser:${token}`).digest('hex');
export const browserMatches = (token: string, expected: string | undefined): boolean => keyMatches(token ? browserKey(token) : '', expected);
const keyMatches = (key: string, expected: string | undefined): boolean => {
  if (!expected || !key) return false;
  const given = Buffer.from(key), want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
};
/**
 * 휴대폰 번호의 대조 값. 인증번호를 보낸 번호와 낸 번호가 같은지 볼 때 쓴다 — 대화 상태에는 번호 원문 대신 이 값만 남는다.
 * 열쇠가 있어야 만들 수 있는 값(HMAC)이라, 저장된 값만으로 번호를 하나씩 넣어 보며 찾아낼 수 없다.
 */
export const phoneKey = (digits: string) => createHmac('sha256', hashKey).update(digits).digest('hex').slice(0, 32);
/** API 선택지를 불러올 때 쓴 입력값의 대조 값 — 보관한 목록이 지금 값으로 불러온 것인지 볼 때 쓴다(입력값 원문은 남기지 않는다) */
export const optionsKey = (text: string) => createHmac('sha256', hashKey).update(`options:${text}`).digest('hex').slice(0, 32);
/** 단계형 폼의 단계 지문 — 세션 · 단계 번호 · 그 단계까지의 값. [다음]을 통과한 값이 제출 때도 같은지 볼 때 쓴다(값 원문은 남기지 않는다) */
export const stepKey = (session: string, step: number, values: string) => createHmac('sha256', hashKey).update(`step:${session}:${step}:${values}`).digest('hex').slice(0, 32);

// ── 휴대폰 인증번호 ──
// 문자를 실제로 보내는 곳(발송기)이 아직 없다. 그래서 만든 인증번호를 고객 화면에 그대로 보여 준다 — 보여 주지 않으면 인증을 마칠 길이 없다.
// 번호는 인증할 때마다 새로 만들고, 대화 상태에는 대조 값(HMAC)과 만료 시각을 둔다. 화면에 보여 줄 원문은 인증을 마치거나 만료되면 지운다.
// 발송기를 붙일 때 고칠 곳은 여기 하나다: CODE_DELIVERY 를 'sms' 로 바꾸고 engine.ts 의 sendCode 에서 보내면, 원문은 상태에도 응답에도 남지 않는다.

/** 인증번호를 고객에게 전하는 길. 'screen' 은 문자를 보내지 않고 화면에 보여 주는 시험 방식이다 */
export const CODE_DELIVERY: 'screen' | 'sms' = 'screen';
/** 인증번호가 살아 있는 시간 */
export const CODE_TTL_MS = 3 * 60_000;
/** 폼 하나에서 인증번호를 받을 수 있는 횟수 — 실제 발송이면 한 번에 문자 한 통이다 */
export const CODE_MAX_SENDS = 5;

/** 새 인증번호(6자리). 암호용 난수로 만든다 */
export const newCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');
/** 인증번호의 대조 값. 번호(phoneKey)와 묶어서, 다른 번호로 받은 인증번호로는 통과할 수 없다 */
export const codeKey = (to: string, code: string) => createHmac('sha256', hashKey).update(`code:${to}:${code}`).digest('hex').slice(0, 32);
/** 낸 인증번호가 맞는가 — 걸린 시간으로 값을 짐작할 수 없게 견준다 */
export const codeMatches = (to: string, code: string, expected: string): boolean => {
  const given = Buffer.from(codeKey(to, code)), want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
};

// ── 흉내 휴대폰 본인인증(입력 폼 idv 항목) ──
// 실제 대행사 창 대신 실행 서비스의 흉내 페이지(/v1/idv/mock/:tx)를 연다. 대행사를 붙일 자리는 IDV_PROVIDER 하나다 — mock 이 아니면 항목은 「사용할 수 없음」.

let idvProvider = 'mock';
/** 본인인증 제공자 — 서버가 뜰 때 한 번 정한다(IDV_PROVIDER, 기본 mock) */
export const setIdvProvider = (provider: string) => { idvProvider = provider || 'mock'; };
/** 흉내 본인인증을 쓸 수 있는가 */
export const idvMock = (): boolean => idvProvider === 'mock';
/** 거래 하나가 살아 있는 시간 */
export const IDV_TTL_MS = 10 * 60_000;
/** 폼 하나에서 본인인증을 시작할 수 있는 횟수 */
export const IDV_MAX_STARTS = 5;
/** 새 거래 id — 128비트 무작위, base64url */
export const newIdvTx = (): string => randomBytes(16).toString('base64url');
/** 창 주소에 싣는 값 — 열쇠와 거래 id 로만 만들 수 있다(대화 상태에는 이 값 대신 idvKey 만 둔다) */
export const idvUrlToken = (tx: string): string => createHmac('sha256', hashKey).update(`idv-url:${tx}`).digest('base64url').slice(0, 22);
/** 창 주소 값의 대조 값 */
export const idvKey = (token: string): string => createHmac('sha256', hashKey).update(`idv:${token}`).digest('hex').slice(0, 32);
/** 창이 보낸 값이 맞는가 — 걸린 시간으로 값을 짐작할 수 없게 견준다 */
export const idvMatches = (token: string, expected: string): boolean => {
  const given = Buffer.from(idvKey(token)), want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
};
