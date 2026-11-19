// 시작점: 환경 값을 읽고, 저장소를 열고, HTTP 서버를 띄운다. 무엇을 쓸지는 여기서만 정하고 buildApp 에 넘긴다.
import { buildApp } from './app.ts';
import { readConfig } from './config.ts';
import { startSessionSweeper } from './session-sweeper.ts';
import { MemoryStore } from './store/memory.ts';
import { MysqlStore } from './store/mysql.ts';
import type { Store } from './store/store.ts';

const config = readConfig();

/** DB 가 아직 뜨는 중일 수 있어 잠깐씩 기다리며 다시 붙는다 */
async function openStore(): Promise<Store> {
  if (config.store === 'memory') return new MemoryStore();
  for (let attempt = 1; ; attempt++) {
    try {
      return await MysqlStore.open(config.db);
    } catch (error) {
      if (attempt >= 30) throw error;
      console.log(`[runtime] DB 를 기다립니다(${attempt}/30): ${error instanceof Error ? error.message : error}`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

const store = await openStore();
const app = buildApp({
  store,
  internalSecret: config.internalSecret,
  logger: true,
  rateLimit: config.rateLimitPerMinute > 0 ? { max: config.rateLimitPerMinute, windowMs: 60_000 } : undefined,
  trustProxyHops: config.trustProxyHops,
});

const stopSweeper = config.sessionIdleHours > 0
  ? startSessionSweeper(store, { idleMs: config.sessionIdleHours * 3_600_000, everyMs: config.sessionSweepMinutes * 60_000, log: app.log })
  : () => {};

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    stopSweeper();
    void app.close().then(() => store.close()).then(() => process.exit(0));
  });
}

await app.listen({ host: config.host, port: config.port });
app.log.info(`호출 제한: ${config.rateLimitPerMinute > 0 ? `주소마다 1분에 ${config.rateLimitPerMinute}번` : '끔'} · 오래된 세션 정리: ${config.sessionIdleHours > 0 ? `${config.sessionIdleHours}시간 입력이 없으면 지움` : '끔'}`);
