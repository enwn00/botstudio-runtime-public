// 공개 채널의 고객 식별 토큰(시연 요청 14) — 서명 · 봇 · 만료 · 수명 · 값 모양을 본 뒤에만 sys_customer_id 로 넣는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CUSTOMER_TOKEN_MAX_SEC, signCustomerToken, verifyCustomerToken } from '../src/customer-token.ts';
import { readConfig } from '../src/config.ts';
import { fixture, serve, SECRET } from './helpers.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { testKnowledge } from './helpers.ts';

// 예시 키 — 실제 값이 아니다
const KEY = 'example-customer-token-key-0123456789';
const NOW = Date.UTC(2026, 11, 8, 3, 0, 0);
const sec = Math.floor(NOW / 1000);
const token = (over: Partial<{ bot: string; sub: string; exp: number }> = {}, key = KEY) => signCustomerToken(key, { bot: 'b1', sub: 'M2612070001', exp: sec + 600, ...over });

test('토큰 검증 — 맞는 토큰만 id 를 돌려주고, 틀린 까닭을 가른다', () => {
  assert.deepEqual(verifyCustomerToken(token(), KEY, 'b1', NOW), { ok: true, id: 'M2612070001' });
  assert.deepEqual(verifyCustomerToken(token({}, 'other-key-other-key-other-key-0000'), KEY, 'b1', NOW), { ok: false, why: 'signature' });
  assert.deepEqual(verifyCustomerToken(token({ bot: 'b2' }), KEY, 'b1', NOW), { ok: false, why: 'bot' }, '다른 봇에 준 토큰은 쓰지 못한다');
  assert.deepEqual(verifyCustomerToken(token({ exp: sec - 1 }), KEY, 'b1', NOW), { ok: false, why: 'expired' });
  assert.deepEqual(verifyCustomerToken(token({ exp: sec + CUSTOMER_TOKEN_MAX_SEC + 60 }), KEY, 'b1', NOW), { ok: false, why: 'too_long' }, '하루 넘는 토큰은 받지 않는다');
  assert.deepEqual(verifyCustomerToken(token({ sub: '홍길동 <script>' }), KEY, 'b1', NOW), { ok: false, why: 'id' });
  for (const bad of ['', 'abc', 'a.b.c', 42, null, 'x'.repeat(700)]) assert.equal(verifyCustomerToken(bad, KEY, 'b1', NOW).ok, false, String(bad));
  // 서명은 그대로 두고 내용만 바꾼 토큰
  const [, mac] = token().split('.');
  const forged = `${Buffer.from(JSON.stringify({ bot: 'b1', sub: 'ADMIN', exp: sec + 600 })).toString('base64url')}.${mac}`;
  assert.deepEqual(verifyCustomerToken(forged, KEY, 'b1', NOW), { ok: false, why: 'signature' });
});

test('설정 — 비우면 끔, 넣으면 32자 이상', () => {
  const base = { INTERNAL_SECRET: SECRET };
  assert.equal(readConfig(base).customerTokenSecret, '');
  assert.equal(readConfig({ ...base, CUSTOMER_TOKEN_SECRET: KEY }).customerTokenSecret, KEY);
  assert.throws(() => readConfig({ ...base, CUSTOMER_TOKEN_SECRET: 'short' }), /32자 이상/);
});

async function open(body: Record<string, unknown>, customerTokenSecret = KEY) {
  const store = new MemoryStore();
  const { app } = await serve(fixture(), store, testKnowledge(store), { customerTokenSecret });
  const res = await app.inject({ method: 'POST', url: '/v1/bots/b1/sessions', payload: body });
  assert.equal(res.statusCode, 201, res.body);
  return (await store.session(res.json().sessionId))!.state.vars;
}

test('대화 시작 — 맞는 토큰이면 sys_customer_id, 틀리거나 키가 없으면 비운 채 대화는 연다', async () => {
  const live = (over: Partial<{ bot: string; sub: string; exp: number }> = {}) => signCustomerToken(KEY, { bot: 'b1', sub: 'C-1001', exp: Math.floor(Date.now() / 1000) + 600, ...over });
  assert.equal((await open({ customerToken: live() })).sys_customer_id, 'C-1001');
  assert.equal((await open({ customerToken: live({ bot: 'b2' }) })).sys_customer_id, undefined);
  assert.equal((await open({ customerToken: 'garbage' })).sys_customer_id, undefined);
  assert.equal((await open({ customerToken: live() }, '')).sys_customer_id, undefined, '키가 없으면 토큰을 읽지 않는다');
  const both = await open({ customerToken: live(), startCode: 'promo' });
  assert.equal(both.sys_customer_id, 'C-1001');
});
