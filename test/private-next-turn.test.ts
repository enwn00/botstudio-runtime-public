// F-4h — 값 설정 노드가 마지막 말({sys_utterance})을 담은 뒤, 다음 턴의 폼 선택지 · 제출 시 검증 · 목록이 그 변수를 읽을 때
// 「원본 보내기」를 켠 도구는 고객이 말한 번호 원문을 받는다. 대화 상태 · 화면에는 가린 모양만 남는다(F-4e · F-4g 원칙 그대로).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openPrivate, sealPrivate, setHashKey, setToolHosts } from '../src/engine/context.ts';
import { VAULT_MAX, keepPrivate, labelPrivate, revealPrivate, type Session } from '../src/engine/engine.ts';
import { setPrivateHosts } from '../src/fetch/safe-fetch.ts';
import type { ApiTool } from '../src/engine/types.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { SECRET, fixture, serve, talk } from './helpers.ts';

let api: Server;
let base = '';
const seen: string[] = [];
/** 시험용 주문 조회 API — 받은 검색어(q)를 기록하고, 그 값을 담은 줄 하나를 돌려준다 */
before(async () => {
  api = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    seen.push(url.searchParams.get('q') ?? '');
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ items: [{ id: 'O1', name: '주문 O1' }] }));
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});
after(() => { api.close(); setToolHosts([]); setPrivateHosts([]); });

const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
const tool = (raw: boolean): ApiTool => ({ id: 'order_find', name: '주문 찾기', desc: '', method: 'GET', url: `${base}/orders?q={검색어}`, inputs: [{ label: '검색어', req: true }], outputs: [], raw });

/** 「주문 확인」: 처음 한 말을 q 에 담고 → 보기 하나(턴이 바뀜) → 주문 고르기 폼(선택지를 도구로) */
async function orderTalk(raw: boolean, { toolNode = false, options = {} }: { toolNode?: boolean; options?: Record<string, unknown> } = {}) {
  const snap = fixture() as unknown as Record<string, unknown> & { flows: unknown[]; intro: Record<string, unknown> };
  snap.flows = [...(snap.flows as { kind: string }[]).filter((f) => f.kind === '폴백'), {
    id: 'f_order', name: '주문 확인', kind: '일반', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'o0', type: 'start', title: '시작', cfg: { intent: '주문 확인' } },
        { id: 'o1', type: 'set', title: '처음 한 말 남기기', cfg: { key: 'q', value: '{sys_utterance}' } },
        { id: 'o2', type: 'choice', title: '확인', cfg: { text: '주문을 찾아볼까요?', options: [{ label: '네' }] } },
        toolNode ? { id: 'o3', type: 'tool', title: '주문 찾기', cfg: { part: 'order_find', inputs: { 검색어: 'q' } } } : { id: 'o3', type: 'form', title: '주문 고르기', cfg: { title: '주문 고르기', desc: '', fields: [{ key: 'order', label: '주문', type: 'select', required: true, visible: null, source: { tool: 'order_find', inputs: { 검색어: 'q' }, list: 'items', value: 'id', label: 'name' } }] } },
        { id: 'o9', type: 'end', title: '끝', cfg: { text: '{order_label}' } },
      ],
      edges: [e('a1', 'o0', '다음', 'o1'), e('a2', 'o1', '다음', 'o2'), e('a3', 'o2', '네', 'o3'),
        ...(toolNode ? [e('a4', 'o3', '성공', 'o9'), e('a5', 'o3', '대상 없음', 'o9'), e('a6', 'o3', '시스템 오류', 'o9')] : [e('a4', 'o3', '완료', 'o9'), e('a5', 'o3', '나가기', 'o9')])],
    },
  }];
  snap.intents = [{ name: '주문 확인', examples: ['주문 확인해 주세요', '주문 확인할게요', '이름이랑 번호로 주문 확인해 주세요 홍길동'], slots: [], answer: '' }];
  snap.intro = { ...snap.intro, use: false };
  snap.tools = [tool(raw)];
  const store = new MemoryStore();
  const { app } = await serve(snap as unknown as Snapshot, store, undefined, options);
  setToolHosts(['127.0.0.1']); setPrivateHosts(['127.0.0.1']);
  const t = await talk(app);
  return { t, store, app };
}

const SAID = '주문 확인해 주세요 홍길동 010-1234-5678';

