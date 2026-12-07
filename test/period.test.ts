// 기간 엔터티(4-10) — 「어제 · 지난주 · 최근 7일 · 11월 · 12월 1일~7일」을 시작 · 끝 날짜로 읽고, 기간 슬롯에 표시 글과 {슬롯}_from_iso · _to_iso 를 넣는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isoDay, readPeriod } from '../src/engine/when.ts';
import { extractEntities } from '../src/engine/nlu.ts';
import { varsProduced } from '../src/engine/rules.ts';
import type { Bot, GNode } from '../src/engine/types.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { fixture, serve, talk } from './helpers.ts';

/** 2026-12-06(일) 낮 — 한국 날짜 기준 */
const AT = (iso: string) => new Date(`${iso}T03:00:00Z`);
const NOW = AT('2026-12-06');
const range = (text: string, now = NOW) => { const p = readPeriod(text, now); return p ? `${isoDay(p.from)}~${isoDay(p.to)}` : null; };

test('명세 2-2 표 — 기준일 2026-12-06(일)', () => {
  const cases: [string, string][] = [
    ['오늘', '2026-12-06~2026-12-06'], ['어제', '2026-12-05~2026-12-05'], ['그저께', '2026-12-04~2026-12-04'],
    ['이번 주', '2026-11-30~2026-12-06'], ['지난주', '2026-11-23~2026-11-29'], ['지지난주', '2026-11-16~2026-11-22'],
    ['이번 달', '2026-12-01~2026-12-06'], ['지난달', '2026-11-01~2026-11-30'],
    ['11월', '2026-11-01~2026-11-30'], ['12월', '2026-12-01~2026-12-06'], ['1월', '2026-01-01~2026-01-31'],
    ['올해', '2026-01-01~2026-12-06'], ['작년', '2025-01-01~2025-12-31'],
    ['최근 7일', '2026-11-30~2026-12-06'], ['지난 3일', '2026-12-03~2026-12-05'], ['최근 2주', '2026-11-23~2026-12-06'], ['최근 3개월', '2026-09-07~2026-12-06'],
    ['12월 1일~7일', '2026-12-01~2026-12-07'], ['12/1~12/7', '2026-12-01~2026-12-07'], ['11월 28일부터 12월 2일까지', '2026-11-28~2026-12-02'], ['3일부터 5일까지', '2026-12-03~2026-12-05'],
  ];
  for (const [text, want] of cases) assert.equal(range(text), want, text);
  assert.equal(readPeriod('12월 1일~7일', NOW)?.text, '12/1(화)~12/7(월)');
  assert.equal(readPeriod('어제', NOW)?.text, '12/5(토)');
});

test('경계 — 월요일 · 1월 1일 · 2월 말 · 윤년, 거꾸로 · 366일 넘음은 읽지 못함', () => {
  assert.equal(range('이번 주', AT('2026-12-07')), '2026-12-07~2026-12-07', '월요일이면 이번 주는 오늘 하루');
  assert.equal(range('지난주', AT('2026-12-07')), '2026-11-30~2026-12-06');
  assert.equal(range('어제', AT('2027-01-01')), '2026-12-31~2026-12-31');
  assert.equal(range('지난달', AT('2027-01-01')), '2026-12-01~2026-12-31');
  assert.equal(range('12월', AT('2027-01-01')), '2026-12-01~2026-12-31', '오늘보다 뒤 달이면 작년');
  assert.equal(range('지난달', AT('2027-03-15')), '2027-02-01~2027-02-28');
  assert.equal(range('지난달', AT('2028-03-15')), '2028-02-01~2028-02-29', '윤년');
  assert.equal(range('최근 3개월', AT('2028-05-31')), '2028-03-01~2028-05-31', '2월 29일로 맞춘 뒤 다음 날부터');
  assert.equal(range('12월 28일~1월 3일'), '2026-12-28~2027-01-03', '끝 달이 앞이면 해를 넘김');
  assert.equal(readPeriod('7일~1일', NOW), null);
  assert.equal(readPeriod('최근 400일', NOW), null);
  assert.equal(readPeriod('2월 30일~3월 2일', NOW), null);
});

test('엔터티 — 범위는 기간 하나로, 「어제」는 날짜 · 기간 둘 다, 읽지 못한 범위는 잡지 않음, 날짜 표현은 그대로', () => {
  const of = (text: string) => extractEntities(text, []).filter((f) => f.entity === 'sys.period' || f.entity === 'sys.date').map((f) => `${f.entity}:${f.text}`);
  assert.deepEqual(of('12월 1일~7일 주문 내역 보여 줘'), ['sys.period:12월 1일~7일']);
  assert.deepEqual(of('어제 주문').sort(), ['sys.date:어제', 'sys.period:어제']);
  assert.deepEqual(of('7일~1일 주문'), []);
  assert.deepEqual(of('다음 주 금요일 11월 20일'), ['sys.date:다음 주 금요일', 'sys.date:11월 20일']);
  assert.deepEqual(of('최근 7일 주문'), ['sys.period:최근 7일']);
  assert.ok(!extractEntities('최근 7일 주문', []).some((f) => f.entity === 'sys.number'), '「7일」을 숫자로 따로 잡지 않는다');
});

test('변수 목록 — 기간 슬롯은 시작 · 끝 날짜도 만든다', () => {
  const bot = { intents: [{ name: '주문 조회', examples: [], slots: [{ name: 'period', entity: 'sys.period' }], answer: '' }], entities: [] } as unknown as Bot;
  const made = varsProduced({ id: 's', type: 'start', title: '', cfg: { intent: '주문 조회' } } as unknown as GNode, bot).map((v) => v.key);
  assert.deepEqual(made, ['period', 'period_from_iso', 'period_to_iso']);
});

test('대화 — 기간 슬롯에 표시 글 · 시작 · 끝, 읽지 못한 범위는 빈 값', async () => {
  const snap = fixture();
  const intents = [...snap.intents, { name: '주문 조회', examples: ['주문 내역 보여 줘', '주문 조회할게요', '주문 확인해 주세요'], slots: [{ name: 'period', entity: 'sys.period' }], answer: '' }];
  const e = (id: string, from: string, to: string) => ({ id, from, port: '다음', to });
  const order = { id: 'f_order', name: '주문 조회', kind: '일반', active: true, ver: 1, graph: { nodes: [{ id: 'q1', type: 'start', title: '시작', cfg: { intent: '주문 조회' } }, { id: 'q2', type: 'end', title: '끝', cfg: { text: '기간 {period} · {period_from_iso} ~ {period_to_iso}' } }], edges: [e('qe', 'q1', 'q2')] } };
  const { app } = await serve({ ...snap, intents, flows: [...snap.flows, order] } as unknown as Snapshot);
  const t = await talk(app);
  await t.say('12월 1일~7일 주문 내역 보여 줘');
  const p = readPeriod('12월 1일~7일')!;
  assert.equal(t.botTexts().at(-1), `기간 ${p.text} · ${isoDay(p.from)} ~ ${isoDay(p.to)}`);
  const t2 = await talk(app);
  await t2.say('어제 주문 내역 보여 줘');
  const y = readPeriod('어제')!;
  assert.equal(t2.botTexts().at(-1), `기간 ${y.text} · ${isoDay(y.from)} ~ ${isoDay(y.from)}`);
  const t3 = await talk(app);
  await t3.say('7일~1일 주문 내역 보여 줘');
  assert.equal(t3.botTexts().at(-1), '기간 (값 없음) · (값 없음) ~ (값 없음)', '읽지 못한 범위는 채우지 않는다');
});
