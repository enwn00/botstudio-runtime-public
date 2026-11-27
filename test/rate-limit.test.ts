// 대화 API 호출 제한 — 세는 규칙과, HTTP 에서 429 로 거절하는 것.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { RateLimiter } from '../src/rate-limit.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { fixture, SECRET, testKnowledge } from './helpers.ts';

test('창 안에서는 정한 횟수까지만 받고, 창이 지나면 다시 받는다', () => {
  let now = 0;
  const limiter = new RateLimiter({ max: 2, windowMs: 60_000, now: () => now });

  const first = limiter.take('a'), second = limiter.take('a'), third = limiter.take('a');
  now = 45_000;
  const stillBlocked = limiter.take('a');
  now = 60_000;
  const nextWindow = limiter.take('a');

  assert.deepEqual(first, { allowed: true, remaining: 1 });
  assert.deepEqual(second, { allowed: true, remaining: 0 });
  assert.deepEqual(third, { allowed: false, retryAfterSeconds: 60 });
  assert.deepEqual(stillBlocked, { allowed: false, retryAfterSeconds: 15 });
  assert.deepEqual(nextWindow, { allowed: true, remaining: 1 });
});

test('주소마다 따로 센다', () => {
  const limiter = new RateLimiter({ max: 1, windowMs: 60_000, now: () => 0 });

  assert.equal(limiter.take('a').allowed, true);
  assert.equal(limiter.take('b').allowed, true);
  assert.equal(limiter.take('a').allowed, false);
});

test('횟수 · 창 길이가 틀리면 만들지 않는다', () => {
  assert.throws(() => new RateLimiter({ max: 0, windowMs: 1000 }), /1 이상의 정수/);
  assert.throws(() => new RateLimiter({ max: 1, windowMs: 0 }), /0보다 커야/);
});

test('대화 API 를 한도보다 많이 부르면 429 와 사람이 읽을 문장, Retry-After 를 돌려준다', async () => {
  const store = new MemoryStore();
  const app = buildApp({ store, knowledge: testKnowledge(store), internalSecret: SECRET, rateLimit: { max: 2, windowMs: 60_000 } });

  const responses = [];
  for (let i = 0; i < 3; i++) responses.push(await app.inject({ method: 'GET', url: '/v1/bots' }));

  assert.deepEqual(responses.map((r) => r.statusCode), [200, 200, 429]);
  assert.deepEqual(responses[2].json(), { message: '잠시 요청이 너무 많아요. 조금 뒤에 다시 시도해 주세요.' });
  assert.equal(responses[2].headers['retry-after'], '60');
  await app.close();
});

test('호출 제한은 대화 API 에만 건다 — 내부 API 와 상태 확인은 세지 않는다', async () => {
  const store = new MemoryStore();
  const app = buildApp({ store, knowledge: testKnowledge(store), internalSecret: SECRET, rateLimit: { max: 1, windowMs: 60_000 } });
  const snapshot = fixture();
  const headers = { 'x-internal-secret': SECRET };

  const puts = [];
  for (let release = 1; release <= 3; release++) {
    puts.push(await app.inject({ method: 'PUT', url: `/internal/bots/b1/releases/${release}`, headers, payload: { ...snapshot, release } }));
  }
  const health = [await app.inject({ method: 'GET', url: '/health' }), await app.inject({ method: 'GET', url: '/health' })];
  const chat = [await app.inject({ method: 'GET', url: '/v1/bots/b1' }), await app.inject({ method: 'GET', url: '/v1/bots/b1' })];

  assert.deepEqual(puts.map((r) => r.statusCode), [200, 200, 200]);
  assert.deepEqual(health.map((r) => r.statusCode), [200, 200]);
  assert.deepEqual(chat.map((r) => r.statusCode), [200, 429]);
  await app.close();
});

test('프록시 뒤에 있다고 정하면 X-Forwarded-For 의 고객 주소마다 센다', async () => {
  const store = new MemoryStore();
  const app = buildApp({ store, knowledge: testKnowledge(store), internalSecret: SECRET, rateLimit: { max: 1, windowMs: 60_000 }, trustProxyHops: 1 });
  const from = (ip: string) => app.inject({ method: 'GET', url: '/v1/bots', headers: { 'x-forwarded-for': ip } });

  const statuses = [(await from('203.0.113.1')).statusCode, (await from('203.0.113.2')).statusCode, (await from('203.0.113.1')).statusCode];

  assert.deepEqual(statuses, [200, 200, 429]);
  await app.close();
});
