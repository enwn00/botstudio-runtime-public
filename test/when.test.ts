// 고객이 적은 날짜 · 시각 읽기 — 입력 폼의 「날짜」 · 「시간」 항목이 쓰는 규칙.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clockText, dayText, isoDay, kstDay, readDate, readTime } from '../src/engine/when.ts';

// 2026-11-27 은 금요일이다(한국 시간 낮 12시)
const NOW = new Date('2026-11-27T03:00:00Z');
const date = (text: string) => { const day = readDate(text, NOW); return day ? dayText(day, kstDay(NOW)) : null; };
const time = (text: string) => { const read = readTime(text); return typeof read === 'number' ? clockText(read) : read; };

test('오늘은 한국 시간의 오늘이다 — 서버 시각(UTC)으로는 아직 어제여도', () => {
  assert.equal(isoDay(kstDay(new Date('2026-11-27T23:30:00Z'))), '2026-11-28', '한국은 11/28 08:30');
  assert.equal(isoDay(kstDay(new Date('2026-11-27T14:59:00Z'))), '2026-11-27', '한국은 11/27 23:59');
  assert.equal(dayText(readDate('오늘', new Date('2026-11-27T15:30:00Z'))!, kstDay(NOW)), '11/28(토)');
});

test('날짜: 오늘에서 센 말', () => {
  assert.deepEqual(['어제', '오늘', '내일', '모레', '글피'].map(date), ['11/26(목)', '11/27(금)', '11/28(토)', '11/29(일)', '11/30(월)']);
  assert.equal(date('내일 토요일'), '11/28(토)', '요일을 덧붙여도 앞말을 따른다');
});

test('날짜: 요일 — 그냥 요일은 다가오는 그 요일, 「이번 주」 · 「다음 주」는 월요일에 시작하는 그 주', () => {
  assert.deepEqual(['금요일', '토요일', '목요일'].map(date), ['11/27(금)', '11/28(토)', '12/3(목)'], '오늘이 금요일이면 「금요일」은 오늘이다');
  assert.deepEqual(['이번 주 월요일', '이번 주 일요일'].map(date), ['11/23(월)', '11/29(일)'], '이번 주의 지난 요일은 지난 날짜 그대로 돌려준다');
  assert.deepEqual(['다음 주 월요일', '다음주 금요일', '다음 주 일요일'].map(date), ['11/30(월)', '12/4(금)', '12/6(일)']);
});

test('날짜: 월 · 일 — 해가 없으면 올해, 올해로는 지났고 반년 안이면 내년', () => {
  assert.deepEqual(['12월 3일', '12월3일', '12/3', '12/3(목)', '2026-12-03', '2026.12.3'].map(date), Array(6).fill('12/3(목)'));
  assert.equal(date('1월 5일'), '2027/1/5(화)', '11월 말에 적은 1월은 내년이고, 해를 붙여 보여 준다');
  assert.equal(date('11월 20일'), '11/20(금)', '지난주 날짜를 내년으로 읽지 않는다 — 지난 날짜로 돌려줘, 받는 쪽이 거절하게 한다');
  assert.deepEqual(['이번 달 30일', '다음 달 3일'].map(date), ['11/30(월)', '12/3(목)']);
});

test('날짜: 없는 날짜와 읽지 못하는 말은 null', () => {
  assert.deepEqual(['2월 30일', '13월 1일', '이번 달 31일', '주말', '다음 주', '3일 뒤', 'ㅁㄴㅇ', ''].map(date), Array(8).fill(null));
});

test('날짜 · 시각: 뒤에 붙여 쓴 말은 떼고 읽는다', () => {
  assert.deepEqual(['내일로', '다음 주 금요일쯤이요', '12월 3일에'].map(date), ['11/28(토)', '12/4(금)', '12/3(목)']);
  assert.deepEqual(['오후 2시에', '14:30부터', '오전 10시요'].map(time), ['14:00', '14:30', '10:00']);
});

test('시각: 때를 붙인 말과 24시간 꼴', () => {
  assert.deepEqual(['오후 2시', '오전 10시 반', '새벽 6시 30분', '저녁 7시', '오전 열한시', '두 시 반'].map(time), ['14:00', '10:30', '06:30', '19:00', '11:00', 'ampm']);
  assert.deepEqual(['14:30', '9:05', '15시', '오후 14시', '0시', '24시'].map(time), ['14:30', '09:05', '15:00', '14:00', '00:00', '00:00']);
  assert.deepEqual(['정오', '자정', '낮 12시', '밤 12시', '오전 12시', '오후 12시'].map(time), ['12:00', '00:00', '12:00', '00:00', '00:00', '12:00']);
  assert.deepEqual(['밤 10시', '밤 1시', '낮 1시', '낮 11시'].map(time), ['22:00', '01:00', '13:00', '11:00']);
});

test('시각: 때 없이 적은 1~11시는 짐작하지 않는다 — 12시는 정오로 읽는다', () => {
  assert.deepEqual(['2시', '9시 30분', '열한시'].map(time), ['ampm', 'ampm', 'ampm']);
  assert.equal(time('12시'), '12:00');
});

test('시각: 없는 시각과 걸리는 시간 · 읽지 못하는 말은 null', () => {
  assert.deepEqual(['25시', '오후 2시 70분', '24시 30분', '2시간', '14:60', '오후', 'ㅁㄴㅇ', ''].map(time), Array(8).fill(null));
});
