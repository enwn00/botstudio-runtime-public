// 안전한 가져오기 — 도구 호출 · 이미지 대신 받기 · 웹 콘텐츠가 함께 쓰는 보호 장치. 바깥 사이트는 부르지 않는다(테스트 안에서 띄운 서버만).
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { FetchError, fetchSafe, isPublicAddress, setPrivateHosts, type FetchPolicy } from '../src/fetch/safe-fetch.ts';
import { mediaPath, mediaTarget, setMediaKey } from '../src/fetch/media.ts';
import { serve } from './helpers.ts';

let server: Server;
let port = 0;
/** 화면이 부르는 경로에서 앞단(/runtime)을 떼어 실행 서비스에 직접 보낸다 */
const direct = (path: string) => path.replace(/^\/runtime/, '');
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    switch (url.pathname) {
      case '/ok': res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<p>안녕</p>'); return;
      case '/json': res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ method: req.method })); return;
      case '/hop': res.writeHead(302, { location: `/hop${Number(url.searchParams.get('n') ?? 0) + 1 > 5 ? '' : `?n=${Number(url.searchParams.get('n') ?? 0) + 1}`}` }).end(); return;
      case '/to-ok': res.writeHead(301, { location: '/ok' }).end(); return;
      case '/to-localhost': res.writeHead(302, { location: `http://localhost:${port}/ok` }).end(); return;
      case '/see-other': res.writeHead(303, { location: '/json' }).end(); return;
      case '/big-length': res.writeHead(200, { 'content-type': 'text/html', 'content-length': String(5000) }).end('x'.repeat(5000)); return;
      case '/big-chunked': res.writeHead(200, { 'content-type': 'text/html' }); res.write('x'.repeat(3000)); res.end('y'.repeat(3000)); return;
      case '/bomb': { const z = gzipSync(Buffer.alloc(200_000)); res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }).end(z); return; }
      case '/gz': res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }).end(gzipSync('<p>압축</p>')); return;
      case '/slow': return; // 답하지 않는다
      case '/endless': { res.writeHead(200, { 'content-type': 'text/html' }); const tick = setInterval(() => { if (!res.write('x'.repeat(1024))) return; }, 5); res.on('close', () => clearInterval(tick)); return; }
      case '/echo': res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(req.headers)); return;
      case '/to-other-host': res.writeHead(307, { location: `http://localhost:${port}/echo` }).end(); return;
      case '/img.png': res.writeHead(200, { 'content-type': 'image/png' }).end(PNG); return;
      case '/img.svg': res.writeHead(200, { 'content-type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'); return;
      default: res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
after(() => { server.closeAllConnections(); server.close(); });
afterEach(() => setPrivateHosts([]));

const local = (path: string) => `http://127.0.0.1:${port}${path}`;
const POLICY: FetchPolicy = { hosts: 'any', connectTimeoutMs: 1000, timeoutMs: 1500, maxBytes: 4096 };
async function failsWith(promise: Promise<unknown>, reason: FetchError['reason']) {
  await assert.rejects(promise, (error: unknown) => error instanceof FetchError && error.reason === reason, `${reason} 로 실패해야 한다`);
}

test('공인 주소인지 — 사설 · 루프백 · 링크로컬 · CGNAT · 예약, IPv4 를 품은 IPv6 까지 막는다', () => {
  const blocked = ['10.0.0.1', '172.16.5.4', '172.31.255.255', '192.168.1.1', '127.0.0.1', '127.1.2.3', '169.254.169.254', '100.64.1.1', '0.0.0.0', '224.0.0.1', '240.0.0.1', '255.255.255.255', '198.18.0.1',
    '::', '::1', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::127.0.0.1', '64:ff9b::7f00:1', '64:ff9b::a00:1', '2002:7f00:1::1', '2001:db8::1', '2001::1', 'abc', ''];
  const open = ['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '2a00:1450:4001::200e', '::ffff:8.8.8.8', '64:ff9b::808:808'];
  for (const ip of blocked) assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of open) assert.equal(isPublicAddress(ip), true, ip);
});

test('사설 · 루프백 주소는 FETCH_PRIVATE_HOSTS 에 있을 때만 가져온다 — IP 그대로든 이름(localhost)이든', async () => {
  await failsWith(fetchSafe(local('/ok'), POLICY), 'private_address');
  await failsWith(fetchSafe(`http://localhost:${port}/ok`, POLICY), 'private_address');
  // 이름이 풀린 내부 IP 는 문구에 싣지 않는다(관리자 화면에 그대로 나가는 문구다)
  await assert.rejects(fetchSafe(`http://localhost:${port}/ok`, POLICY), (e: Error) => e.message.includes('localhost') && !/127\.0\.0\.1|::1/.test(e.message));
  setPrivateHosts(['127.0.0.1']);
  const got = await fetchSafe(local('/ok'), POLICY);
  assert.equal(got.status, 200);
  assert.equal(got.type, 'text/html');
  assert.equal(got.charset, 'utf-8');
  assert.equal(got.bytes.toString('utf8'), '<p>안녕</p>');
  await failsWith(fetchSafe(`http://localhost:${port}/ok`, POLICY), 'private_address'); // 허용한 것은 127.0.0.1 이지 localhost 가 아니다
});

test('http(s) 만, 사용자 정보가 든 주소는 받지 않는다', async () => {
  await failsWith(fetchSafe('ftp://example.test/a', POLICY), 'bad_url');
  await failsWith(fetchSafe('file:///etc/passwd', POLICY), 'bad_url');
  await failsWith(fetchSafe(`http://user:pass@127.0.0.1:${port}/ok`, POLICY), 'bad_url');
  await failsWith(fetchSafe('이건 주소가 아님', POLICY), 'bad_url');
});

test('허용 호스트만 — 리다이렉트한 곳도 다시 본다', async () => {
  setPrivateHosts(['127.0.0.1', 'localhost']);
  const allow: FetchPolicy = { ...POLICY, hosts: ['127.0.0.1'] };
  await failsWith(fetchSafe(`http://localhost:${port}/ok`, allow), 'host_not_allowed');
  await failsWith(fetchSafe(local('/to-localhost'), allow), 'host_not_allowed');
  const followed = await fetchSafe(local('/to-ok'), allow);
  assert.equal(followed.url, local('/ok'));
});

test('리다이렉트로 사설 주소에 닿으면 막는다 — 첫 주소가 허용돼도 다음 주소를 다시 검사', async () => {
  setPrivateHosts(['127.0.0.1']); // localhost 는 허용하지 않았다
  await failsWith(fetchSafe(local('/to-localhost'), POLICY), 'private_address');
});

test('리다이렉트는 3번까지, 303 은 GET 으로 바꾼다', async () => {
  setPrivateHosts(['127.0.0.1']);
  await failsWith(fetchSafe(local('/hop'), POLICY), 'too_many_redirects');
  const got = await fetchSafe(local('/see-other'), { ...POLICY, method: 'POST', body: '{}' });
  assert.deepEqual(JSON.parse(got.bytes.toString()), { method: 'GET' });
});

test('크기 상한 — 길이를 밝힌 것은 바로, 밝히지 않은 것은 읽다가 끊는다. 압축은 푼 뒤의 크기로 센다', async () => {
  setPrivateHosts(['127.0.0.1']);
  await failsWith(fetchSafe(local('/big-length'), POLICY), 'too_large');
  await failsWith(fetchSafe(local('/big-chunked'), POLICY), 'too_large');
  await failsWith(fetchSafe(local('/bomb'), POLICY), 'too_large');
  assert.equal((await fetchSafe(local('/gz'), POLICY)).bytes.toString('utf8'), '<p>압축</p>');
});

test('내용 종류를 확인한다', async () => {
  setPrivateHosts(['127.0.0.1']);
  await failsWith(fetchSafe(local('/ok'), { ...POLICY, types: (t) => t === 'application/json' }), 'bad_type');
  assert.equal((await fetchSafe(local('/json'), { ...POLICY, types: (t) => t === 'application/json' })).status, 200);
});

test('정한 시간 안에 받지 못하면 끊는다', async () => {
  setPrivateHosts(['127.0.0.1']);
  const started = Date.now();
  await failsWith(fetchSafe(local('/slow'), { ...POLICY, timeoutMs: 300 }), 'timeout');
  assert.ok(Date.now() - started < 1500);
});

test('대신 받기 주소 — 실행 서비스가 서명한 주소만 원래 주소로 읽힌다', () => {
  setMediaKey('media-key:test');
  const path = mediaPath('https://img.example.test/a.png');
  const q = new URL(path, 'http://x').searchParams;
  assert.match(path, /^\/runtime\/v1\/media\?u=[A-Za-z0-9_-]+&s=[0-9a-f]{32}$/, '화면이 부르는 경로(/runtime 을 실행 서비스의 /v1 로 넘긴다)');
  assert.equal(mediaTarget(q.get('u'), q.get('s')), 'https://img.example.test/a.png');
  assert.equal(mediaTarget(q.get('u'), '0'.repeat(32)), null, '서명이 틀리면 null');
  assert.equal(mediaTarget(Buffer.from('https://evil.example.test/x.png').toString('base64url'), q.get('s')), null, '주소를 바꾸면 서명이 맞지 않는다');
  for (const bad of ['javascript:alert(1)', 'data:image/png;base64,AAAA', '/relative.png', 'https://a.test/"onerror=x', 'https://a.test/' + 'a'.repeat(2100)]) assert.equal(mediaPath(bad), '', bad);
});

test('GET /v1/media — 이미지를 흘려보내고 캐시 · 보안 머리말을 붙인다. SVG · 틀린 서명은 받지 않는다', async () => {
  const { app } = await serve(null, undefined, undefined, { fetchPrivateHosts: ['127.0.0.1'] });
  const png = await app.inject({ method: 'GET', url: direct(mediaPath(local('/img.png'))) });
  assert.equal(png.statusCode, 200);
  assert.equal(png.headers['content-type'], 'image/png');
  assert.equal(png.headers['cache-control'], 'public, max-age=86400');
  assert.equal(png.headers['content-security-policy'], "default-src 'none'; sandbox");
  assert.equal(png.headers['x-content-type-options'], 'nosniff');
  assert.deepEqual(png.rawPayload, PNG);
  assert.equal((await app.inject({ method: 'GET', url: direct(mediaPath(local('/img.svg'))) })).statusCode, 502, 'SVG 는 받지 않는다');
  assert.equal((await app.inject({ method: 'GET', url: direct(mediaPath(local('/nothing.png'))) })).statusCode, 502);
  const forged = `/v1/media?u=${Buffer.from(local('/img.png')).toString('base64url')}&s=${'0'.repeat(32)}`;
  assert.equal((await app.inject({ method: 'GET', url: forged })).statusCode, 404);
  assert.equal((await app.inject({ method: 'GET', url: '/v1/media' })).statusCode, 404);
});

test('대신 받기는 사설 주소 허용이 없으면 사설 주소의 이미지를 가져오지 않는다', async () => {
  const { app } = await serve(null);
  assert.equal((await app.inject({ method: 'GET', url: direct(mediaPath(local('/img.png'))) })).statusCode, 502);
});

test('대신 받기의 호출 제한은 대화 API 와 따로 센다', async () => {
  const { app } = await serve(null, undefined, undefined, { fetchPrivateHosts: ['127.0.0.1'], mediaRateLimit: { max: 2, windowMs: 60_000 }, rateLimit: { max: 100, windowMs: 60_000 } });
  const url = direct(mediaPath(local('/img.png')));
  assert.equal((await app.inject({ method: 'GET', url })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url })).statusCode, 200);
  const third = await app.inject({ method: 'GET', url });
  assert.equal(third.statusCode, 429);
  assert.ok(third.headers['retry-after']);
  assert.equal((await app.inject({ method: 'GET', url: '/v1/bots' })).statusCode, 200, '대화 API 는 그대로 된다');
});

