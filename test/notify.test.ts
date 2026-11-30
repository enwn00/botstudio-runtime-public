// 대화 알림 — 새 대화 · 상담사 연결을 웹훅으로 보내는 규칙과, 대화 API 에서 실제로 부르는 것.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig } from '../src/config.ts';
import { slackEscape, stamp, WebhookNotifier, type WebhookNotifierOptions } from '../src/notify.ts';
import { fixture, serve, talk } from './helpers.ts';

const URL_SECRET = 'https://hooks.slack.com/services/T000/B000/secret-part';

/** 보낸 글을 모으는 가짜 웹훅 */
function hook(options: Partial<WebhookNotifierOptions> = {}, respond: () => Promise<Response> = async () => new Response('ok')) {
  const sent: { url: string; text: string }[] = [];
  const logs: string[] = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), text: (JSON.parse(String(init?.body)) as { text: string }).text });
    return respond();
  }) as typeof fetch;
  const notifier = new WebhookNotifier({ url: URL_SECRET, fetchFn, log: (m) => logs.push(m), ...options });
  return { notifier, sent, logs };
}

const START = { botId: 'b1', botName: '공유오피스', sessionId: 'abcdef1234', visitor: '203.0.113.7' };

test('새 대화와 상담사 연결을 대화 API 에서 알린다 — 봇 이름 · 대화 번호는 가고, 고객이 쓴 말은 가지 않는다', async () => {
  const { notifier, sent } = hook();
  const { app } = await serve(fixture(), undefined, undefined, { notifier });
  const t = await talk(app);
  await notifier.flush();

  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, URL_SECRET);
  const name = fixture().name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(sent[0].text, new RegExp(`^\\[${name}\\] 새 대화가 시작됐어요 — \\d+/\\d+\\(.\\) \\d\\d:\\d\\d · 대화 ${t.id.slice(0, 6)}$`));

  await t.say('상담사 연결해 주세요');
  await notifier.flush();

  assert.equal(sent.length, 2);
  assert.match(sent[1].text, /고객이 상담사 연결을 요청했어요/);
  assert.ok(!sent[1].text.includes('연결해 주세요'), '고객이 쓴 말은 보내지 않는다');
});

test('상담사 연결 뒤의 입력으로 다시 알리지 않는다 — 넘어간 순간에 한 번', async () => {
  const { notifier, sent } = hook({ events: ['handoff'] });
  const { app } = await serve(fixture(), undefined, undefined, { notifier });
  const t = await talk(app);
  await t.say('상담사 연결해 주세요');
  await t.say('여보세요').catch(() => undefined);
  await notifier.flush();

  assert.equal(sent.length, 1);
});

test('같은 주소가 조용한 시간 안에 다시 시작한 대화는 알리지 않는다 — 다른 주소 · 다른 봇 · 시간이 지나면 알린다', async () => {
  let now = Date.UTC(2026, 10, 30, 2, 0);
  const { notifier, sent } = hook({ quietMinutes: 30, now: () => now });

  notifier.sessionStarted(START);
  notifier.sessionStarted({ ...START, sessionId: 'second' });
  notifier.sessionStarted({ ...START, visitor: '198.51.100.1' });
  notifier.sessionStarted({ ...START, botId: 'b2' });
  now += 31 * 60_000;
  notifier.sessionStarted({ ...START, sessionId: 'later' });
  await notifier.flush();

  assert.deepEqual(sent.map((s) => s.text.split(' · 대화 ')[1]), ['abcdef', 'abcdef', 'abcdef', 'later'], '두 번째(같은 주소 · 같은 봇 · 30분 안)만 빠진다');
});

test('정한 봇 · 정한 일만 알린다', async () => {
  const { notifier, sent } = hook({ bots: ['b1'], events: ['handoff'] });

  notifier.sessionStarted(START);
  notifier.handedOff({ ...START, botId: 'b2' });
  notifier.handedOff(START);
  await notifier.flush();

  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /상담사 연결/);
});

test('한 시간 상한을 넘은 알림은 보내지 않고, 다음 시간의 첫 알림에 빠진 수를 붙인다', async () => {
  let now = Date.UTC(2026, 10, 30, 2, 0);
  const { notifier, sent } = hook({ perHour: 2, quietMinutes: 0, now: () => now });

  for (let i = 0; i < 5; i++) notifier.sessionStarted({ ...START, sessionId: `s${i}xxxx` });
  now += 61 * 60_000;
  notifier.handedOff(START);
  await notifier.flush();

  assert.equal(sent.length, 3);
  assert.match(sent[2].text, /앞서 3건은 한 시간 상한 2건에 걸려 알리지 않았어요/);
});

test('보내지 못해도 대화는 그대로이고, 기록에는 주소 없이 까닭만 남는다', async () => {
  const failing = hook({}, async () => new Response('no', { status: 403 }));
  const { app } = await serve(fixture(), undefined, undefined, { notifier: failing.notifier });
  const started = await app.inject({ method: 'POST', url: '/v1/bots/b1/sessions' });
  await failing.notifier.flush();

  assert.equal(started.statusCode, 201);
  assert.deepEqual(failing.logs, ['대화 알림을 보내지 못했습니다: HTTP 403']);

  const thrown = hook({}, async () => { throw Object.assign(new TypeError(`fetch failed ${URL_SECRET}`), { cause: { code: 'ENOTFOUND' } }); });
  thrown.notifier.handedOff(START);
  await thrown.notifier.flush();

  assert.deepEqual(thrown.logs, ['대화 알림을 보내지 못했습니다: TypeError ENOTFOUND']);
  assert.ok(!thrown.logs.join().includes('secret-part'));
});

test('봇 이름의 & < > 는 슬랙 문법으로 읽히지 않게 바꾸고, 시각은 그 시간대로 적는다', () => {
  assert.equal(slackEscape('A&B <@here> 봇'), 'A&amp;B &lt;@here&gt; 봇');
  assert.equal(stamp(Date.UTC(2026, 10, 30, 2, 5), 'Asia/Seoul'), '11/30(월) 11:05');
});

test('알림 설정 — 기본은 끔, 켜면 둘 다 알리고 같은 주소 30분 · 한 시간 30건', () => {
  const base = { INTERNAL_SECRET: 'x'.repeat(16) };
  assert.deepEqual(readConfig(base).notify, { url: '', bots: [], events: ['start', 'handoff'], quietMinutes: 30, perHour: 30 });

  const on = readConfig({ ...base, NOTIFY_WEBHOOK_URL: URL_SECRET, NOTIFY_BOTS: 'b1, b2', NOTIFY_EVENTS: 'handoff', NOTIFY_QUIET_MINUTES: '0', NOTIFY_PER_HOUR: '5' }).notify;
  assert.deepEqual(on, { url: URL_SECRET, bots: ['b1', 'b2'], events: ['handoff'], quietMinutes: 0, perHour: 5 });

  assert.throws(() => readConfig({ ...base, NOTIFY_WEBHOOK_URL: 'hooks.slack.com/secret-part' }), (e: Error) => /https:\/\//.test(e.message) && !e.message.includes('secret-part'));
  assert.throws(() => readConfig({ ...base, NOTIFY_WEBHOOK_URL: 'ftp://x/secret-part' }), (e: Error) => !e.message.includes('secret-part'));
  assert.throws(() => readConfig({ ...base, NOTIFY_EVENTS: 'start,visit' }), /모르는 값: visit/);
});
