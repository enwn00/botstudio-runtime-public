// 묶음 1 — 시나리오 턴: 언어 모델 · 임베딩 없이 흐름만 도는 대화.
// 한 바퀴 = 시작 → 「지점 둘러보고 싶어요」(낱말 인텐트) → 목록에서 첫 지점 고르기 → 「괜찮아요」 고르기(대화 끝)
import { check } from 'k6';
import { startSession, send, thresholdsFor, summaryTrendStats } from './lib.js';
export { handleSummary } from './lib.js';

export const options = {
  scenarios: { turns: { executor: 'constant-vus', vus: Number(__ENV.VUS || 20), duration: __ENV.DURATION || '30s' } },
  thresholds: thresholdsFor(['start', 'intent', 'pick', 'choice']),
  summaryTrendStats,
};

export default function () {
  const id = startSession();
  const a = send(id, { type: 'text', text: '지점 둘러보고 싶어요' }, 'intent');
  check(a, { '목록이 나옴': (r) => r.json('wait.type') === 'list' });
  const b = send(id, { type: 'pick', index: 0 }, 'pick');
  check(b, { '예약 물음이 나옴': (r) => r.json('wait.type') === 'choice' });
  const c = send(id, { type: 'choice', label: '괜찮아요' }, 'choice');
  check(c, { '대화가 끝남': (r) => r.json('ended') === true });
}
