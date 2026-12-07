// 봇 테스트 — 관리자 화면의 「테스트 대화」(흐름 지도 · 편집기 위쪽 막대)가 미리보기 대화에 더해 받는 것.
// 시작할 때의 테스트 입력값 · 시작 변수, 턴마다의 분석(입력 · 낱말 나누기 · 인텐트 · 엔터티 · 말 모양 · 지나간 노드)과, 변수를 저장 변수 · 시스템 값으로 나눈 것.
// 관리자에게만 간다 — 설계 서비스가 로그인한 관리자가 아니면(읽기 전용 데모) 지우고 넘긴다.
import { classifyTexts, type ClassifyResult, type Input } from './conversation.ts';
import type { Knowledge } from './engine/context.ts';
import { shownVars, takeWalked, type Session, type Walk } from './engine/engine.ts';
import { entityName, extractEntities, intentShape, isMasked, maskValue, tokens } from './engine/nlu.ts';
import type { Bot } from './engine/types.ts';

/** 테스트 입력값 — 실제 대화에서는 채널이 넘겨 줄 값이다. 화면 칸 이름 → 시스템 값 이름 */
export const TEST_INPUTS = { caller: 'sys_caller', customerId: 'sys_customer_id', startCode: 'sys_start_code' } as const;
export const BOT_TEST_LIMITS = { vars: 30, value: 500, input: 100 } as const;
/** 시작 변수 이름 — 시나리오 변수와 같은 꼴(영문 소문자로 시작, 40자까지). sys_ 는 시스템 값이라 넣지 못한다 */
const VAR_NAME_RE = /^[a-z][a-z0-9_]{0,39}$/;

/** 시스템 값의 이름과 설명 — 컨텍스트 창이 「왜 저장 안 되나」를 보일 때 쓴다 */
const SYSTEM_VALUES: Record<string, { label: string; when: string }> = {
  sys_utterance: { label: '마지막 발화', when: '고객이 말할 때마다 그 말로 바뀝니다' },
  sys_channel: { label: '채널', when: '대화를 열 때 들어온 채널로 정해집니다' },
  sys_today: { label: '오늘 날짜', when: '대화를 열 때 한국 시간 날짜로 정해집니다' },
  sys_doc_query: { label: '문서 검색어', when: '문서를 찾을 때 이어지는 질문을 다시 쓴 검색어입니다' },
  sys_caller: { label: '발신 번호', when: '테스트 입력값 — 실제 대화에서는 채널이 넘겨 줍니다' },
  sys_customer_id: { label: '고객 식별값', when: '테스트 입력값 — 실제 대화에서는 채널이 넘겨 줍니다' },
  sys_start_code: { label: '시작 코드', when: '테스트 입력값 — 실제 대화에서는 챗봇을 연 주소가 넘겨 줍니다' },
};
export const SYSTEM_NOTE = '시스템 값은 봇이 요청 때마다 정하는 값이라 노드에서 저장하거나 바꿀 수 없고, 시작 변수로도 넣을 수 없습니다(sys_ 로 시작하는 이름). 시나리오에서는 {sys_…} 로 읽기만 합니다.';

/**
 * 시작할 때 받은 시작 변수 · 테스트 입력값을 처음 변수로. 틀리면 문장 목록(422) — 시작 변수에 sys_ 이름을 넣으면 막는다.
 * 테스트 입력값은 비어 있으면 넣지 않는다
 */
export function botTestSeed(body: Record<string, unknown>): { seed: Record<string, string> } | { errors: string[] } {
  const errors: string[] = [], seed: Record<string, string> = {};
  const vars = body.vars;
  if (vars !== undefined && vars !== null) {
    if (typeof vars !== 'object' || Array.isArray(vars)) errors.push('vars 는 이름과 값의 묶음이어야 합니다.');
    else {
      const entries = Object.entries(vars as Record<string, unknown>);
      if (entries.length > BOT_TEST_LIMITS.vars) errors.push(`시작 변수는 ${BOT_TEST_LIMITS.vars}개까지입니다.`);
      for (const [name, value] of entries) {
        if (name.startsWith('sys_')) errors.push(`시작 변수 「${name}」: sys_ 로 시작하는 이름은 시스템 값이라 넣을 수 없습니다.`);
        else if (!VAR_NAME_RE.test(name)) errors.push(`시작 변수 「${name}」: 이름은 영문 소문자로 시작하는 영문 소문자 · 숫자 · 밑줄 40자까지입니다.`);
        else if (typeof value !== 'string' && typeof value !== 'number') errors.push(`시작 변수 「${name}」: 값은 글이나 숫자여야 합니다.`);
        else if (String(value).length > BOT_TEST_LIMITS.value) errors.push(`시작 변수 「${name}」: 값은 ${BOT_TEST_LIMITS.value}자까지입니다.`);
        else seed[name] = String(value);
      }
    }
  }
  for (const [field, key] of Object.entries(TEST_INPUTS)) {
    const value = body[field];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'string') errors.push(`${field} 는 글이어야 합니다.`);
    else if (value.length > BOT_TEST_LIMITS.input) errors.push(`${SYSTEM_VALUES[key].label}은 ${BOT_TEST_LIMITS.input}자까지입니다.`);
    else seed[key] = value.trim();
  }
  return errors.length ? { errors } : { seed };
}

