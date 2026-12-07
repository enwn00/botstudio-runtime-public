import type { Snapshot } from '../snapshot.ts';
import { Conflict, type AiRunRecord, type SessionRecord, type Store } from './store.ts';

/** 메모리에만 두는 저장소 — 테스트와, DB 없이 띄워 볼 때 쓴다. 프로세스가 끝나면 사라진다. */
export class MemoryStore implements Store {
  private releases = new Map<string, Map<number, Snapshot>>();
  private sessions = new Map<string, SessionRecord>();
  /** `${model} ${hash}` → 벡터 */
  private vectorMap = new Map<string, Float32Array>();
  /** `${model} ${hash}` → 벡터를 넣은 시각(ms) */
  private vectorAt = new Map<string, number>();
  /** `${day} ${kind}` → 그날 사용량 */
  private usage = new Map<string, number>();
  /** 세션이 마지막으로 바뀐 시각(ms) */
  private touched = new Map<string, number>();
  /** 세션을 만든 시각(ms) */
  private created = new Map<string, number>();
  /** AI 봇 만들기 실행 기록 — 시각(createdAt · updatedAt)을 함께 들고 있다 */
  private aiRuns = new Map<string, AiRunRecord>();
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

  async removeOldReleases(botId: string, keep: number): Promise<number> {
    const byNumber = this.releases.get(botId);
    if (!byNumber) return 0;
    const newest = new Set([...byNumber.keys()].sort((a, b) => b - a).slice(0, Math.max(1, keep)));
    const pinned = new Set([...this.sessions.values()].filter((s) => s.botId === botId).map((s) => s.release));
    let removed = 0;
    for (const number of [...byNumber.keys()]) {
      if (newest.has(number) || pinned.has(number)) continue;
      byNumber.delete(number);
      removed++;
    }
    return removed;
  }

  async removeUnusedVectors(minAgeMs: number): Promise<number> {
    const used = new Set<string>();
    for (const byNumber of this.releases.values()) {
      for (const snapshot of byNumber.values()) (snapshot.knowledge?.chunks ?? []).forEach((c) => used.add(c.hash));
    }
    const before = this.now() - minAgeMs;
    let removed = 0;
    for (const key of [...this.vectorMap.keys()]) {
      const hash = key.slice(key.indexOf(' ') + 1);
      if (used.has(hash) || (this.vectorAt.get(key) ?? 0) > before) continue;
      this.vectorMap.delete(key);
      this.vectorAt.delete(key);
      removed++;
    }
    return removed;
  }

  async createSession(record: SessionRecord): Promise<void> {
    this.sessions.set(record.id, structuredClone(record));
    this.touched.set(record.id, this.now());
    this.created.set(record.id, this.now());
  }

  private withTimes(record: SessionRecord): SessionRecord {
    return { ...structuredClone(record), createdAt: this.created.get(record.id), updatedAt: this.touched.get(record.id) };
  }

  async session(id: string): Promise<SessionRecord | null> {
    const found = this.sessions.get(id);
    return found ? this.withTimes(found) : null;
  }

  async recentSessions(botId: string, limit: number, sinceMs = 0): Promise<SessionRecord[]> {
    return [...this.sessions.values()]
      .filter((s) => s.botId === botId && s.state.msgs.length > 0 && (this.touched.get(s.id) ?? 0) >= sinceMs)
      .sort((a, b) => (this.touched.get(b.id) ?? 0) - (this.touched.get(a.id) ?? 0))
      .slice(0, limit)
      .map((s) => this.withTimes(s));
  }

  async saveSession(record: SessionRecord): Promise<void> {
    const saved = this.sessions.get(record.id);
    if (!saved || saved.rev !== record.rev) throw new Conflict('다른 요청이 먼저 이 대화를 바꿨습니다.');
    // 시각(createdAt · updatedAt)은 저장소가 따로 들고 있으므로 받은 것에서 떼고 넣는다
    this.sessions.set(record.id, structuredClone({ id: record.id, botId: record.botId, release: record.release, rev: record.rev + 1, state: record.state }));
    this.touched.set(record.id, this.now());
  }

  async removeIdleSessions(idleMs: number): Promise<number> {
    const before = this.now() - idleMs;
    let removed = 0;
    for (const [id, at] of this.touched) {
      if (at >= before) continue;
      this.sessions.delete(id);
      this.touched.delete(id);
      this.created.delete(id);
      removed++;
    }
    return removed;
  }

  async close(): Promise<void> {}

  async createAiRun(record: AiRunRecord): Promise<void> {
    const at = this.now();
    this.aiRuns.set(record.id, structuredClone({ ...record, createdAt: at, updatedAt: at }));
  }

  async saveAiRun(record: AiRunRecord): Promise<void> {
    const saved = this.aiRuns.get(record.id);
    if (!saved) return;
    this.aiRuns.set(record.id, structuredClone({ ...record, createdAt: saved.createdAt, updatedAt: this.now() }));
  }

  async aiRun(id: string): Promise<AiRunRecord | null> {
    const found = this.aiRuns.get(id);
    return found ? structuredClone(found) : null;
  }

  async recentAiRuns(botId: string, limit: number): Promise<AiRunRecord[]> {
    return [...this.aiRuns.values()]
      .filter((r) => r.botId === botId)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || (a.id < b.id ? -1 : 1))
      .slice(0, Math.max(1, Math.floor(limit)))
      // 목록에 쓰는 칸만 — phase · report(있는지만)는 옛 기록 읽기(settledRun)가 본다
      .map((r) => ({ id: r.id, botId: r.botId, status: r.status, state: { prompt: r.state.prompt ?? '', waitingFor: r.state.waitingFor ?? null, phase: r.state.phase ?? null, report: r.state.report ? true : null }, createdAt: r.createdAt, updatedAt: r.updatedAt }));
  }

  async removeOldAiRuns(maxAgeMs: number): Promise<number> {
    const before = this.now() - maxAgeMs;
    let removed = 0;
    for (const [id, r] of this.aiRuns) {
      if ((r.updatedAt ?? 0) >= before) continue;
      this.aiRuns.delete(id);
      removed += 1;
    }
    return removed;
  }

  async vectors(model: string, hashes: string[]): Promise<Map<string, Float32Array>> {
    const out = new Map<string, Float32Array>();
    hashes.forEach((hash) => { const v = this.vectorMap.get(`${model} ${hash}`); if (v) out.set(hash, v.slice()); });
    return out;
  }

  async putVectors(model: string, entries: { hash: string; vector: Float32Array }[]): Promise<void> {
    entries.forEach(({ hash, vector }) => {
      const key = `${model} ${hash}`;
      if (this.vectorMap.has(key)) return;
      this.vectorMap.set(key, vector.slice());
      this.vectorAt.set(key, this.now());
    });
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
