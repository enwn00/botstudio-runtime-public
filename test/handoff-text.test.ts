// 상담사 연결 안내(고칠목록 E-7) — 노드의 안내 문구 → 봇 설정의 상담사 연결 문구 → 일반 문구 차례. 노드 문구가 있는 옛 봇은 그대로
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, serve, talk } from './helpers.ts';
import { HANDOFF_DEFAULT } from '../src/engine/engine.ts';
import { snapshotErrors, type Snapshot } from '../src/snapshot.ts';

/** 상담사 흐름의 연결 노드 문구를 message 로 바꾸고, 봇 설정 문구(setting)를 단 봇 */
function bot(message: string, setting?: string): Snapshot {
  const snap = fixture();
  for (const f of snap.flows) if (f.kind === '상담사') for (const n of f.graph.nodes) if (n.type === 'handoff') n.cfg = { ...n.cfg, message };
  return setting === undefined ? snap : { ...snap, handoff: { message: setting } };
}
async function handoff(snap: Snapshot): Promise<string> {
  const { app } = await serve(snap);
  const t = await talk(app);
  await t.say('상담사 연결해 주세요');
  return t.botTexts().at(-1)!;
}

test('노드 문구가 있으면 그대로(옛 봇)', async () => {
  assert.equal(await handoff(bot('상담사에게 연결할게요.', '봇 설정 문구예요.')), '상담사에게 연결할게요.');
});

test('노드 문구가 비면 봇 설정의 문구, 그것도 비면 회원번호 언급 없는 일반 문구', async () => {
  assert.equal(await handoff(bot('', '담당 매니저에게 이어 드릴게요.')), '담당 매니저에게 이어 드릴게요.');
  assert.equal(await handoff(bot('  ', '  ')), HANDOFF_DEFAULT);
  assert.equal(await handoff(bot('')), HANDOFF_DEFAULT);
  assert.doesNotMatch(HANDOFF_DEFAULT, /회원/);
});

test('handoff 설정의 모양이 틀리면 스냅샷 검사에서 막는다', () => {
  assert.deepEqual(snapshotErrors({ ...fixture(), handoff: { message: 3 } }), ['handoff 의 모양이 맞지 않습니다(message).']);
});
