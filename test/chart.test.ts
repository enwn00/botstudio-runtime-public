// 차트 노드(4-12) — 도구가 담은 목록 변수에서 가로축 · 숫자 칸을 골라 데이터로 보낸다(HTML 없음). 못 읽은 값은 빈 점, 모두 못 읽으면 「불러오지 못함」,
// 0건이면 「0건」, 휴대폰 · 사업자번호 꼴 가로축은 가리고, 대화의 그린 결과 상한을 넘기면 옛 차트는 요약만 남긴다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chartCfgErrors, chartLabel, chartNumber, chartPublishErrors, chartSpec, drawChart } from '../src/engine/chart.ts';
import { SESSION_RICH_BUDGET, compactRich, newSession } from '../src/engine/engine.ts';
import { portsOf } from '../src/engine/catalog.ts';
import { setSampleNow } from '../src/fetch/sample-api.ts';
import type { ViewMessage } from '../src/conversation.ts';
import type { GNode } from '../src/engine/types.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { fixture, serve, talk } from './helpers.ts';

after(() => setSampleNow(() => new Date()));
const T = '「주문 차트」';
const CFG = { source: 'daily_orders', kind: 'line', x: 'day', series: [{ field: 'orders', label: '주문 수' }, { field: 'cancels', label: '취소 수', color: 'red' }], unit: '건', title: '최근 7일 주문', desc: '', max: 31 };

test('값 읽기 — 숫자 꼴은 1234 · 1,234 · -3.5 만, 가로축의 휴대폰 · 사업자번호 꼴은 가린다', () => {
  assert.deepEqual(['1234', '1,234', '-3.5', ' 12 ', 7, '1,23', '12a', '', null, NaN, '1e3'].map(chartNumber), [1234, 1234, -3.5, 12, 7, null, null, null, null, null, null]);
  assert.equal(chartLabel('01012345678'), '010-****-5678');
  assert.equal(chartLabel('사업자 123-45-67890'), '사업자 123-45-*****');
  assert.equal(chartLabel('12/5'), '12/5');
});

test('저장 검사 · 공개 검사 — 상한, 모양, 색, 겹친 칸 · 원본 · 가로축 · 계열 없음', () => {
  assert.deepEqual(chartCfgErrors(CFG, T), []);
  assert.deepEqual(chartPublishErrors(CFG, T), []);
  assert.deepEqual(chartPublishErrors({}, T), [`${T}: 원본 목록 변수를 골라 주세요`, `${T}: 가로축 칸을 골라 주세요`, `${T}: 계열(세로축 숫자 칸)을 하나 이상 넣어 주세요`]);
  const four = [1, 2, 3, 4].map((i) => ({ field: `v${i}`, label: `값${i}` }));
  assert.deepEqual(chartCfgErrors({ ...CFG, kind: 'pie', series: four, max: 61, unit: '원원원원원원원원원원원' }, T), [
    `${T}: 차트 모양은 「선」 · 「막대」 중 하나여야 합니다`, `${T}: 계열은 3개까지입니다`, `${T}: 단위는 10자까지입니다`, `${T}: 그릴 점 수는 1~60입니다`,
  ]);
  assert.deepEqual(chartCfgErrors({ ...CFG, series: [{ field: 'orders', label: '주문', color: 'pink' }, { field: 'orders', label: '또 주문' }] }, T), [
    `${T}의 1번째 계열: 색은 파랑 · 주황 · 초록 · 보라 · 빨강 중 하나여야 합니다`, `${T}: 같은 칸을 계열 둘에 쓸 수 없습니다`,
  ]);
  assert.deepEqual(chartCfgErrors({ ...CFG, x: 'a.b' }, T), [`${T}: 가로축 칸 이름은 영문으로 시작하는 영문 · 숫자 · 밑줄 30자까지입니다`]);
  assert.deepEqual(chartSpec({ series: [{ field: 'a' }, { field: 'b' }] }).series.map((s) => [s.label, s.color]), [['a', 'blue'], ['b', 'orange']], '표시명 · 색을 비우면 칸 이름 · 차례대로');
  assert.deepEqual(portsOf({ id: 'c', type: 'chart', title: '', cfg: {} } as unknown as GNode), ['다음', '0건', '불러오지 못함']);
});

test('그린 결과 — 앞에서부터 max 개, 못 읽은 값은 null, 요약은 계열마다 가장 많은 · 가장 적은 값', () => {
  const rows = [{ day: '12/1', orders: '120', cancels: 3 }, { day: '12/2', orders: '집계 중', cancels: 5 }, { day: '12/3', orders: '1,412', cancels: 2 }, { day: '12/4', orders: '9', cancels: 9 }];
  const shown = drawChart(chartSpec({ ...CFG, max: 3 }), rows, '제목', '')!;
  assert.deepEqual(shown.labels, ['12/1', '12/2', '12/3']);
  assert.deepEqual(shown.series.map((s) => [s.label, s.color, s.values]), [['주문 수', 'blue', [120, null, 1412]], ['취소 수', 'red', [3, 5, 2]]]);
  assert.equal(shown.summary, '12/1~12/3 주문 수 · 가장 많은 12/3 1,412건 · 가장 적은 12/1 120건 / 취소 수 · 가장 많은 12/2 5건 · 가장 적은 12/3 2건');
  assert.equal(drawChart(chartSpec(CFG), [{ day: '1', orders: 'x', cancels: '-' }], '', ''), null, '모두 못 읽으면 없음');
});

