import assert from 'node:assert/strict';
import { test } from 'node:test';
import { knowledgeOf, snapshotErrors, toBot } from '../src/snapshot.ts';
import { fixture } from './helpers.ts';

test('처음 데이터로 만든 스냅샷은 검사를 통과한다', () => {
  assert.deepEqual(snapshotErrors(fixture()), []);
});

test('객체가 아니면 그 이유만 돌려준다', () => {
  assert.deepEqual(snapshotErrors([]), ['스냅샷은 JSON 객체여야 합니다.']);
});

test('틀린 곳마다 이유를 하나씩 돌려준다', () => {
  const broken = fixture() as unknown as Record<string, unknown>;
  broken.botId = '한글';
  broken.release = 0;
  broken.name = ' ';
  (broken.flows as { id: string }[])[1].id = 'f_welcome';

  assert.deepEqual(snapshotErrors(broken), [
    'botId 는 영문 · 숫자 · 밑줄 1~40자여야 합니다.',
    'release 는 1 이상의 정수여야 합니다.',
    'name(봇 이름)이 비어 있습니다.',
    '흐름 id 가 겹칩니다: f_welcome',
  ]);
});

test('첫 화면 안내 카드(intro.guide)는 없어도 되고, 있으면 use · 네 문구의 모양을 본다', () => {
  const guide = { use: true, title: '이렇게 써 보세요', flow: '', ask: '문서에서 찾아 답해요.', resume: '' };
  assert.deepEqual(snapshotErrors({ ...fixture(), intro: { ...fixture().intro, guide } }), []);
  for (const bad of [{ ...guide, use: 'yes' }, { ...guide, resume: undefined }, { ...guide, title: 3 }, ['처음']]) {
    assert.deepEqual(snapshotErrors({ ...fixture(), intro: { ...fixture().intro, guide: bad } }), ['intro.guide 의 모양이 맞지 않습니다(use · title · flow · ask · resume).'], JSON.stringify(bad));
  }
});

test('스냅샷의 예시 문장은 엔진에서 모두 학습된 것으로 쓰인다', () => {
  const bot = toBot(fixture());

  const change = bot.intents.find((i) => i.name === '예약 변경')!;
  assert.equal(change.examples.length, 8);
  assert.equal(change.examples.every((e) => e.trained), true);
  assert.equal(bot.flows.find((f) => f.kind === '모듈')!.name, '본인 확인');
});

test('지식(문서 · 조각)은 모양을 본다 — 없는 문서를 가리키는 조각, 깨진 hash', () => {
  const s = fixture();
  const hash = 'a'.repeat(64);
  s.knowledge = { docs: [{ id: 'refund', title: '환불 규정', ver: 1 }], chunks: [{ id: 'refund#1', doc: 'refund', heading: '환불 규정', text: '본문', hash }] };
  assert.deepEqual(snapshotErrors(s), []);

  s.knowledge.chunks.push({ id: 'gone#1', doc: 'gone', heading: 'x', text: 'y', hash }, { id: 'refund#2', doc: 'refund', heading: 'x', text: 'y', hash: 'nope' });
  assert.deepEqual(snapshotErrors(s), ['조각 gone#1 의 문서 「gone」가 docs 에 없습니다.', 'knowledge.chunks[2] 의 모양이 맞지 않습니다(id · doc · heading · text · hash).']);
});

test('지식이 들어가기 전에 만든 릴리스(knowledge 없음)도 받는다', () => {
  const s = fixture();
  delete s.knowledge;
  assert.deepEqual(snapshotErrors(s), []);
  assert.deepEqual(knowledgeOf(s), { docs: [], chunks: [] });
});

test('목록 노드 설정은 모양과 크기만 본다(자세한 규칙은 설계 서비스가 저장할 때 본다)', () => {
  const snap = fixture();
  const node = { id: 'x', type: 'list', title: '큰 목록', cfg: { html: '<p>{a}</p>', css: '', rows: 'not array', fields: [] } };
  (snap.flows[0].graph.nodes as unknown[]).push(node);
  assert.deepEqual(snapshotErrors(snap), [`흐름 「${snap.flows[0].name}」의 목록 「큰 목록」: rows 는 배열이어야 합니다.`]);
  node.cfg = { html: 'x'.repeat(70 * 1024), css: '', rows: [] as unknown as string, fields: [] };
  assert.match(snapshotErrors(snap).join(), /64KB/);
  node.cfg = { html: '<script>이런 것은 설계 서비스가 막고 엔진이 그릴 때 거른다</script>', css: '', rows: [] as unknown as string, fields: [] };
  assert.deepEqual(snapshotErrors(snap), []);
});
