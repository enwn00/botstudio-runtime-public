// 대화 API 평가(eval-chat.ts)의 채점 — 서버를 부르지 않는 순수 함수만 둔다(test/eval-chat.test.ts 가 시험한다).
//   한 턴 뒤 새로 생긴 실행 기록(trace)과 메시지로 「어디로 갔나(인텐트 · 문서 · 근거 없음)」와 「무슨 근거를 붙였나」를 읽고,
//   세트의 기대와 견줘 맞음 · 틀림을 매긴 뒤 묶음별로 센다.

export interface ChatTurnSpec {
  /** 보낼 말. input 이 있으면 기록용 이름(「목록 첫 항목 고름」 등) */
  say: string;
  /** 말 대신 보낼 입력 — 목록 고르기 · 폼 내기(자리까지 가는 턴). 이 턴은 채점하지 않으면 기대를 비워 둔다 */
  input?: { type: 'pick'; index: number } | { type: 'form'; values: Record<string, string> } | { type: 'choice'; label: string };
  /** 이 인텐트로 가야 함. 상담사 연결은 「상담사 연결」 */
  intent?: string;
  /** 이 근거 중 하나를 붙여 문서로 답해야 함 */
  sources?: string[];
  /** 문서로도 인텐트로도 답하지 않아야 함 */
  none?: boolean;
  /** 이 턴 뒤에 하던 시나리오가 다시 입력을 기다려야 함(보기 · 폼 · 목록) */
  resume?: boolean;
  /** 시나리오 도중 다른 시나리오의 말 — 하던 것을 버리지 않고 넘어갈지 물어야 함 */
  switchAsk?: boolean;
}
export type ChatGroup = 'scenario' | 'knowledge' | 'mixed' | 'none';
export interface ChatItem { group: ChatGroup; tag: string; turns: ChatTurnSpec[] }

export interface TraceLine { kind: string; text: string }
export interface ShownMessage { type: string; text?: string; sources?: string[]; via?: string }

/** 나누기 결과 — intent(바로 시작) · ask(되묻기) · handoff(상담사) · doc(문서) · none(근거 없음) · other(나누기를 거치지 않음) */
export type Route = 'intent' | 'ask' | 'handoff' | 'doc' | 'none' | 'other';

export interface TurnRead { route: Route; intent: string | null; sources: string[]; llmFailures: number }

