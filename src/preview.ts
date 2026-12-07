// 미리보기 대화 — 관리자 테스트 탭이 공개 전 초안으로 대화해 볼 때 쓴다(설계_MSA_전환.md 「관리자 테스트 탭」).
// 고객 대화와 달리 릴리스가 아니라 요청에 실려 온 초안 스냅샷으로 돌고, DB 에 남기지 않는다(서버가 다시 뜨면 새로 시작하면 된다).
import { randomUUID } from 'node:crypto';
import type { Session } from './engine/engine.ts';
import type { Bot } from './engine/types.ts';
import type { Snapshot } from './snapshot.ts';

/** snapshot 은 요청에 실려 온 초안 — 입력마다 이것으로 지식을 새로 만든다(한 입력 안의 중복 방지 캐시가 대화 내내 남지 않게) */
export interface PreviewRecord { id: string; bot: Bot; state: Session; snapshot: Snapshot; touchedAt: number; busy: boolean }

export interface PreviewOptions {
  /** 이 시간 동안 입력이 없으면 지운다 */
  idleMs?: number;
  /** 한꺼번에 들고 있는 미리보기 수. 넘으면 가장 오래 쉰 것부터 지운다 */
  max?: number;
  now?: () => number;
}

export class PreviewSessions {
  private readonly records = new Map<string, PreviewRecord>();
  private readonly idleMs: number;
  private readonly max: number;
  private readonly now: () => number;

  constructor({ idleMs = 60 * 60 * 1000, max = 200, now = Date.now }: PreviewOptions = {}) {
    this.idleMs = idleMs;
    this.max = max;
    this.now = now;
  }

  create(bot: Bot, state: Session, snapshot: Snapshot): PreviewRecord {
    this.sweep();
    while (this.records.size >= this.max) this.records.delete(this.records.keys().next().value!);
    const record: PreviewRecord = { id: 'p' + randomUUID().replaceAll('-', ''), bot, state, snapshot, touchedAt: this.now(), busy: false };
    this.records.set(record.id, record);
    return record;
  }

  /** 찾으면 「방금 썼다」로 표시하고 맨 뒤로 옮긴다(오래 쉰 것부터 지우려고) */
  get(id: string): PreviewRecord | undefined {
    this.sweep();
    const record = this.records.get(id);
    if (!record) return undefined;
    record.touchedAt = this.now();
    this.records.delete(id);
    this.records.set(id, record);
    return record;
  }

  /** 봇 테스트 창을 닫았을 때 — 있었으면 참 */
  delete(id: string): boolean { return this.records.delete(id); }

  get size(): number { return this.records.size; }

  private sweep(): void {
    const limit = this.now() - this.idleMs;
    for (const [id, record] of this.records) {
      if (record.touchedAt < limit) this.records.delete(id);
    }
  }
}
