// AI 봇 만들기 — 키는 내부 요청 머리로만 받고 어떤 로그에도 남지 않는다, Ollama 켜짐 확인
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { ollamaProbe } from '../src/ai-builder/keys.ts';
import { AI_LIMITS } from '../src/ai-builder/loop.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { SECRET, testKnowledge } from './helpers.ts';

/** 시험용 예시 키(실제 키가 아니다) */
const KEY = 'sk-ant-example-0000000000000000000000-abcd';

function appWithLog(aiBuilder?: Parameters<typeof buildApp>[0]['aiBuilder']) {
  const lines: string[] = [];
  const store = new MemoryStore();
  const app = buildApp({ store, internalSecret: SECRET, knowledge: testKnowledge(store), logger: { level: 'trace', stream: { write: (l: string) => { lines.push(l); } } }, aiBuilder });
  return { app, lines };
}

test('키가 실려 오면 끝 4자리만 알리고, 요청 · 오류 로그 어디에도 원문이 없다', async () => {
  const { app, lines } = appWithLog();
  // 로그가 머리를 통째로 남기는 경우에도 가려지는지 — 요청마다 머리를 찍는 훅을 하나 붙여 본다
  app.addHook('onRequest', async (request) => { request.log.info({ headers: request.headers }, '머리 찍기'); });

  const got = await app.inject({ method: 'GET', url: '/internal/ai-builder/status', headers: { 'x-internal-secret': SECRET, 'x-ai-key': KEY } });
  assert.equal(got.statusCode, 200);
  assert.deepEqual(got.json().key, { received: true, last4: 'abcd' });
  assert.ok(!got.body.includes(KEY));

  // 비밀이 틀린 요청(401)과 없는 주소(404)도
  await app.inject({ method: 'GET', url: '/internal/ai-builder/status', headers: { 'x-internal-secret': 'wrong', 'x-ai-key': KEY } });
  await app.inject({ method: 'POST', url: '/internal/none', headers: { 'x-internal-secret': SECRET, 'x-ai-key': KEY } });

  const log = lines.join('');
  assert.ok(log.includes('머리 찍기'), '로그가 실제로 남았는지');
  assert.ok(log.includes('[가림]'), '키 머리는 가림으로 바뀐다');
  assert.ok(!log.includes(KEY), '로그에 키 원문이 없다');
  assert.ok(!log.includes('example-0000'), '키의 조각도 없다');
});

test('키가 없거나 모양이 틀리면 받지 않은 것으로 본다', async () => {
  const { app } = appWithLog();
  for (const headers of [{}, { 'x-ai-key': 'not-a-key' }, { 'x-ai-key': 'sk-ant-short' }]) {
    const got = await app.inject({ method: 'GET', url: '/internal/ai-builder/status', headers: { 'x-internal-secret': SECRET, ...headers } });
    assert.deepEqual(got.json().key, { received: false, last4: null });
  }
  assert.equal((await app.inject({ method: 'GET', url: '/internal/ai-builder/status' })).statusCode, 401);
});

test('Ollama 가 답하면 켜짐, 꺼져 있거나 설정이 없으면 꺼짐', async () => {
  const server: Server = createServer((req, res) => { res.writeHead(req.url === '/api/tags' ? 200 : 404, { 'content-type': 'application/json' }); res.end('{"models":[]}'); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  try {
    const { app } = appWithLog({ ollamaUrl: `http://127.0.0.1:${port}/`, ollamaModel: 'qwen3:8b' });
    const on = await app.inject({ method: 'GET', url: '/internal/ai-builder/status', headers: { 'x-internal-secret': SECRET } });
    assert.deepEqual(on.json().ollama, { on: true, model: 'qwen3:8b' });
    // 새 실행에 붙는 한도도 함께 — 실행 기록의 limits 와 같은 값
    assert.deepEqual(on.json().limits, AI_LIMITS);
  } finally { server.close(); }

  const off = ollamaProbe({ ollamaUrl: 'http://127.0.0.1:9', ollamaModel: 'qwen3:8b' });
  assert.equal((await off()).on, false);
  const { app: none } = appWithLog();
  assert.equal((await none.inject({ method: 'GET', url: '/internal/ai-builder/status', headers: { 'x-internal-secret': SECRET } })).json().ollama.on, false);
});

test('켜짐 여부는 잠깐 기억해 둔다 — 매번 Ollama 를 부르지 않는다', async () => {
  let calls = 0;
  const probe = ollamaProbe({ ollamaUrl: 'http://ollama.test', ollamaModel: 'm', fetchImpl: (async () => { calls++; return new Response('{}'); }) as typeof fetch });
  await probe(); await probe();
  assert.equal(calls, 1);
});
