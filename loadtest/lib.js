// k6 부하 시험 공용 함수 — 대화 API(/v1)를 챗봇 화면과 같은 순서로 부른다.
// k6 는 Node 가 아니라 자체 JS 엔진(goja)에서 돈다. 그래서 이 폴더는 TypeScript · npm 패키지를 쓰지 않는다.
import http from 'k6/http';
import { check, fail } from 'k6';

export const BASE = __ENV.BASE_URL || 'http://localhost:8390';
export const BOT = __ENV.BOT_ID || 'b1';

const JSON_HEADERS = { 'content-type': 'application/json' };

/** 대화 시작 — 세션 id 를 돌려준다 */
export function startSession() {
  const res = http.post(`${BASE}/v1/bots/${BOT}/sessions`, null, { tags: { ep: 'start' } });
  if (!check(res, { 'start 201': (r) => r.status === 201 })) fail(`대화 시작 실패: ${res.status}`);
  return res.json('sessionId');
}

/** 입력 한 번 — ep 태그로 묶음마다 따로 센다 */
export function send(sessionId, input, ep) {
  const res = http.post(`${BASE}/v1/sessions/${sessionId}/input`, JSON.stringify(input), { headers: JSON_HEADERS, tags: { ep, name: '/v1/sessions/:id/input' }, timeout: '60s' });
  check(res, { [`${ep} 200`]: (r) => r.status === 200 });
  return res;
}

/** 걸린 시간 · 실패율 요약에 보일 칸 — 태그별 하위 지표를 만들려고 넉넉한 기준을 건다(판정용이 아님) */
export function thresholdsFor(eps) {
  const t = { http_req_failed: ['rate<0.01'] };
  for (const ep of eps) {
    t[`http_req_duration{ep:${ep}}`] = ['p(95)<60000'];
    t[`http_reqs{ep:${ep}}`] = ['count>0'];
    t[`http_req_failed{ep:${ep}}`] = ['rate<1'];
  }
  return t;
}

export const summaryTrendStats = ['avg', 'med', 'p(95)', 'max'];

const rate = (v) => (v < 1 ? v.toFixed(2) : v.toFixed(1));
const ms = (v) => (v === undefined ? '-' : v >= 1000 ? `${(v / 1000).toFixed(2)}s` : `${v.toFixed(1)}ms`);

/** 요약을 표 한 장으로 — 호출 종류마다 횟수 · 초당 · 중앙값 · p95 · 최대 · 실패율 */
export function summaryTable(data) {
  const m = data.metrics;
  const seconds = data.state.testRunDurationMs / 1000;
  const eps = Object.keys(m).filter((k) => k.startsWith('http_req_duration{ep:')).map((k) => k.slice('http_req_duration{ep:'.length, -1));
  const rows = ['| 호출 | 횟수 | 초당 | 중앙값 | p95 | 최대 | 실패율 |', '|---|---:|---:|---:|---:|---:|---:|'];
  for (const ep of eps) {
    const d = m[`http_req_duration{ep:${ep}}`].values;
    const n = m[`http_reqs{ep:${ep}}`].values.count;
    const f = m[`http_req_failed{ep:${ep}}`].values.rate;
    rows.push(`| ${ep} | ${n} | ${rate(n / seconds)} | ${ms(d.med)} | ${ms(d['p(95)'])} | ${ms(d.max)} | ${(f * 100).toFixed(2)}% |`);
  }
  const all = m.http_req_duration.values;
  rows.push(`| (전체) | ${m.http_reqs.values.count} | ${rate(m.http_reqs.values.rate)} | ${ms(all.med)} | ${ms(all['p(95)'])} | ${ms(all.max)} | ${(m.http_req_failed.values.rate * 100).toFixed(2)}% |`);
  const it = m.iterations ? m.iterations.values : { count: 0, rate: 0 };
  const ok = m.checks ? (m.checks.values.rate * 100).toFixed(2) : '-';
  return `${rows.join('\n')}\n\n대화 ${it.count}번(초당 ${rate(it.rate)}) · 확인 통과 ${ok}% · ${seconds.toFixed(0)}초\n`;
}

export function handleSummary(data) {
  const text = summaryTable(data);
  const out = { stdout: text };
  if (__ENV.SUMMARY_JSON) out[__ENV.SUMMARY_JSON] = JSON.stringify(data.metrics, null, 1);
  return out;
}
