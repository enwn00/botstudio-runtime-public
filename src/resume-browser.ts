// CH-1 대화 이어 보기 — 봇이 「이 브라우저에서 이어 보기」(skin.resume.scope = 'browser')일 때의 브라우저 토큰과 다시 인증.
// 탭 토큰(resumeToken, 같은 탭 새로 고침)은 그대로 두고, 브라우저 토큰(browserToken, localStorage)으로 올 때만 여기 규칙을 더 본다.
// 토큰 · 번호 · 인증번호 원문은 대화 상태 · 실행 기록에 두지 않는다(HMAC · 대조 값 · 가린 번호만).
import { CODE_DELIVERY, CODE_MAX_SENDS, IDV_TTL_MS, browserMatches, codeKey, codeMatches, idvKey, idvUrlToken, newCode, newIdvTx, newResumeToken, resumeKey, resumeMatches } from './engine/context.ts';
import { VERIFY_DEFAULTS } from './engine/form.ts';
import type { Session } from './engine/engine.ts';

export interface ResumeSetting { scope: 'tab' | 'browser'; hours: number }
/** 이어 보기 시간 N 의 범위와 기본값(관리자 설정 skin.resume.hours) */
export const RESUME_HOURS = { min: 1, max: 24, default: 2 } as const;
/** 브라우저 토큰으로 이어 받은 탭마다 주는 탭 토큰 — 이만큼만 들고 오래된 것부터 버린다 */
export const RESUME_TABS_MAX = 8;
/** 다시 인증의 규칙 — 입력 폼 휴대폰 인증(ENG-20)의 기본값과 같다 */
export const REAUTH = { tries: VERIFY_DEFAULTS.tries, ttlMin: VERIFY_DEFAULTS.ttlMin, resendSec: VERIFY_DEFAULTS.resendSec, sends: CODE_MAX_SENDS } as const;

/** 릴리스 스킨의 이어 보기 설정. 값이 없거나 모양이 틀리면 「탭마다 새 대화」 */
export function resumeSettingOf(skin: Record<string, unknown> | undefined): ResumeSetting {
  const r = skin?.resume as { scope?: unknown; hours?: unknown } | undefined;
  if (!r || typeof r !== 'object' || r.scope !== 'browser') return { scope: 'tab', hours: RESUME_HOURS.default };
  const h = r.hours;
  return { scope: 'browser', hours: Number.isInteger(h) && (h as number) >= RESUME_HOURS.min && (h as number) <= RESUME_HOURS.max ? h as number : RESUME_HOURS.default };
}

/** 브라우저로 이어 볼 수 있는 시간(ms) — 봇의 N시간과 서버 이어 받기 상한(SESSION_IDLE_HOURS, 꺼지면 24) 가운데 짧은 것 */
export const browserWindowMs = (setting: ResumeSetting, capHours: number): number => Math.min(setting.hours, capHours) * 3_600_000;

/** 화면이 localStorage 에 둘 만료 시각(ISO) — 마지막 입력 + 이어 볼 수 있는 시간 */
export const browserUntil = (state: Session, setting: ResumeSetting, capHours: number): string => new Date((state.inputAt ?? Date.now()) + browserWindowMs(setting, capHours)).toISOString();

/**
 * 끝난 대화 — 상담사로 넘김 · 닫힘(시나리오를 끝까지 마침, 화면의 closed 와 같은 판정). 브라우저 토큰으로 이어 보지 않는다.
 * 문서 답이나 「잘 이해하지 못했어요」처럼 한 번 답하고 기다리는 것이 없는 대화(ended 이지만 닫히지 않음)는 끝난 대화가 아니다 —
 * 고객이 이어서 물을 수 있으므로 N시간 안이면 이어 본다(2026-12-09 결정, QA 흠 1)
 */
export const finished = (state: Session, handedOff: boolean): boolean => handedOff || (state.ended && state.endedIn !== '폴백');

/**
 * 브라우저 토큰 확인(API-08 ①~④). 고객 식별값(⑤)은 서명 비밀을 아는 app 쪽이 본다.
 * updatedAt 은 저장소의 마지막 저장 시각 — inputAt 이 없는 옛 대화의 대신 값
 */
export function browserOpen(state: Session, token: string, setting: ResumeSetting | null, capHours: number, updatedAt: number, handedOff: boolean, now = Date.now()): boolean {
  if (!browserMatches(token, state.resumeB)) return false;
  if (!setting || setting.scope !== 'browser') return false;
  if (now - (state.inputAt ?? updatedAt) > browserWindowMs(setting, capHours)) return false;
  return !finished(state, handedOff);
}

/** 탭 토큰 확인 — 처음 탭의 토큰(resume) 또는 브라우저로 이어 받은 탭에 준 토큰(resumeTabs) */
export const tabMatches = (token: string, state: Session): boolean => resumeMatches(token, state.resume) || (state.resumeTabs ?? []).some((k) => resumeMatches(token, k));

/** 브라우저로 이어 받은 탭에 새 탭 토큰을 준다 — 원문은 돌려주기만 하고 상태에는 HMAC 만 */
export function addTabToken(state: Session): string {
  const token = newResumeToken();
  state.resumeTabs = [...(state.resumeTabs ?? []), resumeKey(token)].slice(-RESUME_TABS_MAX);
  return token;
}