const openConnections = () => new Promise<number>((resolve) => server.getConnections((_e, n) => resolve(n)));
async function settled(expect: number, ms = 1500): Promise<number> {
  const until = Date.now() + ms;
  let n = await openConnections();
  while (n !== expect && Date.now() < until) { await new Promise((r) => setTimeout(r, 50)); n = await openConnections(); }
  return n;
}

test('상한을 넘어 끊으면 상대 서버와의 연결도 닫는다(끝없이 흘려보내는 서버)', async () => {
  setPrivateHosts(['127.0.0.1']);
  await failsWith(fetchSafe(local('/endless'), { ...POLICY, maxBytes: 20_000, timeoutMs: 3000 }), 'too_large');
  assert.equal(await settled(0), 0, '상대 서버 쪽 연결이 남지 않는다');
});

test('받는 쪽이 도중에 닫아도(브라우저가 이미지를 받다 닫는 경우) 상대 서버와의 연결을 닫는다', async () => {
  setPrivateHosts(['127.0.0.1']);
  const { openSafe } = await import('../src/fetch/safe-fetch.ts');
  const got = await openSafe(local('/endless'), { ...POLICY, maxBytes: 10_000_000, timeoutMs: 5000 });
  await new Promise((r) => got.body.once('data', r));
  got.body.destroy();
  assert.equal(await settled(0), 0);
});

