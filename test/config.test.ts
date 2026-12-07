// 환경 값 읽기 — 기본값, 숫자 검사, 비밀 길이.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig } from '../src/config.ts';

const SECRET = { INTERNAL_SECRET: 'x'.repeat(16) };

test('비어 있는 값은 기본값으로 채운다 — 호출 제한은 켜고, 세션 정리는 끈다', () => {
  const config = readConfig(SECRET);

  assert.equal(config.port, 3000);
  assert.equal(config.store, 'mysql');
  assert.equal(config.db.database, 'botstudio_runtime');
  assert.equal(config.rateLimitPerMinute, 120);
  assert.equal(config.trustProxyHops, 0);
  assert.equal(config.sessionIdleHours, 0);
  assert.equal(config.sessionSweepMinutes, 10);
  assert.equal(config.releaseKeep, 5, '옛 릴리스는 봇마다 다섯 개만 남긴다');
});

test('넣은 값을 숫자로 읽는다', () => {
  const config = readConfig({ ...SECRET, PORT: '8080', RATE_LIMIT_PER_MINUTE: '0', TRUST_PROXY_HOPS: '1', SESSION_IDLE_HOURS: '72', SESSION_SWEEP_MINUTES: '5', STORE: 'memory' });

  assert.equal(config.port, 8080);
  assert.equal(config.store, 'memory');
  assert.equal(config.rateLimitPerMinute, 0);
  assert.equal(config.trustProxyHops, 1);
  assert.equal(config.sessionIdleHours, 72);
  assert.equal(config.sessionSweepMinutes, 5);
  assert.equal(readConfig({ ...SECRET, RELEASE_KEEP: '0' }).releaseKeep, 0, '0 이면 지우지 않는다');
});

test('숫자가 아니거나 음수인 값은 어느 값이 틀렸는지 말하고 멈춘다', () => {
  assert.throws(() => readConfig({ ...SECRET, RATE_LIMIT_PER_MINUTE: '많이' }), /RATE_LIMIT_PER_MINUTE 는 0 이상의 정수/);
  assert.throws(() => readConfig({ ...SECRET, SESSION_IDLE_HOURS: '-1' }), /SESSION_IDLE_HOURS 는 0 이상의 정수/);
  assert.throws(() => readConfig({ ...SECRET, SESSION_SWEEP_MINUTES: '0' }), /SESSION_SWEEP_MINUTES 는 1 이상/);
  assert.throws(() => readConfig({ ...SECRET, AI_BUILDER_HISTORY_DAYS: '0' }), /AI_BUILDER_HISTORY_DAYS 는 1 이상/);
  assert.equal(readConfig({ ...SECRET }).aiBuilderHistoryDays, 30);
  assert.equal(readConfig({ ...SECRET, AI_BUILDER_HISTORY_DAYS: '7' }).aiBuilderHistoryDays, 7);
});

test('내부 비밀이 16자보다 짧으면 멈춘다', () => {
  assert.throws(() => readConfig({ INTERNAL_SECRET: 'short' }), /INTERNAL_SECRET 을 16자 이상/);
  assert.throws(() => readConfig({}), /INTERNAL_SECRET/);
});

test('바깥 호출 — 도구 허용 호스트 · 사설 주소 허용은 기본이 비어 있고(아무 데도 가지 않음), 이미지 대신 받기는 1분 600번', () => {
  const config = readConfig(SECRET);
  assert.deepEqual(config.toolAllowedHosts, []);
  assert.deepEqual(config.fetchPrivateHosts, [], '운영에서 값을 빠뜨려도 사설 주소로 가지 않는다');
  assert.equal(config.mediaRateLimitPerMinute, 600);
  const given = readConfig({ ...SECRET, TOOL_ALLOWED_HOSTS: 'api.example.test, host.docker.internal', FETCH_PRIVATE_HOSTS: ' host.docker.internal ,', MEDIA_RATE_LIMIT_PER_MINUTE: '0' });
  assert.deepEqual(given.toolAllowedHosts, ['api.example.test', 'host.docker.internal']);
  assert.deepEqual(given.fetchPrivateHosts, ['host.docker.internal']);
  assert.equal(given.mediaRateLimitPerMinute, 0);
});

test('LLM_PROVIDER=ollama — 모델은 비우면 qwen3:8b, 기다리는 시간은 더 길게, 인텐트 보조 · 이어지는 질문도 켜진다(키 없이)', () => {
  const config = readConfig({ ...SECRET, LLM_PROVIDER: 'ollama', OLLAMA_URL: 'http://192.168.0.9:11434' });
  assert.equal(config.llm.provider, 'ollama');
  assert.equal(config.llm.model, 'qwen3:8b');
  assert.equal(config.llm.timeoutMs, 40_000);
  assert.equal(config.llm.intentAssist, true);
  assert.equal(config.llm.followUp, true);
  assert.equal(config.embedding.ollamaUrl, 'http://192.168.0.9:11434');
  assert.equal(readConfig({ ...SECRET, LLM_PROVIDER: 'ollama', LLM_MODEL: 'qwen3:4b', LLM_TIMEOUT_MS: '60000' }).llm.model, 'qwen3:4b');
  assert.equal(readConfig(SECRET).llm.provider, 'extractive', '기본은 지금처럼 — 키가 없으면 조각 옮기기');
  assert.equal(readConfig(SECRET).llm.model, 'claude-opus-5-5');
});
