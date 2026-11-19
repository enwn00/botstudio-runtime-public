// 실행 서비스가 가진 데이터: 받은 스냅샷(릴리스)과 대화 세션. 저장 방식은 이 모양 뒤에 숨긴다(테스트는 메모리, 실제는 MySQL).
import type { Session } from '../engine/engine.ts';
import type { Snapshot } from '../snapshot.ts';

export interface SessionRecord {
  id: string;
  botId: string;
  /** 대화를 시작할 때의 릴리스. 도중에 새로 공개돼도 하던 대화는 이 버전으로 끝낸다 */
  release: number;
  /** 저장할 때마다 1씩 오른다. 같은 세션에 입력 둘이 동시에 오면 늦은 쪽이 거절된다 */
  rev: number;
  state: Session;
}

/** 다른 요청이 먼저 이 세션을 바꿨다 */
export class Conflict extends Error {}

export interface Store {
  /** 릴리스를 저장한다(같은 번호를 다시 보내면 덮어쓴다). 지금 고객에게 나가는 릴리스 번호를 돌려준다 */
  putRelease(snapshot: Snapshot): Promise<number>;
  /** 번호가 가장 큰 릴리스 */
  currentRelease(botId: string): Promise<Snapshot | null>;
  release(botId: string, release: number): Promise<Snapshot | null>;
  /** 봇마다 지금 나가는 릴리스 */
  currentReleases(): Promise<Snapshot[]>;
  /** 봇을 내린다 — 릴리스를 모두 지운다. 하던 대화는 더 이어 가지 못한다 */
  removeBot(botId: string): Promise<void>;
  createSession(record: SessionRecord): Promise<void>;
  session(id: string): Promise<SessionRecord | null>;
  /** record.rev 가 저장된 것과 같을 때만 저장하고 rev 를 올린다. 다르면 Conflict */
  saveSession(record: SessionRecord): Promise<void>;
  /** 마지막으로 바뀐 지 idleMs 가 넘은 대화 세션을 지운다. 지운 수를 돌려준다 */
  removeIdleSessions(idleMs: number): Promise<number>;
  close(): Promise<void>;
}
