// 오래된 대화 세션 정리. 고객이 떠난 대화는 다시 이어 갈 일이 없는데 DB 에 계속 쌓이므로, 정한 시간 동안 입력이 없던 세션을 지운다.
import type { Store } from './store/store.ts';

export interface SweepLog {
  info(message: string): void;
  error(message: string): void;
}

/** 한 번 찾아 지운다. 실패해도 던지지 않고 로그만 남긴다(다음 차례에 다시 한다). */
export async function sweepIdleSessions(store: Store, idleMs: number, log: SweepLog): Promise<number> {
  try {
    const removed = await store.removeIdleSessions(idleMs);
    if (removed > 0) log.info(`오래된 대화 세션 ${removed}개를 지웠습니다.`);
    return removed;
  } catch (error) {
    log.error(`오래된 대화 세션을 지우지 못했습니다: ${error instanceof Error ? error.message : String(error)}`);
    return 0;
  }
}

/**
 * 정한 간격으로 정리를 돌린다. 돌려준 함수를 부르면 멈춘다.
 * 타이머가 프로세스를 붙들지 않게 해서(unref) 서버를 끌 때 기다리지 않는다.
 */
export function startSessionSweeper(store: Store, { idleMs, everyMs, log }: { idleMs: number; everyMs: number; log: SweepLog }): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return; // 앞의 정리가 아직 끝나지 않았으면 이번 차례는 건너뛴다
    running = true;
    void sweepIdleSessions(store, idleMs, log).finally(() => { running = false; });
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
