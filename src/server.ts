// 시작점: 환경 값을 읽고, 저장소를 열고, HTTP 서버를 띄운다.
import { buildApp } from './app.ts';
import { readConfig } from './config.ts';
import { MemoryStore } from './store/memory.ts';
import { MysqlStore } from './store/mysql.ts';
import type { Store } from './store/store.ts';

const config = readConfig();

/** DB 가 아직 뜨는 중일 수 있어 잠깐씩 기다리며 다시 붙는다 */
async function openStore(): Promise<Store> {
  if (config.store === 'memory') return new MemoryStore();
  for (let attempt = 1; ; attempt++) {
    try { return await MysqlStore.open(config.db); } catch (error) {
      if (attempt >= 30) throw error;
      console.log(`[runtime] DB 를 기다립니다(${attempt}/30): ${error instanceof Error ? error.message : error}`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

const store = await openStore();
const app = buildApp({ store, internalSecret: config.internalSecret, logger: true });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => { void app.close().then(() => store.close()).then(() => process.exit(0)); });
}

await app.listen({ host: config.host, port: config.port });
