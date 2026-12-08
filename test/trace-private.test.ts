// 디버그 실행 기록 · 로그에 고객 개인정보(휴대폰 · 사업자등록번호 · 이메일) 원문이 남지 않는다 — 경로마다 본다
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setToolHosts } from '../src/engine/context.ts';
import { labelPrivate, maskPrivate } from '../src/engine/engine.ts';
import { maskForModel } from '../src/knowledge/text.ts';
import { setPrivateHosts } from '../src/fetch/safe-fetch.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { SECRET, fixture, serve, talk } from './helpers.ts';

let api: Server;
let base = '';
const seen: string[] = [];
/** 받은 값을 응답에 그대로 되돌려 주는 API — 도구 응답 · 실패 문구에 고객이 준 값이 섞여 돌아오는 경우 */
before(async () => {
  api = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const q = url.searchParams.get('q') ?? '';
    seen.push(q);
    if (url.pathname === '/deny') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ result: 'NO', message: `${q} 는 확인되지 않아요.` })); return; }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ echo: q, shop: '010-9999-0000' }));
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});
after(() => { api.close(); setToolHosts([]); setPrivateHosts([]); });

const PHONE = '010-1234-5678', BIZ = '220-81-62517', MAIL = 'a@b.co';
const RAWS = ['1234-5678', '12345678', '62517', MAIL];
const SAID = `접수해 주세요 ${PHONE} ${BIZ} ${MAIL}`;
const HIDDEN = '접수해 주세요 010-****-5678 220-81-***** *@*.**';
const e = (id: string, from: string, port: string, to: string) => ({ id, from, port, to });
const F = { required: true, visible: null };

/** 「접수」: 말을 q 에 → 도구(응답의 echo 를 got 에) → 봇 말 → 폼(가리지 않는 글 칸 · 실패하는 제출 검증) → 상담사 연결(값 넘김) */
async function opened(raw: boolean, maxTries = 1) {
  const snap = fixture() as unknown as Record<string, unknown> & { flows: unknown[]; intro: object };
  snap.flows = [...(snap.flows as { kind: string }[]).filter((f) => f.kind === '폴백'), {
    id: 'f_r', name: '접수', kind: '일반', active: true, ver: 1,
    graph: {
      nodes: [
        { id: 'n0', type: 'start', title: '시작', cfg: { intent: '접수' } },
        { id: 'n1', type: 'set', title: '말 남기기', cfg: { key: 'q', value: '{sys_utterance}' } },
        { id: 'n2', type: 'tool', title: '찾기', cfg: { part: 'find', inputs: { 검색어: 'q' } } },
        { id: 'n3', type: 'message', title: '알림', cfg: { text: '찾은 값: {got} · 매장 {shop}' } },
        { id: 'n4', type: 'form', title: '확인', cfg: { title: '확인', desc: '', fields: [{ ...F, key: 'tel', label: '연락처', type: 'text', mask: 'phone' }], check: { tool: 'deny', inputs: { 검색어: 'tel' }, pass: { path: 'result', value: 'OK' }, messagePath: 'message', failText: '확인하지 못했어요.', map: [], maxTries, field: '' } } },
        { id: 'n5', type: 'handoff', title: '상담사', cfg: { message: '연결할게요.', pass: ['q', 'got', 'tel'] } },
        { id: 'n9', type: 'end', title: '끝', cfg: { text: '' } },
      ],
      edges: [e('a1', 'n0', '다음', 'n1'), e('a2', 'n1', '다음', 'n2'), e('a3', 'n2', '성공', 'n3'), e('a4', 'n2', '대상 없음', 'n3'), e('a5', 'n2', '시스템 오류', 'n3'), e('a6', 'n3', '다음', 'n4'),
        e('a7', 'n4', '완료', 'n5'), e('a8', 'n4', '검증 실패', 'n5'), e('a9', 'n4', '나가기', 'n5'), e('b1', 'n5', '연결됨', 'n9'), e('b2', 'n5', '상담 시간 아님', 'n9')],
    },
  }];
  snap.intents = [{ name: '접수', examples: ['접수해 주세요', '접수할게요', '상담 접수'], slots: [], answer: '' }];
  snap.intro = { ...snap.intro, use: false };
  const one = (id: string, path: string) => ({ id, name: id === 'find' ? '찾기' : '확인', desc: '', method: 'GET', url: `${base}${path}?q={검색어}`, inputs: [{ label: '검색어', req: true }], outputs: id === 'find' ? [{ key: 'got', label: '되돌린 값', type: 'text', path: 'echo' }, { key: 'shop', label: '매장 연락처', type: 'text', path: 'shop' }] : [], raw });
  snap.tools = [one('find', '/find'), one('deny', '/deny')];
  const lines: string[] = [];
  const store = new MemoryStore();
  const { app } = await serve(snap as unknown as Snapshot, store, undefined, { logger: { level: 'trace', stream: { write: (l: string) => { lines.push(l); } } } });
  setToolHosts(['127.0.0.1']); setPrivateHosts(['127.0.0.1']);
  const t = await talk(app);
  const internal = (url: string) => app.inject({ method: 'GET', url, headers: { 'x-internal-secret': SECRET } }).then((r) => r.body);
  /** 원문이 남은 곳 — [어디, 그 줄] */
  const leaks = async (): Promise<string[]> => {
    const s = (await store.session(t.id))!.state;
    const places: [string, string][] = [
      ...s.trace.map((x, i): [string, string] => [`trace[${i}] ${x.kind}`, x.text]),
      ...s.msgs.map((m, i): [string, string] => [`msgs[${i}] ${m.who}`, JSON.stringify(m)]),
      ...Object.entries(s.vars).map(([k, v]): [string, string] => [`vars.${k}`, JSON.stringify(v)]),
      ['state 나머지', JSON.stringify({ ...s, trace: [], msgs: [], vars: {} })],
      ['응답', t.raw()],
      ['관리자 대화 보기', await internal(`/internal/sessions/${t.id}`)],
      ['관리자 대화 목록', await internal('/internal/bots/b1/sessions')],
      ['통계', await internal('/internal/bots/b1/sessions/stats')],
      ...lines.map((l, i): [string, string] => [`log[${i}]`, l]),
    ];
    return places.filter(([, text]) => RAWS.some((r) => text.includes(r))).map(([where, text]) => `${where}: ${text.slice(0, 160)}`);
  };
  return { t, store, leaks };
}

