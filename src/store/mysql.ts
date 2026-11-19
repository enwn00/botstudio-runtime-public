import mysql, { type Pool, type RowDataPacket } from 'mysql2/promise';
import type { Snapshot } from '../snapshot.ts';
import { Conflict, type SessionRecord, type Store } from './store.ts';

export interface MysqlConfig { host: string; port: number; user: string; password: string; database: string }

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS bot_releases (
    bot_id VARCHAR(40) NOT NULL,
    release_no INT UNSIGNED NOT NULL,
    snapshot JSON NOT NULL,
    received_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (bot_id, release_no)
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id CHAR(32) NOT NULL PRIMARY KEY,
    bot_id VARCHAR(40) NOT NULL,
    release_no INT UNSIGNED NOT NULL,
    rev INT UNSIGNED NOT NULL DEFAULT 0,
    state JSON NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY sessions_bot_created (bot_id, created_at)
  )`,
];

/** MySQL 저장소. 실행 서비스만 쓰는 DB 를 따로 둔다 — 설계 서비스의 DB 와 테이블을 나누지 않는다. */
export class MysqlStore implements Store {
  private pool: Pool;

  private constructor(pool: Pool) { this.pool = pool; }

  /** 연결하고 테이블이 없으면 만든다 */
  static async open(config: MysqlConfig): Promise<MysqlStore> {
    const pool = mysql.createPool({ ...config, connectionLimit: 10, charset: 'utf8mb4' });
    for (const sql of SCHEMA) await pool.query(sql);
    return new MysqlStore(pool);
  }

  async putRelease(snapshot: Snapshot): Promise<number> {
    await this.pool.execute(
      'INSERT INTO bot_releases (bot_id, release_no, snapshot) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE snapshot = VALUES(snapshot)',
      [snapshot.botId, snapshot.release, JSON.stringify(snapshot)],
    );
    const [rows] = await this.pool.execute<RowDataPacket[]>('SELECT MAX(release_no) AS current FROM bot_releases WHERE bot_id = ?', [snapshot.botId]);
    return Number(rows[0].current);
  }

  async currentRelease(botId: string): Promise<Snapshot | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>('SELECT snapshot FROM bot_releases WHERE bot_id = ? ORDER BY release_no DESC LIMIT 1', [botId]);
    return rows.length ? (rows[0].snapshot as Snapshot) : null;
  }

  async release(botId: string, release: number): Promise<Snapshot | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>('SELECT snapshot FROM bot_releases WHERE bot_id = ? AND release_no = ?', [botId, release]);
    return rows.length ? (rows[0].snapshot as Snapshot) : null;
  }

  async currentReleases(): Promise<Snapshot[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      'SELECT r.snapshot FROM bot_releases r JOIN (SELECT bot_id, MAX(release_no) AS latest FROM bot_releases GROUP BY bot_id) m ON m.bot_id = r.bot_id AND m.latest = r.release_no ORDER BY r.bot_id',
    );
    return rows.map((row) => row.snapshot as Snapshot);
  }

  async removeBot(botId: string): Promise<void> {
    await this.pool.execute('DELETE FROM bot_releases WHERE bot_id = ?', [botId]);
  }

  async createSession(record: SessionRecord): Promise<void> {
    await this.pool.execute('INSERT INTO sessions (id, bot_id, release_no, rev, state) VALUES (?, ?, ?, ?, ?)', [record.id, record.botId, record.release, record.rev, JSON.stringify(record.state)]);
  }

  async session(id: string): Promise<SessionRecord | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>('SELECT id, bot_id, release_no, rev, state FROM sessions WHERE id = ?', [id]);
    if (!rows.length) return null;
    const row = rows[0];
    return { id: row.id, botId: row.bot_id, release: Number(row.release_no), rev: Number(row.rev), state: row.state as SessionRecord['state'] };
  }

  async saveSession(record: SessionRecord): Promise<void> {
    const [result] = await this.pool.execute<mysql.ResultSetHeader>('UPDATE sessions SET state = ?, rev = rev + 1 WHERE id = ? AND rev = ?', [JSON.stringify(record.state), record.id, record.rev]);
    if (result.affectedRows !== 1) throw new Conflict('다른 요청이 먼저 이 대화를 바꿨습니다.');
  }

  async close(): Promise<void> { await this.pool.end(); }
}