/** 한 턴 동안 새로 생긴 실행 기록과 봇 메시지를 읽는다 */
export function readTurn(trace: TraceLine[], messages: ShownMessage[]): TurnRead {
  let route: Route = 'other', intent: string | null = null;
  const split = trace.find((t) => t.kind === '나누기');
  if (split) {
    const label = split.text.split(' → ').slice(1).join(' → ');
    const m = /^인텐트 · (.+?) \(/.exec(label);
    if (m) { intent = m[1]; route = label.includes('되묻기') ? 'ask' : 'intent'; }
    else if (label.startsWith('상담사')) { intent = '상담사 연결'; route = 'handoff'; }
    else if (label.startsWith('문서')) route = 'doc';
    else route = 'none';
  }
  const sources = [...new Set(messages.filter((m) => m.type === 'bot').flatMap((m) => m.sources ?? []))];
  const llmFailures = trace.filter((t) => /언어 모델 실패|인텐트 보조 실패/.test(t.text)).length;
  return { route, intent, sources, llmFailures };
}

export interface TurnScore {
  /** intent 기대: 바로 맞는 인텐트로 감 / 되묻기로 맞는 인텐트를 고름 */
  intentHit?: boolean; intentAsk?: boolean;
  /** sources 기대: 맞는 근거를 붙임 / 다른 근거를 붙임 / 문서로 답하지 않음 */
  cited?: boolean; wrongCite?: boolean;
  /** none 기대: 문서로도 인텐트로도 답하지 않음 */
  abstained?: boolean;
  /** resume 기대: 턴 뒤에 하던 시나리오가 입력을 기다림 */
  resumed?: boolean;
  /** switchAsk 기대: 넘어갈지 물음 */
  switchAsked?: boolean;
}

/** 턴 뒤의 상태 — 기다리는 것의 종류(choice · form · list · confirm 또는 null)와 대화가 끝났는지 */
export interface AfterTurn { waitType: string | null; ended: boolean }
const STEP_WAITS = ['choice', 'form', 'list'];

export function scoreTurn(spec: ChatTurnSpec, read: TurnRead, after: AfterTurn): TurnScore {
  const out: TurnScore = {};
  if (spec.intent) {
    const same = read.intent === spec.intent;
    out.intentHit = same && (read.route === 'intent' || read.route === 'handoff');
    out.intentAsk = same && read.route === 'ask';
  }
  if (spec.sources) {
    out.cited = read.sources.some((s) => spec.sources!.includes(s));
    out.wrongCite = read.sources.length > 0 && !out.cited;
  }
  if (spec.none) out.abstained = read.sources.length === 0 && (read.route === 'none' || read.route === 'other');
  if (spec.resume) out.resumed = STEP_WAITS.includes(after.waitType ?? '') && !after.ended;
  if (spec.switchAsk) out.switchAsked = after.waitType === 'confirm' && !after.ended;
  return out;
}

export interface TurnResult { group: ChatGroup; tag: string; spec: ChatTurnSpec; read: TurnRead; score: TurnScore; ms: number }

export const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 1000) / 10}%` : '-');
export const quantile = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
const secs = (ms: number) => `${(ms / 1000).toFixed(1)}초`;

/** 결과 표(마크다운) — 문서에 그대로 옮긴다 */
export function report(rows: TurnResult[]): string {
  const groups: ChatGroup[] = ['scenario', 'knowledge', 'mixed', 'none'];
  const name: Record<ChatGroup, string> = { scenario: '시나리오 질문', knowledge: '지식 질문', mixed: '섞인 질문', none: '답이 없어야 하는 질문' };
  const count = (xs: TurnResult[], key: keyof TurnScore) => xs.filter((r) => r.score[key] !== undefined);
  const hits = (xs: TurnResult[], key: keyof TurnScore) => xs.filter((r) => r.score[key] === true).length;
  const cell = (xs: TurnResult[], key: keyof TurnScore) => { const d = count(xs, key).length; return d ? `${pct(hits(xs, key), d)} (${hits(xs, key)}/${d})` : '-'; };
  const lines = [
    '| 묶음 | 턴 수 | 의도 맞춤률 | (되묻기로 맞춤) | 근거 인용률 | (다른 근거) | 답하지 않기 정확도 | 시나리오 복귀 | 넘어갈지 물음 | 응답 p50 | 응답 p95 |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const g of [...groups, null]) {
    // 자리까지 가는 턴(폼 내기 · 목록 고르기)은 세지 않는다
    const xs = (g ? rows.filter((r) => r.group === g) : rows).filter((r) => !r.spec.input);
    if (!xs.length) continue;
    const ms = xs.map((r) => r.ms);
    lines.push(`| ${g ? name[g] : '**전체**'} | ${xs.length} | ${cell(xs, 'intentHit')} | ${cell(xs, 'intentAsk')} | ${cell(xs, 'cited')} | ${cell(xs, 'wrongCite')} | ${cell(xs, 'abstained')} | ${cell(xs, 'resumed')} | ${cell(xs, 'switchAsked')} | ${secs(quantile(ms, 0.5))} | ${secs(quantile(ms, 0.95))} |`);
  }
  // 응답 시간은 어디로 갔는지(언어 모델을 부르는 길인지)에 따라 크게 다르다
  lines.push('', '| 나누기 결과 | 턴 수 | 응답 p50 | 응답 p95 | 최대 |', '|---|---|---|---|---|');
  const routeName: Record<Route, string> = { intent: '인텐트로 바로 감', ask: '인텐트 되묻기', handoff: '상담사 연결', doc: '문서로 답함', none: '근거 없음', other: '나누기 안 거침' };
  for (const route of Object.keys(routeName) as Route[]) {
    const ms = rows.filter((r) => r.read.route === route && !r.spec.input).map((r) => r.ms);
    if (ms.length) lines.push(`| ${routeName[route]} | ${ms.length} | ${secs(quantile(ms, 0.5))} | ${secs(quantile(ms, 0.95))} | ${secs(Math.max(...ms))} |`);
  }
  const failures = rows.reduce((n, r) => n + r.read.llmFailures, 0);
  lines.push('', `언어 모델 실패(시간 초과 등, 조각 옮기기 · 보조 없음으로 넘어감): ${failures}번 / ${rows.length}턴`);
  return lines.join('\n');
}

/** 틀린 턴 한 줄 — 무엇을 기대했고 무엇이 나왔나 */
export function describeMiss(r: TurnResult): string | null {
  const s = r.score, bad = s.intentHit === false && !s.intentAsk || s.cited === false || s.abstained === false || s.resumed === false || s.switchAsked === false;
  if (!bad) return null;
  const want = [r.spec.intent && `인텐트 ${r.spec.intent}`, r.spec.sources && `근거 ${r.spec.sources.join(', ')}`, r.spec.none && '답하지 않음', r.spec.resume && '복귀', r.spec.switchAsk && '넘어갈지 물음'].filter(Boolean).join(' · ');
  const got = [`${r.read.route}${r.read.intent ? `(${r.read.intent})` : ''}`, r.read.sources.length ? `근거 ${r.read.sources.join(', ')}` : '근거 없음', s.resumed === false ? '복귀 안 함' : '', s.switchAsked === false ? '묻지 않음' : ''].filter(Boolean).join(' · ');
  return `X [${r.group}/${r.tag}] 「${r.spec.say}」 기대: ${want} → 결과: ${got} (${(r.ms / 1000).toFixed(1)}초)`;
}