for (const raw of [true, false]) {
  test(`원문이 남는 곳 없음 — 말 · 도구 응답 · 봇 말 · 폼 · 제출 검증 실패 · 상담사 연결(원본 보내기 ${raw ? '켬' : '끔'})`, async () => {
    const { t, store, leaks } = await opened(raw);
    seen.length = 0;
    await t.say(SAID);
    assert.equal(seen[0], raw ? SAID : '접수해 주세요 [휴대폰 번호] [사업자등록번호] [이메일]', '같은 턴의 도구는 가리기 전에 불렸다');
    assert.deepEqual(await leaks(), [], '말 → 도구 → 봇 말');
    let state = (await store.session(t.id))!.state;
    assert.ok(state.trace.some((x) => x.kind === '도구' && x.text.includes('010-****-5678')), '실행 기록에는 가린 모양');
    if (raw) assert.equal(state.vars.got, HIDDEN, '도구가 되돌려 준 고객 값은 가린 모양으로 변수에');
    assert.equal(state.vars.shop, '010-9999-0000', 'API 가 준 다른 번호(매장 연락처)는 건드리지 않는다');
    assert.ok(t.botTexts().some((x) => x.includes('매장 010-9999-0000')), t.botTexts().join(' / '));

    await t.send({ type: 'form', values: { tel: PHONE } });
    assert.equal(seen.at(-1), raw ? PHONE : '[휴대폰 번호]');
    assert.deepEqual(await leaks(), [], '폼 → 제출 검증 실패 → 상담사 연결');
    state = (await store.session(t.id))!.state;
    const passed = state.msgs.find((m) => m.who === 'sys' && String(m.text).startsWith('상담사 연결'));
    assert.ok(String(passed?.text).includes('010-****-5678'), `디버그 줄에는 가린 모양: ${String(passed?.text)}`);
    assert.ok(state.trace.some((x) => x.kind === '검증' && x.text.includes('실패')), JSON.stringify(state.trace.slice(-4)));
  });
}

test('도구 응답의 실패 문구에 보낸 원문이 되돌아와도 폼 상태 · 화면 · 실행 기록에는 가린 모양으로 남는다', async () => {
  const { t, store, leaks } = await opened(true, 3);
  await t.say(SAID);
  const shown = await t.send({ type: 'form', values: { tel: PHONE } });
  const form = shown.messages.findLast((m) => m.type === 'form') as unknown as { formError?: { text: string } };
  assert.ok(String(form.formError?.text).startsWith('010-****-5678 는 확인되지 않아요.'), String(form.formError?.text));
  assert.deepEqual(await leaks(), []);
  assert.ok(!JSON.stringify((await store.session(t.id))!.state).includes('1234-5678'));
});

test('나라 번호를 붙인 휴대폰 번호(+82 …)도 가린다 — 말풍선 · 변수 · 실행 기록 · 통계 · 바깥 입력', async () => {
  for (const [said, tail] of [['+82 10-1234-5678 로 연락 주세요', '5678'], ['연락처 +821012345678', '5678'], ['+82 (0)10 1234 5678 입니다', '5678']] as const) {
    const { t, store, leaks } = await opened(false);
    await t.say(said);
    assert.deepEqual(await leaks(), [], said);
    const bubble = (await store.session(t.id))!.state.msgs.find((m) => m.who === 'me')!;
    assert.ok(String(bubble.text).includes(`****-${tail}`) || String(bubble.text).includes(`****${tail}`) || String(bubble.text).includes(`**** ${tail}`), String(bubble.text));
  }
  assert.equal(maskPrivate('+82 10-1234-5678'), '*** **-****-5678');
  assert.equal(labelPrivate('번호 +82 10-1234-5678 · *** **-****-5678 · ********5678 · *** (*)** **** 5678'), '번호 [휴대폰 번호] · [휴대폰 번호] · [휴대폰 번호] · [휴대폰 번호]');
  assert.equal(labelPrivate('카드 ************1234'), '카드 ************1234', '더 긴 별 줄은 휴대폰 이름표로 바꾸지 않는다');
  assert.equal(maskForModel('번호 +821012345678 입니다'), '번호 [휴대폰 번호] 입니다');
  assert.equal(maskPrivate('주문 +82 2026120300101'), '주문 +82 2026120300101', '휴대폰 꼴이 아니면 그대로');
});
