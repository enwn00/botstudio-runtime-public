// 새로 고쳐도 대화 이어짐 — 시작할 때 준 이어 보기 토큰이 맞을 때만 지난 말을 돌려준다.
// 틀림 · 없음 · 오래됨은 같은 404, 토큰 원문은 상태 · 로그 · 오류 문장에 남지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../src/store/memory.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { fixture, serve, testKnowledge } from './helpers.ts';

async function started(snap: Snapshot = fixture(), options: Record<string, unknown> = {}) {
  const lines: string[] = [];
  const store = new MemoryStore();
  const { app } = await serve(snap, store, testKnowledge(store), { logger: { level: 'info', stream: { write: (l: string) => { lines.push(l); } } }, ...options });
  const res = await app.inject({ method: 'POST', url: '/v1/bots/b1/sessions' });
  const body = res.json() as { sessionId: string; resumeToken: string };
  const get = (token?: string) => app.inject({ method: 'GET', url: `/v1/sessions/${body.sessionId}`, headers: token === undefined ? {} : { 'x-resume-token': token } });
  return { app, store, lines, ...body, get };
}

test('이어 보기 — 맞는 토큰이면 지난 말, 틀린 · 없는 토큰 · 없는 대화는 같은 404', async () => {
  const { app, sessionId, resumeToken, get } = await started();
  assert.match(resumeToken, /^[A-Za-z0-9_-]{43}$/);
  const ok = await get(resumeToken);
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().sessionId, sessionId);
  assert.ok(Array.isArray(ok.json().messages), '인트로를 쓰는 봇은 빈 대화로 시작한다');
  const wrong = await get(resumeToken.slice(0, -1) + (resumeToken.endsWith('A') ? 'B' : 'A'));
  const none = await get();
  const missing = await app.inject({ method: 'GET', url: '/v1/sessions/0123456789abcdef0123456789abcdef', headers: { 'x-resume-token': resumeToken } });
  for (const r of [wrong, none, missing]) assert.equal(r.statusCode, 404);
  assert.equal(wrong.body, none.body);
  assert.equal(wrong.body, missing.body);
});

test('이어 보기 — 지난 보기는 stale 로, 제안만 버튼의 말은 suggest 로 온다', async () => {
  const snap = fixture();
  const welcome = snap.flows.find((f) => f.id === 'f_welcome')!;
  const choice = (welcome as unknown as { graph: { nodes: { type: string; cfg: Record<string, unknown> }[] } }).graph.nodes.find((n) => n.type === 'choice');
  if (choice) choice.cfg.suggest = true;
  const { app, sessionId, resumeToken, get } = await started({ ...snap, intro: { ...snap.intro, use: false } } as Snapshot);
  const first = (await get(resumeToken)).json();
  const asking = first.messages.find((m: { replies?: string[] }) => m.replies);
  assert.ok(asking, JSON.stringify(first.messages));
  assert.equal(asking.stale, undefined, '기다리는 중인 보기는 stale 이 아니다');
  assert.equal(asking.suggest, true);
  await app.inject({ method: 'POST', url: `/v1/sessions/${sessionId}/input`, payload: { type: 'text', text: '영업시간이 어떻게 돼요?' } });
  const later = (await get(resumeToken)).json();
  const old = later.messages.find((m: { index: number }) => m.index === asking.index);
  assert.deepEqual([old.stale, old.suggest, old.replies], [true, true, asking.replies]);
});

test('이어 보기 — 마지막 입력 뒤 정한 시간이 지나면 404', async () => {
  const { resumeToken, get } = await started(fixture(), { resumeHours: 0 });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await get(resumeToken)).statusCode, 404);
});

test('이어 보기 — 토큰 원문은 대화 상태 · 로그 · 오류 문장에 남지 않는다', async () => {
  const { store, sessionId, resumeToken, lines, get } = await started();
  const wrong = await get('x' + resumeToken);
  await get(resumeToken);
  const state = JSON.stringify(await store.session(sessionId));
  assert.ok(!state.includes(resumeToken));
  assert.ok(state.includes('"resume":"'), '상태에는 HMAC 만 둔다');
  assert.ok(!lines.join('\n').includes(resumeToken), '로그에 토큰이 있다');
  assert.ok(!wrong.body.includes(resumeToken));
});
