// 봇 로고 — 릴리스의 skin.logo 를 검사하고, 채팅 화면에는 주소만 알리고 그림은 따로 내준다
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { LOGO_MAX_BYTES } from '../src/logo.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { SECRET, fixture, testKnowledge } from './helpers.ts';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('example-png-body')]);
const logo = (over: Record<string, unknown> = {}) => ({ type: 'image/png', hash: 'abcdef0123456789', width: 120, height: 60, bytes: PNG.length, data: PNG.toString('base64'), ...over });

async function withRelease(skinLogo: unknown, release = 1) {
  const store = new MemoryStore();
  const app = buildApp({ store, internalSecret: SECRET, knowledge: testKnowledge(store) });
  const snapshot = { ...fixture(), release, skin: { ...fixture().skin, ...(skinLogo === undefined ? {} : { logo: skinLogo }) } };
  const put = await app.inject({ method: 'PUT', url: `/internal/bots/b1/releases/${release}`, headers: { 'x-internal-secret': SECRET }, payload: snapshot });
  return { app, put };
}

test('로고가 있으면 봇 정보에 주소 · 가로세로만 알리고, 그림은 따로 내준다', async () => {
  const { app, put } = await withRelease(logo());
  assert.equal(put.statusCode, 200, put.body);

  const info = (await app.inject({ method: 'GET', url: '/v1/bots/b1' })).json();
  assert.deepEqual(info.logo, { url: '/runtime/v1/bots/b1/logo?v=abcdef0123456789', width: 120, height: 60 });
  assert.equal(info.skin.logo, undefined, '그림 바이트는 설정 응답에 싣지 않는다');
  assert.equal(info.skin.brand, fixture().skin.brand);

  const img = await app.inject({ method: 'GET', url: '/v1/bots/b1/logo?v=abcdef0123456789' });
  assert.equal(img.statusCode, 200);
  assert.equal(img.headers['content-type'], 'image/png');
  assert.equal(img.headers['x-content-type-options'], 'nosniff');
  assert.match(String(img.headers['content-security-policy']), /sandbox/);
  assert.match(String(img.headers['cache-control']), /immutable/);
  assert.deepEqual(img.rawPayload, PNG);
  // 옛 판 주소는 짧게만 둔다
  assert.match(String((await app.inject({ method: 'GET', url: '/v1/bots/b1/logo?v=old' })).headers['cache-control']), /max-age=300/);
});

test('로고가 없는 봇은 그대로 — logo 는 null, 그림 주소는 404', async () => {
  const { app } = await withRelease(undefined);
  assert.equal((await app.inject({ method: 'GET', url: '/v1/bots/b1' })).json().logo, null);
  const img = await app.inject({ method: 'GET', url: '/v1/bots/b1/logo' });
  assert.equal(img.statusCode, 404);
  assert.equal(img.json().message, '이 챗봇에는 로고가 없어요.');
  assert.equal((await app.inject({ method: 'GET', url: '/v1/bots/none/logo' })).statusCode, 404);
});

test('릴리스의 로고 모양을 검사한다 — SVG · 머리가 다른 그림 · 너무 큰 그림은 받지 않는다', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
  const cases: [unknown, RegExp][] = [
    [logo({ type: 'image/svg+xml', data: svg }), /png · jpg · webp 만/],
    [logo({ data: svg }), /알린 종류와 다릅니다/],
    [logo({ data: Buffer.concat([PNG, Buffer.alloc(LOGO_MAX_BYTES)]).toString('base64') }), /256KB 까지/],
    [logo({ hash: '../x' }), /hash 의 모양/],
    [logo({ width: 0 }), /가로 · 세로/],
    [logo({ data: '***' }), /base64/],
    ['logo.png', /모양이 맞지 않습니다/],
  ];
  for (const [bad, message] of cases) {
    const { put } = await withRelease(bad);
    assert.equal(put.statusCode, 422, JSON.stringify(bad).slice(0, 80));
    assert.match(put.body, message);
  }
});