/** 시작 → 값 설정(경우) → 예시 도구(일별 주문 수) → 차트 → 끝 */
async function chartTalk(kind: string, cfg: Record<string, unknown> = CFG) {
  const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
  const snap = fixture();
  const flow = {
    id: 'f_welcome', name: '시작 인사', kind: '시작', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'a', type: 'start', title: '시작', cfg: {} },
        { id: 's', type: 'set', title: '경우', cfg: { key: 'case_kind', value: kind } },
        { id: 't', type: 'tool', title: '주문 수', cfg: { part: 'sample_daily_orders', inputs: { 경우: 'case_kind' } } },
        { id: 'c', type: 'chart', title: '주문 차트', cfg },
        { id: 'ok', type: 'end', title: '끝', cfg: { text: '차트 다음' } },
        { id: 'z', type: 'end', title: '0건', cfg: { text: '0건으로 옴' } },
        { id: 'f', type: 'end', title: '실패', cfg: { text: '불러오지 못함으로 옴' } },
      ],
      edges: [e('c0', 'a', '다음', 's'), e('c1', 's', '다음', 't'), e('c2', 't', '성공', 'c'), e('c3', 't', '대상 없음', 'c'), e('c4', 'c', '다음', 'ok'), e('c5', 'c', '0건', 'z'), e('c6', 'c', '불러오지 못함', 'f')],
    },
  };
  setSampleNow(() => new Date('2026-12-07T03:00:00Z'));
  const { app } = await serve({ ...snap, intro: { ...snap.intro, use: false }, flows: [flow] } as unknown as Snapshot);
  const t = await talk(app);
  const chart = t.view().messages.find((m) => m.type === 'chart') as Extract<ViewMessage, { type: 'chart' }> | undefined;
  return { t, chart };
}

test('대화 — 예시 도구 7줄을 계열 둘로 그리고, 응답에는 데이터만(HTML 없음)', async () => {
  const { t, chart } = await chartTalk('');
  assert.ok(chart);
  assert.deepEqual([chart.kind, chart.title, chart.unit, chart.labels], ['line', '최근 7일 주문', '건', ['11/30', '12/1', '12/2', '12/3', '12/4', '12/5', '12/6']]);
  assert.deepEqual(chart.series.map((s) => [s.label, s.color, s.values.length, s.values.every((v) => typeof v === 'number')]), [['주문 수', 'blue', 7, true], ['취소 수', 'red', 7, true]]);
  assert.match(chart.summary, /^11\/30~12\/6 주문 수 · 가장 많은 .+건 · 가장 적은 .+건 \/ 취소 수 · /);
  assert.ok(!JSON.stringify(chart).includes('<'), 'HTML 없음');
  assert.equal(t.botTexts().at(-1), '차트 다음');
});

test('대화 — 숫자가 아닌 한 줄은 빈 점, 모두 숫자가 아니면 「불러오지 못함」, 0건이면 「0건」(문구는 기본 · 정한 것)', async () => {
  const bad = await chartTalk('BAD', { ...CFG, kind: 'bar' });
  assert.deepEqual([bad.chart?.kind, bad.chart?.series[0].values[3], bad.chart?.series[1].values[3] !== null], ['bar', null, true]);
  const text = await chartTalk('TEXT');
  assert.equal(text.chart, undefined);
  assert.deepEqual(text.t.botTexts().slice(-2), ['차트를 그릴 자료를 불러오지 못했어요.', '불러오지 못함으로 옴']);
  const none = await chartTalk('NONE', { ...CFG, emptyText: '{case_kind} — 주문이 없어요.' });
  assert.deepEqual(none.t.botTexts().slice(-2), ['NONE — 주문이 없어요.', '0건으로 옴']);
});

test('대화의 그린 결과 상한을 넘기면 옛 차트는 요약만 남기고, 방금 그린 차트는 그대로', () => {
  const s = newSession('test', 'draft', {});
  const big = () => ({ kind: 'line' as const, title: '', desc: '', unit: '', labels: Array.from({ length: 60 }, (_x, i) => `${i}`.padEnd(100, '가')), series: [{ label: 'a', color: 'blue' as const, values: Array.from({ length: 60 }, () => 1) }], summary: '요약' });
  const count = Math.ceil(SESSION_RICH_BUDGET / JSON.stringify(big()).length) + 2;
  for (let i = 0; i < count; i++) s.msgs.push({ who: 'chart', chart: big() });
  compactRich(s);
  assert.equal(s.msgs[0].chart?.compacted, true);
  assert.deepEqual([s.msgs[0].chart?.labels, s.msgs[0].chart?.summary], [[], '요약']);
  assert.equal(s.msgs.at(-1)?.chart?.compacted, undefined);
});
