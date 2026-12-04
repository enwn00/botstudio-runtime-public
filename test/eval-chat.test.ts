// 대화 API 평가의 채점(scripts/eval-chat-lib.ts) — 실행 기록을 읽고 기대와 견주는 규칙
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeMiss, readTurn, report, scoreTurn, type TurnResult } from '../scripts/eval-chat-lib.ts';

test('나누기 기록에서 인텐트 · 되묻기 · 상담사 · 문서 · 근거 없음을 읽는다', () => {
  assert.deepEqual(readTurn([{ kind: '나누기', text: '「예약 바꿀래요」 → 인텐트 · 예약 변경 (0.99)' }], []).route, 'intent');
  const ask = readTurn([{ kind: '나누기', text: '「x」 → 인텐트 · 환불 요청 (언어 모델 보조 · 되묻기)' }], []);
  assert.equal(ask.route, 'ask'); assert.equal(ask.intent, '환불 요청');
  assert.equal(readTurn([{ kind: '나누기', text: '「x」 → 인텐트 · 회의실 예약 (0.52 · 되묻기 구간)' }], []).route, 'ask');
  assert.deepEqual(readTurn([{ kind: '나누기', text: '「상담사 연결해 주세요」 → 상담사 연결' }], []), { route: 'handoff', intent: '상담사 연결', sources: [], llmFailures: 0 });
  assert.equal(readTurn([{ kind: '나누기', text: '「주차」 → 문서 · 이용 안내' }], []).route, 'doc');
  assert.equal(readTurn([{ kind: '나누기', text: '「점심」 → 근거 없음' }], []).route, 'none');
  assert.equal(readTurn([], []).route, 'other');
});

test('봇 메시지의 근거를 모으고 언어 모델 실패를 센다', () => {
  const read = readTurn(
    [{ kind: '검색', text: '언어 모델 실패 — 응답 시간 초과' }, { kind: '나누기', text: '「주차 되나요?」 → 문서 · 이용 안내' }],
    [{ type: 'user', text: '주차 되나요?' }, { type: 'bot', text: '…', sources: ['이용 안내 › 주차'] }, { type: 'bot', text: '이어서 입력해 주세요.' }],
  );
  assert.deepEqual(read.sources, ['이용 안내 › 주차']);
  assert.equal(read.llmFailures, 1);
});

test('기대와 견줘 맞음 · 틀림을 매긴다', () => {
  const waiting = { waitType: 'form', ended: false };
  assert.deepEqual(scoreTurn({ say: 'a', intent: '예약 변경' }, { route: 'intent', intent: '예약 변경', sources: [], llmFailures: 0 }, waiting), { intentHit: true, intentAsk: false });
  assert.deepEqual(scoreTurn({ say: 'a', intent: '예약 변경' }, { route: 'ask', intent: '예약 변경', sources: [], llmFailures: 0 }, waiting), { intentHit: false, intentAsk: true });
  assert.deepEqual(scoreTurn({ say: 'a', sources: ['A'], resume: true }, { route: 'doc', intent: null, sources: ['B'], llmFailures: 0 }, { waitType: null, ended: true }), { cited: false, wrongCite: true, resumed: false });
  // 인텐트로 가면 문서로 답하지 않았어도 「답하지 않음」이 아니다
  assert.deepEqual(scoreTurn({ say: 'a', none: true }, { route: 'intent', intent: '회의실 예약', sources: [], llmFailures: 0 }, waiting), { abstained: false });
  assert.deepEqual(scoreTurn({ say: 'a', none: true }, { route: 'none', intent: null, sources: [], llmFailures: 0 }, waiting), { abstained: true });
  // 넘어갈지 묻는 중(confirm)은 하던 단계로 돌아온 것이 아니다
  assert.deepEqual(scoreTurn({ say: 'a', intent: '환불 요청', switchAsk: true, resume: true }, { route: 'intent', intent: '환불 요청', sources: [], llmFailures: 0 }, { waitType: 'confirm', ended: false }), { intentHit: true, intentAsk: false, resumed: false, switchAsked: true });
});

test('결과 표는 묶음과 전체 줄을 내고, 틀린 턴만 한 줄로 설명한다', () => {
  const row = (ms: number, hit: boolean): TurnResult => ({ group: 'scenario', tag: 't', spec: { say: '말', intent: '예약 변경' }, read: { route: hit ? 'intent' : 'none', intent: hit ? '예약 변경' : null, sources: [], llmFailures: 0 }, score: { intentHit: hit, intentAsk: false }, ms });
  const rows = [row(100, true), row(3000, false)];
  const table = report(rows);
  assert.match(table, /\| 시나리오 질문 \| 2 \| 50% \(1\/2\) \|/);
  assert.match(table, /\| \*\*전체\*\* \| 2 \|/);
  // 자리까지 가는 턴(입력)은 세지 않는다
  assert.match(report([...rows, { ...rows[0], spec: { say: '목록 고름', input: { type: 'pick', index: 0 } } }]), /\| \*\*전체\*\* \| 2 \|/);
  assert.equal(describeMiss(rows[0]), null);
  assert.match(describeMiss(rows[1])!, /기대: 인텐트 예약 변경 → 결과: none/);
});