test('사설 주소 허용은 「호스트:포트」로 그 포트만 열 수 있다', async () => {
  setPrivateHosts([`127.0.0.1:${port}`]);
  assert.equal((await fetchSafe(local('/ok'), POLICY)).status, 200);
  setPrivateHosts(['127.0.0.1:1']);
  await failsWith(fetchSafe(local('/ok'), POLICY), 'private_address');
  setPrivateHosts([`localhost:${port}`]);
  assert.equal((await fetchSafe(`http://localhost:${port}/ok`, POLICY)).status, 200, '이름으로 적은 호스트:포트도 된다');
});

test('리다이렉트로 호스트가 바뀌면 accept 말고는 머리말을 넘기지 않는다', async () => {
  setPrivateHosts(['127.0.0.1', 'localhost']);
  const got = await fetchSafe(local('/to-other-host'), { ...POLICY, headers: { accept: 'application/json', authorization: 'Bearer secret', 'x-token': 't' } });
  const seen = JSON.parse(got.bytes.toString()) as Record<string, string>;
  assert.equal(seen.accept, 'application/json');
  assert.equal(seen.authorization, undefined);
  assert.equal(seen['x-token'], undefined);
  const same = JSON.parse((await fetchSafe(local('/echo'), { ...POLICY, headers: { 'x-token': 't' } })).bytes.toString()) as Record<string, string>;
  assert.equal(same['x-token'], 't', '같은 호스트로 부를 때는 그대로');
});
