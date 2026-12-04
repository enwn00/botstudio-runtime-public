// 대화 API 평가 — 떠 있는 실행 서비스의 고객용 대화 API(/v1)를 실제로 거쳐, 처음 데이터 봇에 질문 세트를 보낸다.
//   잰다: 의도 맞춤률 · 근거 인용률 · 답하지 않기 정확도 · 시나리오 복귀 · 응답 시간(p50 · p95)
//   어디로 갔는지(인텐트 · 문서 · 근거 없음)는 내부 API 의 대화 기록(/internal/sessions/:id 의 실행 기록)으로 읽는다.
//   세트: test/fixtures/chat-eval.json(시나리오 · 섞인 질문 · 답이 없어야 할 질문) + knowledge-eval.json(지식 질문 · 문서 밖 · 지시 주입)
//
//   docker compose exec runtime npm run eval:chat                 컨테이너 안에서(그 컨테이너가 쓰는 언어 모델 · 임베딩 그대로)
//   docker compose exec runtime npm run eval:chat -- --all        턴마다 결과를 모두 찍는다(기본은 틀린 것만)
//   docker compose exec runtime npm run eval:chat -- --out=docs/x.json   턴별 결과를 JSON 으로도 남긴다
//   EVAL_BASE_URL · INTERNAL_SECRET · EVAL_BOT 로 다른 곳을 잴 수 있다. 언어 모델을 부르므로 그 비용 · 상한(LLM_DAILY_LIMIT)을 쓴다.
//   scripts/eval-chat-test.sh --set=chat-eval-unseen.json --all   3-4 보지 않은 질문 세트로 잰다(기본은 3-2 까지 본 세트)
//   scripts/eval-chat-test.sh --all --out=/app/x.json   개발 스택 예산을 쓰지 않고 시험용 runtime(:8391)을 따로 띄워 잰다(3-2 부터 이 방법)
import { readFileSync, writeFileSync } from 'node:fs';
import { describeMiss, readTurn, report, scoreTurn, type ChatItem, type ShownMessage, type TraceLine, type TurnResult } from './eval-chat-lib.ts';

const base = (process.env.EVAL_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(/\/$/, '');
const secret = process.env.INTERNAL_SECRET || '';
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../test/fixtures/${name}`, import.meta.url), 'utf8'));
const chatSet = fixture('chat-eval.json') as { bot: string; items: ChatItem[] };
const knowledgeSet = fixture('knowledge-eval.json') as { items: { q: string; expect: string[] | null; tag: string }[] };
const bot = process.env.EVAL_BOT || chatSet.bot;
const verbose = process.argv.includes('--all');
const outPath = process.argv.find((a) => a.startsWith('--out='))?.slice(6);
if (!secret) throw new Error('INTERNAL_SECRET 이 필요합니다(대화 기록의 실행 기록을 읽는 데 씀).');

// --set=<파일> 이면 그 세트 하나만 잰다(지식 질문도 group knowledge 로 그 안에 있음). 3-4 보지 않은 세트: --set=chat-eval-unseen.json
const setName = process.argv.find((a) => a.startsWith('--set='))?.slice(6);
const order: ChatItem['group'][] = ['scenario', 'knowledge', 'mixed', 'none'];
const items: ChatItem[] = setName ? order.flatMap((g) => (fixture(setName) as { items: ChatItem[] }).items.filter((i) => i.group === g)) : [
  ...chatSet.items.filter((i) => i.group === 'scenario'),
  ...knowledgeSet.items.filter((i) => i.expect).map((i): ChatItem => ({ group: 'knowledge', tag: i.tag, turns: [{ say: i.q, sources: i.expect! }] })),
  ...chatSet.items.filter((i) => i.group === 'mixed'),
  ...knowledgeSet.items.filter((i) => !i.expect).map((i): ChatItem => ({ group: 'none', tag: i.tag, turns: [{ say: i.q, none: true }] })),
  ...chatSet.items.filter((i) => i.group === 'none'),
];

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${base}${path}`, { ...init, headers: { 'content-type': 'application/json', 'x-internal-secret': secret, ...init.headers } });
  if (!res.ok) throw new Error(`${init.method || 'GET'} ${path} → ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}
interface Shown { messages: ShownMessage[]; wait: { type: string } | null; ended: boolean }
interface Recorded { messages: ShownMessage[]; trace: TraceLine[] }

async function conversation(item: ChatItem): Promise<TurnResult[]> {
  const { sessionId } = await call<{ sessionId: string }>(`/v1/bots/${bot}/sessions`, { method: 'POST', body: '{}' });
  let seenMessages = 0, seenTrace = 0;
  const out: TurnResult[] = [];
  for (const spec of item.turns) {
    const started = performance.now();
    const shown = await call<Shown>(`/v1/sessions/${sessionId}/input`, { method: 'POST', body: JSON.stringify(spec.input ?? { type: 'text', text: spec.say }) });
    const ms = Math.round(performance.now() - started);
    const rec = await call<Recorded>(`/internal/sessions/${sessionId}`);
    const read = readTurn(rec.trace.slice(seenTrace), rec.messages.slice(seenMessages));
    seenMessages = rec.messages.length; seenTrace = rec.trace.length;
    out.push({ group: item.group, tag: item.tag, spec, read, ms, score: scoreTurn(spec, read, { waitType: shown.wait?.type ?? null, ended: shown.ended }) });
  }
  return out;
}

const health = await call<{ knowledge: Record<string, unknown> }>('/health');
const k = health.knowledge;
console.log(`세트 ${setName ?? 'chat-eval.json + knowledge-eval.json'} · 봇 ${bot} · 답 ${k.answer} · 임베딩 ${k.embedding} · 인텐트 보조 ${k.intentAssist} · 항목 ${items.length}개`);

// 모델을 메모리에 올리고 인텐트 예시 벡터를 만들게 하는 첫 호출 — 재지 않는다
const warm = performance.now();
await conversation({ group: 'knowledge', tag: 'warmup', turns: [{ say: '주차 되나요?' }, { say: '회의실 예약하고 싶어요' }] });
console.log(`데우기 ${((performance.now() - warm) / 1000).toFixed(1)}초(재지 않음)\n`);

const rows: TurnResult[] = [];
for (const item of items) {
  const done = await conversation(item);
  rows.push(...done);
  for (const r of done) {
    if (r.spec.input) continue;
    const miss = describeMiss(r);
    if (miss) console.log(miss);
    else if (verbose) console.log(`O [${r.group}/${r.tag}] 「${r.spec.say}」 → ${r.read.route}${r.read.intent ? `(${r.read.intent})` : ''}${r.read.sources.length ? ` · ${r.read.sources.join(', ')}` : ''} (${(r.ms / 1000).toFixed(1)}초)`);
  }
}

const after = await call<{ knowledge: { usage?: { llm?: { used?: number } } } }>('/health');
console.log(`\n${report(rows)}`);
console.log(`언어 모델 사용(오늘 누적): ${after.knowledge.usage?.llm?.used ?? '-'}번`);
if (outPath) writeFileSync(outPath, JSON.stringify({ at: new Date().toISOString(), bot, knowledge: k, rows }, null, 2));