/** 이 브라우저 이어 보기를 끊는다(API-12 · 다시 인증 실패) — 대화 자체는 그대로 */
export function dropBrowser(state: Session) {
  delete state.resumeB;
  delete state.reauth;
}

const trace = (state: Session, text: string) => { state.trace.push({ kind: '다시 인증', text }); };

export type ReauthAnswer =
  | { ok: true }
  | { ok: false; status: 409 | 410 | 422; error: string; left?: number };

/** 휴대폰 다시 인증 — 처음 인증한 번호(대조 값)로 새 인증번호를 만든다. 고객은 번호를 다시 치지 않는다 */
export function reauthSend(state: Session, now = Date.now()): ReauthAnswer {
  const v = state.verified!;
  if (v.kind !== 'phone' || !v.to) return { ok: false, status: 409, error: '휴대폰 인증을 한 대화가 아니에요.' };
  const before = state.reauth ?? { tries: 0 };
  if ((before.sends ?? 0) >= REAUTH.sends) return { ok: false, status: 422, error: `인증번호는 ${REAUTH.sends}번까지 받을 수 있어요. 새 대화를 시작해 주세요.` };
  const wait = Math.ceil(((before.at ?? 0) + REAUTH.resendSec * 1000 - now) / 1000);
  if (before.sends && wait > 0) return { ok: false, status: 422, error: `${wait}초 뒤에 다시 받을 수 있어요.` };
  const code = newCode();
  state.reauth = { tries: before.tries, sends: (before.sends ?? 0) + 1, code: codeKey(v.to, code), at: now, until: now + REAUTH.ttlMin * 60_000, ...(CODE_DELIVERY === 'screen' ? { shown: code } : {}) };
  return { ok: true };
}

/** 휴대폰 다시 인증 — 받은 인증번호 확인. 정한 횟수만큼 틀리면 브라우저 토큰을 지운다(410) */
export function reauthCheck(state: Session, code: string, now = Date.now()): ReauthAnswer {
  const v = state.verified!, r = state.reauth;
  if (v.kind !== 'phone' || !v.to) return { ok: false, status: 409, error: '휴대폰 인증을 한 대화가 아니에요.' };
  if (!r?.code || !r.until) return { ok: false, status: 422, error: '인증번호를 먼저 받아 주세요.' };
  if (r.until < now) { delete r.code; delete r.shown; delete r.until; return { ok: false, status: 422, error: '인증번호가 만료됐어요. 다시 받아 주세요.' }; }
  if (codeMatches(v.to, code.trim(), r.code)) return passed(state);
  return missed(state);
}

/** 흉내 본인인증 다시 하기 — 새 거래를 연다(앞 거래는 버림). 창 주소 값의 원문은 두지 않는다 */
export function reauthIdvStart(state: Session, now = Date.now()): { ok: true; tx: string } | { ok: false; status: 409; error: string } {
  if (state.verified!.kind !== 'idv') return { ok: false, status: 409, error: '본인인증을 한 대화가 아니에요.' };
  const tx = newIdvTx(), before = state.reauth ?? { tries: 0 };
  state.reauth = { tries: before.tries, idv: { state: 'open', tx, token: idvKey(idvUrlToken(tx)), at: now, starts: (before.idv?.starts ?? 0) + 1 } };
  return { ok: true, tx };
}

/**
 * 흉내 본인인증 다시 하기 — 창의 결과 보기. done 이면 통과, fail(다른 사람 · 실패)이면 한 번 틀린 것으로 센다.
 * 창을 그냥 닫음(closed) · 10분 지남은 횟수를 세지 않는다
 */
export function reauthIdvStatus(state: Session, closed: boolean, now = Date.now()): ReauthAnswer | { ok: false; status: 200; state: 'open' | 'cancel' | 'expired'; tx?: string } {
  const e = state.reauth?.idv;
  if (state.verified!.kind !== 'idv' || !e) return { ok: false, status: 409, error: '본인인증을 먼저 시작해 주세요.' };
  if (e.state === 'open' && now - (e.at ?? 0) >= IDV_TTL_MS) e.state = 'expired';
  if (e.state === 'open' && closed) e.state = 'cancel';
  if (e.state === 'done') return passed(state);
  if (e.state === 'fail') { delete state.reauth!.idv; return missed(state); }
  return { ok: false, status: 200, state: e.state as 'open' | 'cancel' | 'expired', ...(e.state === 'open' ? { tx: e.tx } : {}) };
}

function passed(state: Session): ReauthAnswer {
  delete state.reauth;
  trace(state, '성공');
  return { ok: true };
}

function missed(state: Session): ReauthAnswer {
  const r = state.reauth!;
  r.tries += 1;
  if (r.tries >= REAUTH.tries) {
    dropBrowser(state);
    trace(state, '실패');
    return { ok: false, status: 410, error: '인증하지 못해 이어 볼 수 없어요. 새 대화를 시작해 주세요.', left: 0 };
  }
  const left = REAUTH.tries - r.tries;
  return { ok: false, status: 422, error: state.verified!.kind === 'phone' ? `인증번호가 맞지 않아요. ${left}번 더 시도할 수 있어요.` : `본인인증을 하지 못했어요. ${left}번 더 시도할 수 있어요.`, left };
}
