// 환경 값. 비밀과 DB 접속 정보는 코드에 두지 않고 환경에서 받는다.
import type { MysqlConfig } from './store/mysql.ts';

export interface Config { host: string; port: number; internalSecret: string; store: 'mysql' | 'memory'; db: MysqlConfig }

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const internalSecret = env.INTERNAL_SECRET ?? '';
  if (internalSecret.length < 16) throw new Error('INTERNAL_SECRET 을 16자 이상으로 넣어 주세요(설계 서비스와 같은 값).');
  return {
    host: env.HOST ?? '0.0.0.0',
    port: Number(env.PORT ?? 3000),
    internalSecret,
    store: env.STORE === 'memory' ? 'memory' : 'mysql',
    db: {
      host: env.RUNTIME_DB_HOST ?? '127.0.0.1',
      port: Number(env.RUNTIME_DB_PORT ?? 3306),
      user: env.RUNTIME_DB_USER ?? 'runtime',
      password: env.RUNTIME_DB_PASSWORD ?? '',
      database: env.RUNTIME_DB_NAME ?? 'botstudio_runtime',
    },
  };
}