test('다음 턴 폼 선택지 — 원본 보내기를 켠 도구는 담아 둔 말의 번호 원문을 받는다(F-4h)', async () => {
  const { t, store } = await orderTalk(true);
  await t.say(SAID);
  const saved = JSON.stringify((await store.session(t.id))!.state);
  assert.ok(!saved.includes('1234-5678'), '대화 상태에는 원문이 없다');
  seen.length = 0;
  await t.send({ type: 'choice', label: '네' });
  await t.send({ type: 'form_options', field: 'order', values: {} });
  assert.ok(seen.length > 0, '도구를 부르지 않았다');
  assert.equal(seen.at(-1), SAID, `도구가 받은 값: ${seen.at(-1)}`);
  const after = JSON.stringify((await store.session(t.id))!.state);
  assert.ok(!after.includes('1234-5678'), '다음 턴 뒤에도 대화 상태에는 원문이 없다');
  assert.ok(String((await store.session(t.id))!.state.vars.q).includes('010-****-5678'));
});

test('가림 경계 — 원본 보내기가 꺼진 도구는 이름표(뒷자리 없음), 화면 말풍선 · 변수는 010-****-5678(F-4i)', async () => {
  const { t, store } = await orderTalk(false);
  await t.say(SAID);
  const bubble = t.view().messages.findLast((m) => m.type === 'user') as { text: string };
  assert.ok(bubble.text.includes('010-****-5678'), bubble.text);
  assert.equal((await store.session(t.id))!.state.vars.q, SAID.replace('1234-5678', '****-5678'));
  seen.length = 0;
  await t.send({ type: 'choice', label: '네' });
  await t.send({ type: 'form_options', field: 'order', values: {} });
  assert.equal(seen.at(-1), '주문 확인해 주세요 홍길동 [휴대폰 번호]');
  assert.ok(!/5678/.test(seen.at(-1)!), '뒷자리가 나갔다');
});

test('원문 보관 표 — 응답 · 로그 · 실행 기록 · 관리자 대화 보기 · 통계에 나오지 않고, 대화가 끝나면 지운다(F-4h)', async () => {
  const lines: string[] = [];
  const { t, store, app } = await orderTalk(true, { options: { logger: { level: 'info', stream: { write: (l: string) => { lines.push(l); } } } } });
  const shown: string[] = [JSON.stringify(await t.say(SAID)), t.raw()];
  const vault = (await store.session(t.id))!.state.vault!;
  assert.equal(vault.length, 1);
  assert.equal(vault[0][0], '010-****-5678');
  assert.match(vault[0][1], /^v1\.[A-Za-z0-9_-]+$/);
  await t.send({ type: 'choice', label: '네' }); shown.push(t.raw());
  await t.send({ type: 'form_options', field: 'order', values: {} }); shown.push(t.raw());
  const internal = (url: string) => app.inject({ method: 'GET', url, headers: { 'x-internal-secret': SECRET } }).then((r) => r.body);
  shown.push(await internal(`/internal/sessions/${t.id}`), await internal('/internal/bots/b1/sessions'), await internal('/internal/bots/b1/sessions/stats'), await internal('/internal/bots/b1/stats'));
  const state = (await store.session(t.id))!.state;
  shown.push(JSON.stringify(state.trace), JSON.stringify(state.vars), lines.join('\n'));
  for (const text of shown) {
    assert.ok(!text.includes(vault[0][1].slice(3, 20)), `암호문이 나왔다: ${text.slice(0, 200)}`);
    assert.ok(!text.includes('"vault"'), `표가 나왔다: ${text.slice(0, 200)}`);
    assert.ok(!text.includes('1234-5678'), `원문이 나왔다: ${text.slice(0, 200)}`);
  }
  await t.send({ type: 'form', values: { order: 'O1' } });
  const done = (await store.session(t.id))!.state;
  assert.equal(done.ended, true, t.raw());
  assert.equal(done.vault, undefined, '끝난 대화는 표를 지운다');
});

test('도구 노드는 원본 보내기를 켜도 지금처럼 이름표로 가려 보낸다', async () => {
  const { t } = await orderTalk(true, { toolNode: true });
  await t.say(SAID);
  seen.length = 0;
  await t.send({ type: 'choice', label: '네' });
  assert.equal(seen.at(-1), '주문 확인해 주세요 홍길동 [휴대폰 번호]');
});

