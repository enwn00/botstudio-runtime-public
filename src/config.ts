// 환경 값. 비밀과 DB 접속 정보는 코드에 두지 않고 환경에서 받는다.
import type { MysqlConfig } from './store/mysql.ts';

export interface Config {
  host: string;
  port: number;
  internalSecret: string;
  store: 'mysql' | 'memory';
  db: MysqlConfig;
  /** 대화 API(/v1/*)를 한 사람(주소)이 1분에 부를 수 있는 횟수. 0 이면 제한하지 않는다 */
  rateLimitPerMinute: number;
  /** 앞에 둔 프록시의 수. 1 이상이면 X-Forwarded-For 에서 고객 주소를 읽는다(호출 제한에 쓴다) */
  trustProxyHops: number;
  /** 이 시간 동안 아무 입력이 없던 대화 세션을 지운다. 0 이면 지우지 않는다 */
  sessionIdleHours: number;
  /** 오래된 세션을 몇 분마다 찾아 지우는지 */
  sessionSweepMinutes: number;
}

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
    rateLimitPerMinute: Number(env.RATE_LIMIT_PER_MINUTE ?? 120),
    trustProxyHops: Number(env.TRUST_PROXY_HOPS ?? 0),
    // 대화 기록이 아직 없으므로(R5) 세션을 지우면 그 대화는 다시 볼 수 없다 — 그래서 기본은 끔
    sessionIdleHours: Number(env.SESSION_IDLE_HOURS ?? 0),
    sessionSweepMinutes: Number(env.SESSION_SWEEP_MINUTES ?? 10),
  };
}
