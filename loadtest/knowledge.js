// 묶음 2 · 3 — 지식 질문: 시작 → 지식 문서가 다루는 질문 하나(평가 세트에서 돌아가며).
// 같은 스크립트를 실행 서비스 설정만 바꿔 두 번 쓴다:
//   검색만  : LLM_PROVIDER=extractive(문서 조각을 그대로 옮김) — 검색 · 답 고르기의 서버 시간
//   모델 답 : LLM_PROVIDER=ollama — 언어 모델이 답을 만드는 시간까지
import { check } from 'k6';
import { startSession, send, thresholdsFor, summaryTrendStats } from './lib.js';
export { handleSummary } from './lib.js';

const set = JSON.parse(open('../test/fixtures/knowledge-eval.json'));
// 답이 있어야 하는 질문만(문서 밖 · 지시 주입은 뺀다)
const questions = set.items.filter((i) => Array.isArray(i.expect) && i.expect.length > 0).map((i) => i.q);

const iterations = Number(__ENV.ITERATIONS || 0);
export const options = {
  scenarios: {
    ask: iterations > 0
      ? { executor: 'shared-iterations', vus: Number(__ENV.VUS || 1), iterations, maxDuration: __ENV.DURATION || '10m' }
      : { executor: 'constant-vus', vus: Number(__ENV.VUS || 20), duration: __ENV.DURATION || '30s' },
  },
  thresholds: thresholdsFor(['start', 'ask']),
  summaryTrendStats,
};

export default function () {
  const id = startSession();
  const q = questions[(__VU * 7 + __ITER) % questions.length];
  const r = send(id, { type: 'text', text: q }, 'ask');
  check(r, { '근거가 붙은 답': (res) => (res.json('messages') || []).some((m) => m.type === 'bot' && m.source) });
}