test('풀지 못하는 암호문(깨짐 · 다른 칸으로 옮김)이면 가린 값을 그대로 보낸다', async () => {
  const { t, store } = await orderTalk(true);
  await t.say(SAID);
  const r = (await store.session(t.id))!;
  r.state.vault = [['010-****-5678', r.state.vault![0][1].slice(0, -2) + 'AA']];
  await store.saveSession(r);
  seen.length = 0;
  await t.send({ type: 'choice', label: '네' });
  await t.send({ type: 'form_options', field: 'order', values: {} });
  assert.equal(seen.at(-1), '주문 확인해 주세요 홍길동 010-****-5678');
});

test('암호 보관 — 항목마다 새 nonce, 가린 모양에 묶임, 키가 없으면 보관하지 않음, 20개까지', () => {
  setHashKey('phone-key:test');
  const a = sealPrivate('010-1234-5678', '010-****-5678')!, b = sealPrivate('010-1234-5678', '010-****-5678')!;
  assert.notEqual(a, b);
  assert.equal(openPrivate(a, '010-****-5678'), '010-1234-5678');
  assert.equal(openPrivate(a, '010-****-9999'), null, '다른 칸으로 옮기면 풀리지 않는다');
  assert.equal(openPrivate('v1.xx', '010-****-5678'), null);
  const s = { vars: {} } as unknown as Session;
  keepPrivate(s, Array.from({ length: VAULT_MAX + 5 }, (_v, i) => [`010-1234-${String(1000 + i)}`, `010-****-${String(1000 + i)}`] as [string, string]));
  assert.equal(s.vault!.length, VAULT_MAX);
  assert.equal(s.vault![0][0], '010-****-1005', '오래된 것부터 버린다');
  assert.equal(revealPrivate(s, '번호 010-****-1024'), '번호 010-1234-1024');
  setHashKey('');
  assert.equal(sealPrivate('010-1234-5678', '010-****-5678'), null);
  assert.equal(revealPrivate(s, '번호 010-****-1024'), '번호 010-****-1024', '키가 없으면 가린 그대로');
  const none = { vars: {} } as unknown as Session;
  keepPrivate(none, [['010-1234-5678', '010-****-5678']]);
  assert.equal(none.vault, undefined);
});

test('바깥 입력 가림 — 원문 · 가린 모양 모두 이름표로', () => {
  assert.equal(labelPrivate('010-1234-5678 a@b.co 123-45-67890'), '[휴대폰 번호] [이메일] [사업자등록번호]');
  assert.equal(labelPrivate('번호 010-****-5678 · 메일 *.*@*******.test · ***@****r.com · 123-45-*****'), '번호 [휴대폰 번호] · 메일 [이메일] · [이메일] · [사업자등록번호]');
  assert.equal(labelPrivate('주문 2026120300101 M2612070001'), '주문 2026120300101 M2612070001');
});

test('같은 가린 모양에 다른 원문이 겹치면 그 모양은 풀지 않고, 같은 원문이면 하나로 둔다(F-4h)', () => {
  setHashKey('phone-key:test');
  const s = { vars: {} } as unknown as Session;
  keepPrivate(s, [['010-1111-5678', '010-****-5678']]);
  assert.equal(revealPrivate(s, '번호 010-****-5678'), '번호 010-1111-5678', '하나면 원문');
  keepPrivate(s, [['010-1111-5678', '010-****-5678']]);
  assert.equal(s.vault!.length, 1);
  assert.equal(revealPrivate(s, '번호 010-****-5678'), '번호 010-1111-5678', '같은 원문이면 그대로');
  keepPrivate(s, [['010-2222-5678', '010-****-5678']]);
  assert.equal(revealPrivate(s, '번호 010-****-5678'), '번호 010-****-5678', '다른 원문이 겹치면 가린 그대로');
  keepPrivate(s, [['010-1111-5678', '010-****-5678']]);
  assert.equal(revealPrivate(s, '번호 010-****-5678'), '번호 010-****-5678', '한 번 겹친 모양은 계속 풀지 않는다');
  const same = { vars: {} } as unknown as Session;
  keepPrivate(same, [['010-1111-5678', '010-****-5678'], ['010-2222-5678', '010-****-5678']]);
  assert.equal(revealPrivate(same, '010-****-5678'), '010-****-5678', '한 턴에 둘이 와도 같다');
  setHashKey('');
});