export interface TurnStep extends Walk { flowName: string }
export interface TurnNlu {
  /** 비교에 쓴 낱말 — 엔터티 자리를 빼고 조사 · 어미를 떼어 낸 줄기(형태소 분석기 대신 쓰는 낱말 나누기) */
  tokens: string[];
  /** 엔터티 자리를 그 이름으로 바꾼 말 모양 — 인텐트 예시와 말투를 견줄 때 쓰는 패턴 */
  pattern: string;
  entities: ClassifyResult['entities'];
  /** 인텐트 후보 셋 — band 는 ok(바로 시작) · ask(되물음) · fail(기준 미달) */
  intents: ClassifyResult['candidates'];
  /** 말 하나만 두고 나눈 결과 — 상담사 · 인텐트 · 문서 · 못 알아들음. 시나리오 중간의 보기 고르기 같은 규칙은 path 와 trace 에 나온다 */
  result: { kind: ClassifyResult['kind']; label: string; conf: number; intent?: string; band?: 'ok' | 'ask'; flowId?: string; near?: string };
  /** 가장 가까운 인텐트가 「바로 시작」 기준에 못 미쳤다 — 화면이 「예문 추가」 안내를 띄운다 */
  belowThreshold: boolean;
  /** 기준 미달일 때 예문을 넣을 만한 인텐트(가장 가까운 후보) */
  suggestIntent?: string;
}
export interface Turn {
  /** 이번 턴의 입력 — 대화를 열 때는 null */
  input: { type: Input['type']; text: string } | null;
  /** 글로 한 말일 때만 */
  nlu: TurnNlu | null;
  path: TurnStep[];
  /** 지나간 흐름 id(처음 지난 차례) — 흐름 지도의 불 켜기 */
  flows: string[];
  /** 이번 턴에 더해진 실행 기록 줄 */
  trace: Session['trace'];
}
export interface TestContext {
  /** 대화에 저장한 변수(시작 변수 · 노드가 받은 값) */
  saved: Record<string, unknown>;
  system: { key: string; label: string; value: unknown; when: string }[];
  note: string;
}

/** 입력을 한 줄로 — 폼은 값을 늘어놓지 않고 항목 수만(로그 창이 짧게) */
function inputText(input: Input): string {
  switch (input.type) {
    case 'text': return input.text;
    case 'choice': return input.label;
    case 'pick': return `${input.index + 1}번째 항목 고름`;
    case 'form': case 'form_step': return `입력 폼 ${input.type === 'form' ? '제출' : '다음 단계'}(항목 ${Object.keys(input.values).length}개)`;
    case 'form_exit': return '입력 폼 나가기';
    default: return input.type;
  }
}

/** 말 하나의 분석 — 미리보기의 의도 테스트와 같은 나누기에 낱말 · 말 모양을 더한다. 휴대폰 번호 같은 가리는 엔터티 값은 가린다 */
async function analyze(bot: Bot, text: string, knowledge: Knowledge): Promise<TurnNlu> {
  const [r] = await classifyTexts(bot, [text], knowledge);
  const masked = new Set(extractEntities(text, bot.entities).filter((g) => isMasked(g.entity)).map((g) => g.value));
  const best = r.candidates[0];
  const below = !best || best.band !== 'ok';
  return {
    tokens: tokens(text, bot.entities),
    pattern: intentShape(text, bot.entities),
    entities: r.entities.map((e) => (masked.has(e.value) ? { ...e, value: maskValue(e.value) } : { ...e, name: e.name || entityName(bot.entities, e.entity) })),
    intents: r.candidates,
    result: { kind: r.kind, label: r.label, conf: r.conf, ...(r.intent ? { intent: r.intent } : {}), ...(r.band ? { band: r.band } : {}), ...(r.flowId ? { flowId: r.flowId } : {}), ...(r.near ? { near: r.near } : {}) },
    belowThreshold: r.kind !== 'handoff' && below,
    ...(r.kind !== 'handoff' && below && (best?.intent || r.near) ? { suggestIntent: best?.intent || r.near } : {}),
  };
}

/** 한 턴의 분석 — traceFrom 은 이 턴을 시작할 때의 실행 기록 길이. 지나간 노드는 엔진에서 꺼내며 비운다 */
export async function turnOf(bot: Bot, s: Session, input: Input | null, knowledge: Knowledge, traceFrom: number): Promise<Turn> {
  const names = new Map(bot.flows.map((f) => [f.id, f.name]));
  const path = takeWalked(s).map((w): TurnStep => ({ ...w, flowName: names.get(w.flow) ?? w.flow }));
  return {
    input: input ? { type: input.type, text: inputText(input) } : null,
    nlu: input?.type === 'text' ? await analyze(bot, input.text, knowledge) : null,
    path,
    flows: [...new Set(path.map((w) => w.flow))],
    trace: s.trace.slice(traceFrom),
  };
}

/** 변수를 저장 변수와 시스템 값으로 나눈다 */
export function contextOf(s: Session, bot: Bot): TestContext {
  const saved: Record<string, unknown> = {}, system: TestContext['system'] = [];
  // 마지막 발화의 가림 엔터티 값은 표에서만 가린다
  for (const [key, value] of Object.entries(shownVars(s.vars, bot.entities))) {
    if (!key.startsWith('sys_')) { saved[key] = value; continue; }
    const known = SYSTEM_VALUES[key];
    system.push({ key, label: known?.label ?? key, value, when: known?.when ?? '봇이 정하는 값입니다' });
  }
  return { saved, system, note: SYSTEM_NOTE };
}
