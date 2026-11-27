import type { Snapshot } from '../snapshot.ts';
import { Conflict, type SessionRecord, type Store } from './store.ts';

/** 메모리에만 두는 저장소 — 테스트와, DB 없이 띄워 볼 때 쓴다. 프로세스가 끝나면 사라진다. */
export class MemoryStore implements Store {
  private releases = new Map<string, Map<number, Snapshot>>();
  private sessions = new Map<string, SessionRecord>();
  /** `${model} ${hash}` → 벡터 */
  private vectorMap = new Map<string, Float32Array>();
  /** `${day} ${kind}` → 그날 사용량 */
  private usage = new Map<string, number>();
  /** 세션이 마지막으로 바뀐 시각(ms) */
  private touched = new Map<string, number>();
  private now: () => number;

  /** now 는 지금 시각(ms)을 돌려준다 — 테스트가 시간을 흘려 보낼 때 바꿔 넣는다 */
  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  async putRelease(snapshot: Snapshot): Promise<number> {
    const byNumber = this.releases.get(snapshot.botId) ?? new Map<number, Snapshot>();
    byNumber.set(snapshot.release, structuredClone(snapshot));
    this.releases.set(snapshot.botId, byNumber);
    return Math.max(...byNumber.keys());
  }

  async currentRelease(botId: string): Promise<Snapshot | null> {
    const byNumber = this.releases.get(botId);
    if (!byNumber?.size) return null;
    return structuredClone(byNumber.get(Math.max(...byNumber.keys()))!);
  }

  async release(botId: string, release: number): Promise<Snapshot | null> {
    const found = this.releases.get(botId)?.get(release);
    return found ? structuredClone(found) : null;
  }

  async currentReleases(): Promise<Snapshot[]> {
    const out: Snapshot[] = [];
    for (const botId of [...this.releases.keys()].sort()) out.push((await this.currentRelease(botId))!);
    return out;
  }

  async removeBot(botId: string): Promise<void> {
    this.releases.delete(botId);
  }

  async createSession(record: SessionRecord): Promise<void> {
    this.sessions.set(record.id, structuredClone(record));
    this.touched.set(record.id, this.now());
  }

  async session(id: string): Promise<SessionRecord | null> {
    const found = this.sessions.get(id);
    return found ? structuredClone(found) : null;
  }

  async saveSession(record: SessionRecord): Promise<void> {
    const saved = this.sessions.get(record.id);
    if (!saved || saved.rev !== record.rev) throw new Conflict('다른 요청이 먼저 이 대화를 바꿨습니다.');
    this.sessions.set(record.id, structuredClone({ ...record, rev: record.rev + 1 }));
    this.touched.set(record.id, this.now());
  }

  async removeIdleSessions(idleMs: number): Promise<number> {
    const before = this.now() - idleMs;
    let removed = 0;
    for (const [id, at] of this.touched) {
      if (at >= before) continue;
      this.sessions.delete(id);
      this.touched.delete(id);
      removed++;
    }
    return removed;
  }

  async close(): Promise<void> {}

  async vectors(model: string, hashes: string[]): Promise<Map<string, Float32Array>> {
    const out = new Map<string, Float32Array>();
    hashes.forEach((hash) => { const v = this.vectorMap.get(`${model} ${hash}`); if (v) out.set(hash, v.slice()); });
    return out;
  }

  async putVectors(model: string, entries: { hash: string; vector: Float32Array }[]): Promise<void> {
    entries.forEach(({ hash, vector }) => { if (!this.vectorMap.has(`${model} ${hash}`)) this.vectorMap.set(`${model} ${hash}`, vector.slice()); });
  }

  async takeDaily(day: string, kind: string, limit: number): Promise<{ ok: boolean; used: number }> {
    const key = `${day} ${kind}`, used = this.usage.get(key) ?? 0;
    if (limit > 0 && used >= limit) return { ok: false, used };
    this.usage.set(key, used + 1);
    return { ok: true, used: used + 1 };
  }

  async daily(day: string): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const [key, used] of this.usage) {
      const [d, kind] = key.split(' ');
      if (d === day) out[kind] = used;
    }
    return out;
  }
}
