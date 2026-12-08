import mysql, { type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import type { Snapshot } from '../snapshot.ts';
import { eventsOf, factsOf, type StatsRows } from '../stats.ts';
import type { SessionOutcome } from '../conversation.ts';
import { Conflict, joinRich, type AiRunRecord, splitRich, type SessionRecord, type Store } from './store.ts';

export interface MysqlConfig { host: string; port: number; user: string; password: string; database: string }

/** 한 번에 지우는 세션 수 — 오래 잠그지 않게 나눠 지운다 */
const REMOVE_BATCH = 1000;

/**
 * 테이블을 만들고 바꾸는 단계. 순서대로 한 번씩만 실행하고, 어디까지 했는지 schema_migrations 에 적는다.
 * 이미 나간 단계는 고치지 않는다 — 바꿀 것이 생기면 맨 뒤에 새 단계를 붙인다.
 */
type Step = string | ((connection: PoolConnection) => Promise<void>);
const schemaSteps = (t: Tables): Step[] => [
  `CREATE TABLE IF NOT EXISTS ${t.releases} (
    bot_id VARCHAR(40) NOT NULL,
    release_no INT UNSIGNED NOT NULL,
    snapshot JSON NOT NULL,
    received_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (bot_id, release_no)
  )`,
  `CREATE TABLE IF NOT EXISTS ${t.sessions} (
    id CHAR(32) NOT NULL PRIMARY KEY,
    bot_id VARCHAR(40) NOT NULL,
    release_no INT UNSIGNED NOT NULL,
    rev INT UNSIGNED NOT NULL DEFAULT 0,
    state JSON NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY sessions_bot_created (bot_id, created_at)
  )`,
  // 오래된 세션을 지울 때 마지막으로 바뀐 시각으로 찾는다
  `ALTER TABLE ${t.sessions} ADD INDEX sessions_updated (updated_at)`,
  // 지식 조각의 임베딩 벡터 — float32 를 그대로 담는다. MySQL 의 VECTOR 형식은 차원이 칸마다 고정이라(모델마다 다름) 쓰지 않고,
  // 이 MySQL(커뮤니티판)에는 벡터 거리 함수가 없어 유사도는 실행 서비스의 메모리에서 계산한다(knowledge/search.ts)
  `CREATE TABLE IF NOT EXISTS ${t.vectors} (
    hash CHAR(64) NOT NULL,
    model VARCHAR(80) NOT NULL,
    vec BLOB NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (hash, model)
  )`,
  // 하루 사용량(언어 모델 · 임베딩 호출 수) — 비용 상한. 재시작해도 그날 센 것이 남는다
  `CREATE TABLE IF NOT EXISTS ${t.usage} (
    day DATE NOT NULL,
    kind VARCHAR(20) NOT NULL,
    used INT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (day, kind)
  )`,
  // 옛 릴리스를 지울 때 「이 릴리스에 묶인 대화가 있는가」를 찾는다
  `ALTER TABLE ${t.sessions} ADD INDEX sessions_bot_release (bot_id, release_no)`,
  // 그린 결과(목록 카드 · 행)는 따로 둔다 — 대화 기록 목록 · 통계는 state 만 읽는다(store.ts 의 splitRich)
  `ALTER TABLE ${t.sessions} ADD COLUMN rich JSON NULL`,
  // AI 봇 만들기 실행 기록(에이전트와의 대화) — 키는 담지 않는다. 마지막으로 바뀐 지 정한 날이 지나면 지운다
  `CREATE TABLE IF NOT EXISTS ${t.aiRuns} (
    id CHAR(32) NOT NULL PRIMARY KEY,
    bot_id VARCHAR(40) NOT NULL,
    status VARCHAR(10) NOT NULL,
    state JSON NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY ai_runs_bot_updated (bot_id, updated_at),
    KEY ai_runs_updated (updated_at)
  )`,
  // 통계(4-ST) — 대화마다 작은 요약. 고객 말 · 변수 · 폼 값은 넣지 않는다. 시각은 초(UNIX) — 날짜는 한국 시간으로 계산해 나눈다(stats.ts)
  `CREATE TABLE IF NOT EXISTS ${t.facts} (
    session_id CHAR(32) NOT NULL PRIMARY KEY,
    bot_id VARCHAR(40) NOT NULL,
    started_s INT UNSIGNED NOT NULL,
    last_s INT UNSIGNED NOT NULL,
    turns SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    outcome VARCHAR(10) NOT NULL,
    wait_flow VARCHAR(64) NULL,
    wait_node VARCHAR(64) NULL,
    wait_module VARCHAR(64) NULL,
    KEY session_facts_bot_started (bot_id, started_s)
  )`,
  // 흐름 단위 일(시작 · 끝 · 상담사 · 그만둠) — 대화당 50줄까지(engine.ts MAX_FLOW_EVENTS). 기간으로 거르려고 대화 시작 때를 함께 둔다
  `CREATE TABLE IF NOT EXISTS ${t.flowEvents} (
    session_id CHAR(32) NOT NULL,
    seq TINYINT UNSIGNED NOT NULL,
    bot_id VARCHAR(40) NOT NULL,
    started_s INT UNSIGNED NOT NULL,
    flow_id VARCHAR(64) NOT NULL,
    kind VARCHAR(8) NOT NULL,
    node_id VARCHAR(64) NULL,
    module_id VARCHAR(64) NULL,
    stop_why VARCHAR(8) NULL,
    PRIMARY KEY (session_id, seq),
    KEY session_flow_events_bot_started (bot_id, started_s)
  )`,
  // 이미 있는 대화로 요약을 채운다 — 흐름 사건은 채우지 않는다(옛 실행 기록에는 노드가 없다). 그래서 시나리오별 표는 이 단계 뒤의 대화부터
  (connection) => backfillFacts(connection, t),
  // 그만두는 말로 단계를 멈춘 채 끝난 대화는 「못 알아들음」이 아니라 「그만둠」 — 이미 적힌 요약을 대화 상태로 다시 가린다
  (connection) => restampMissed(connection, t),
];

/** 흐름 사건 표를 만든 단계(1부터) — 그 단계를 실행한 때부터 사건이 남는다 */
const EVENTS_STEP = 10;
/** 고른 id 로 대화를 읽을 때 한 번에 읽는 수 */
const READ_BATCH = 200;
/** 요약을 채울 때 한 번에 읽는 대화 수 */
const BACKFILL_BATCH = 200;

/** 요약이 「못 알아들음」인 대화의 결과를 지금 판정으로 다시 적는다. 정렬은 요약 표의 id 로만 하고 대화 상태는 고른 id 로 읽는다 */
async function restampMissed(connection: PoolConnection, t: Tables): Promise<void> {
  let after = '';
  for (;;) {
    const [picked] = await connection.query<RowDataPacket[]>(
      `SELECT session_id FROM ${t.facts} WHERE outcome = 'missed' AND session_id > ? ORDER BY session_id LIMIT ${BACKFILL_BATCH}`,
      [after],
    );
    if (!picked.length) return;
    const ids = picked.map((row) => String(row.session_id));
    const [rows] = await connection.query<RowDataPacket[]>(`SELECT id, state FROM ${t.sessions} WHERE id IN (?)`, [ids]);
    const changed = rows.filter((row) => factsOf(row.state as SessionRecord['state']).outcome === 'stopped').map((row) => String(row.id));
    if (changed.length) await connection.query(`UPDATE ${t.facts} SET outcome = 'stopped' WHERE session_id IN (?)`, [changed]);
    after = ids.at(-1)!;
  }
}

async function backfillFacts(connection: PoolConnection, t: Tables): Promise<void> {
  let after = '';
  for (;;) {
    const [rows] = await connection.query<RowDataPacket[]>(
      `SELECT id, bot_id, state, UNIX_TIMESTAMP(created_at) AS created_s, UNIX_TIMESTAMP(updated_at) AS updated_s FROM ${t.sessions} WHERE id > ? ORDER BY id LIMIT ${BACKFILL_BATCH}`,
      [after],
    );
    if (!rows.length) return;
    const values = rows.map((row) => {
      const f = factsOf(row.state as SessionRecord['state']);
      return [row.id, row.bot_id, Math.floor(Number(row.created_s)), Math.floor(Number(row.updated_s)), Math.min(f.turns, 65_535), f.outcome, f.waitFlow, f.waitNode, f.waitModule];
    });
    await connection.query(`INSERT IGNORE INTO ${t.facts} (session_id, bot_id, started_s, last_s, turns, outcome, wait_flow, wait_node, wait_module) VALUES ?`, [values]);
    after = String(rows.at(-1)!.id);
  }
}

interface Tables { releases: string; sessions: string; vectors: string; usage: string; aiRuns: string; facts: string; flowEvents: string; migrations: string }

const tablesOf = (prefix: string): Tables => ({ releases: `${prefix}bot_releases`, sessions: `${prefix}sessions`, vectors: `${prefix}knowledge_vectors`, usage: `${prefix}daily_usage`, aiRuns: `${prefix}ai_builder_runs`, facts: `${prefix}session_facts`, flowEvents: `${prefix}session_flow_events`, migrations: `${prefix}schema_migrations` });

/** 한 번에 묻는 · 넣는 벡터 수 */
const VECTOR_BATCH = 500;
const toBlob = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength);
/** 버퍼를 복사해 4바이트 경계에 맞춘다(DB 에서 온 버퍼는 경계가 맞지 않을 수 있다) */
const fromBlob = (b: Buffer) => new Float32Array(Uint8Array.from(b).buffer);

/** 세션을 읽을 때의 칸. 시각은 초 단위 숫자로 받는다 — DB · 서버의 시간대 설정에 따라 날짜가 어긋나지 않게 */
const SESSION_COLUMNS = 'id, bot_id, release_no, rev, state, UNIX_TIMESTAMP(created_at) AS created_s, UNIX_TIMESTAMP(updated_at) AS updated_s';
const toSessionRecord = (row: RowDataPacket): SessionRecord => ({
  id: row.id, botId: row.bot_id, release: Number(row.release_no), rev: Number(row.rev), state: joinRich(row.state as SessionRecord['state'], row.rich),
  createdAt: Number(row.created_s) * 1000, updatedAt: Number(row.updated_s) * 1000,
});
const jsonOrNull = (v: unknown) => (v === null ? null : JSON.stringify(v));

/** MySQL 저장소. 실행 서비스만 쓰는 DB 를 따로 둔다 — 설계 서비스의 DB 와 테이블을 나누지 않는다. */
export class MysqlStore implements Store {
  private pool: Pool;
  private t: Tables;

  private constructor(pool: Pool, tables: Tables) {
    this.pool = pool;
    this.t = tables;
  }

  /**
   * 연결하고, 아직 실행하지 않은 스키마 단계를 실행한다.
   * tablePrefix 를 주면 그 이름을 앞에 붙인 테이블을 쓴다 — 테스트가 실제 대화가 든 테이블을 건드리지 않게 하는 데 쓴다.
   */
  static async open(config: MysqlConfig, tablePrefix = ''): Promise<MysqlStore> {
    if (!/^[a-z0-9_]{0,20}$/.test(tablePrefix)) throw new Error('테이블 앞 이름은 영문 소문자 · 숫자 · 밑줄 20자까지입니다.');
    const pool = mysql.createPool({ ...config, connectionLimit: 10, charset: 'utf8mb4' });
    const tables = tablesOf(tablePrefix);
    try {
      await migrate(pool, tables);
    } catch (error) {
      await pool.end();
      throw error;
    }
    return new MysqlStore(pool, tables);
  }

  async putRelease(snapshot: Snapshot): Promise<number> {
    await this.pool.execute(
      `INSERT INTO ${this.t.releases} (bot_id, release_no, snapshot) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE snapshot = VALUES(snapshot)`,
      [snapshot.botId, snapshot.release, JSON.stringify(snapshot)],
    );
    const [rows] = await this.pool.execute<RowDataPacket[]>(`SELECT MAX(release_no) AS current FROM ${this.t.releases} WHERE bot_id = ?`, [snapshot.botId]);
    return Number(rows[0].current);
  }

  async currentRelease(botId: string): Promise<Snapshot | null> {
    // 번호만으로 가장 큰 것을 찾고 그 한 줄의 스냅샷만 읽는다 — 큰 스냅샷(JSON)을 든 채 정렬하는 일이 없게(아래 currentReleases 와 같은 까닭)
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      `SELECT snapshot FROM ${this.t.releases} WHERE bot_id = ? AND release_no = (SELECT MAX(release_no) FROM ${this.t.releases} WHERE bot_id = ?)`,
      [botId, botId],
    );
    return rows.length ? (rows[0].snapshot as Snapshot) : null;
  }

  async release(botId: string, release: number): Promise<Snapshot | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(`SELECT snapshot FROM ${this.t.releases} WHERE bot_id = ? AND release_no = ?`, [botId, release]);
    return rows.length ? (rows[0].snapshot as Snapshot) : null;
  }

  async currentReleases(): Promise<Snapshot[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT r.snapshot FROM ${this.t.releases} r
       JOIN (SELECT bot_id, MAX(release_no) AS latest FROM ${this.t.releases} GROUP BY bot_id) m ON m.bot_id = r.bot_id AND m.latest = r.release_no`,
    );
    // 순서는 읽은 뒤에 맞춘다 — 큰 스냅샷(JSON)째 SQL 로 정렬하면 MySQL 의 정렬 버퍼를 넘어 「Out of sort memory」로 실패한다(문서 400개 봇에서 남)
    return rows.map((row) => row.snapshot as Snapshot).sort((a, b) => (a.botId < b.botId ? -1 : a.botId > b.botId ? 1 : 0));
  }

  async removeBot(botId: string): Promise<void> {
    await this.pool.execute(`DELETE FROM ${this.t.releases} WHERE bot_id = ?`, [botId]);
    await this.pool.execute(`DELETE FROM ${this.t.facts} WHERE bot_id = ?`, [botId]);
    await this.pool.execute(`DELETE FROM ${this.t.flowEvents} WHERE bot_id = ?`, [botId]);
  }

  async removeOldReleases(botId: string, keep: number): Promise<number> {
    // 남길 가장 작은 번호(번호가 큰 것부터 keep 번째). 릴리스가 keep 개 이하면 지울 것이 없다
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT release_no FROM ${this.t.releases} WHERE bot_id = ? ORDER BY release_no DESC LIMIT 1 OFFSET ?`,
      [botId, Math.max(1, keep) - 1],
    );
    if (!rows.length) return 0;
    const [result] = await this.pool.execute<ResultSetHeader>(
      `DELETE r FROM ${this.t.releases} r
       WHERE r.bot_id = ? AND r.release_no < ?
         AND NOT EXISTS (SELECT 1 FROM ${this.t.sessions} s WHERE s.bot_id = r.bot_id AND s.release_no = r.release_no)`,
      [botId, Number(rows[0].release_no)],
    );
    return result.affectedRows;
  }

  async removeUnusedVectors(minAgeMs: number): Promise<number> {
    // 남은 릴리스의 조각 hash 를 모두 꺼내 견준다. 릴리스는 봇마다 몇 개만 남기므로 크지 않다
    const [usedRows] = await this.pool.query<RowDataPacket[]>(
      `SELECT DISTINCT c.hash FROM ${this.t.releases} r, JSON_TABLE(r.snapshot, '$.knowledge.chunks[*]' COLUMNS (hash CHAR(64) PATH '$.hash')) c`,
    );
    const used = new Set(usedRows.map((row) => String(row.hash)));
    const [candidates] = await this.pool.query<RowDataPacket[]>(
      `SELECT DISTINCT hash FROM ${this.t.vectors} WHERE created_at <= NOW() - INTERVAL ? SECOND`,
      [Math.max(0, Math.floor(minAgeMs / 1000))],
    );
    const unused = candidates.map((row) => String(row.hash)).filter((hash) => !used.has(hash));
    let removed = 0;
    for (let i = 0; i < unused.length; i += VECTOR_BATCH) {
      const [result] = await this.pool.query<ResultSetHeader>(`DELETE FROM ${this.t.vectors} WHERE hash IN (?)`, [unused.slice(i, i + VECTOR_BATCH)]);
      removed += result.affectedRows;
    }
    return removed;
  }

  async createSession(record: SessionRecord): Promise<void> {
    const { light, rich } = splitRich(record.state);
    await this.inTransaction(async (connection) => {
      await connection.execute(
        `INSERT INTO ${this.t.sessions} (id, bot_id, release_no, rev, state, rich) VALUES (?, ?, ?, ?, ?, ?)`,
        [record.id, record.botId, record.release, record.rev, JSON.stringify(light), jsonOrNull(rich)],
      );
      await this.keepFacts(connection, record);
    });
  }

  private async inTransaction(fn: (connection: PoolConnection) => Promise<void>): Promise<void> {
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      try {
        await fn(connection);
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      }
    } finally {
      connection.release();
    }
  }

  /** 통계 요약을 고쳐 쓰고 새 흐름 사건을 넣는다(대화 저장과 같은 트랜잭션). 마지막 입력 때는 입력 수가 바뀔 때만 옮긴다 */
  private async keepFacts(connection: PoolConnection, record: SessionRecord): Promise<void> {
    const f = factsOf(record.state);
    await connection.execute(
      `INSERT INTO ${this.t.facts} (session_id, bot_id, started_s, last_s, turns, outcome, wait_flow, wait_node, wait_module)
       VALUES (?, ?, UNIX_TIMESTAMP(), UNIX_TIMESTAMP(), ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE last_s = IF(turns <> VALUES(turns), VALUES(last_s), last_s), turns = VALUES(turns), outcome = VALUES(outcome),
         wait_flow = VALUES(wait_flow), wait_node = VALUES(wait_node), wait_module = VALUES(wait_module)`,
      [record.id, record.botId, Math.min(f.turns, 65_535), f.outcome, f.waitFlow, f.waitNode, f.waitModule],
    );
    const events = eventsOf(record.state);
    if (!events.length) return;
    const [rows] = await connection.execute<RowDataPacket[]>(`SELECT started_s FROM ${this.t.facts} WHERE session_id = ?`, [record.id]);
    const started = Number(rows[0].started_s);
    // 순번이 이미 있는 줄은 그대로 둔다 — 사건은 뒤에만 붙으므로 새 줄만 들어간다
    await connection.query(
      `INSERT IGNORE INTO ${this.t.flowEvents} (session_id, seq, bot_id, started_s, flow_id, kind, node_id, module_id, stop_why) VALUES ?`,
      [events.map((e, i) => [record.id, i, record.botId, started, e.flow, e.kind, e.node ?? null, e.module ?? null, e.why ?? null])],
    );
  }

  async statsRows(botId: string, fromMs: number, toMs: number, stalledBeforeMs: number): Promise<StatsRows> {
    const from = Math.floor(fromMs / 1000), to = Math.floor(toMs / 1000), stalled = Math.floor(stalledBeforeMs / 1000);
    // 날짜는 한국 시간 자정 기준 날짜 번호 — DB 의 시간대 설정과 상관없게 초로 계산한다. 정수 나눗셈(DIV) — 「/」 는 소수 넷째 자리에서 반올림해 23:59:59 를 다음 날로 넘긴다
    const [outcomes] = await this.pool.query<RowDataPacket[]>(
      `SELECT (started_s + 32400) DIV 86400 AS day, outcome, (outcome = 'waiting' AND last_s < ?) AS stalled, COUNT(*) AS n
       FROM ${this.t.facts} WHERE bot_id = ? AND started_s >= ? AND started_s < ? AND turns > 0 GROUP BY day, outcome, stalled`,
      [stalled, botId, from, to],
    );
    // 멈춤은 그 대화에 기다리는 시나리오로 들어온 사건(in)이 있는 것만 — 사건을 남기기 전의 대화는 시나리오별 표에 넣지 않는다(결과 합계에는 넣는다)
    const [drops] = await this.pool.query<RowDataPacket[]>(
      `SELECT f.wait_flow, f.wait_node, f.wait_module, COUNT(*) AS n FROM ${this.t.facts} f
       WHERE f.bot_id = ? AND f.started_s >= ? AND f.started_s < ? AND f.turns > 0 AND f.outcome = 'waiting' AND f.last_s < ? AND f.wait_flow IS NOT NULL AND f.wait_node IS NOT NULL
         AND EXISTS (SELECT 1 FROM ${this.t.flowEvents} e WHERE e.session_id = f.session_id AND e.flow_id = f.wait_flow AND e.kind = 'in')
       GROUP BY f.wait_flow, f.wait_node, f.wait_module`,
      [botId, from, to, stalled],
    );
    // 시작 · 끝 · 상담사는 대화 수, 그만둠은 일어난 수. 고객 입력이 없는 대화(채팅창만 연 것)의 사건은 뺀다.
    // 상담사로 넘긴 대화의 끝(done)은 세지 않는다 — 「연결됨」 뒤에 흐름이 끝나며 남는 줄이라, 그 흐름은 상담사로만 센다
    const [events] = await this.pool.query<RowDataPacket[]>(
      `SELECT e.flow_id, e.kind, IF(e.kind = 'stop', e.node_id, NULL) AS node_id, IF(e.kind = 'stop', e.module_id, NULL) AS module_id,
         IF(e.kind = 'stop', COUNT(*), COUNT(DISTINCT e.session_id)) AS n
       FROM ${this.t.flowEvents} e JOIN ${this.t.facts} f ON f.session_id = e.session_id AND f.turns > 0
       WHERE e.bot_id = ? AND e.started_s >= ? AND e.started_s < ?
         AND NOT (e.kind = 'done' AND EXISTS (SELECT 1 FROM ${this.t.flowEvents} h WHERE h.session_id = e.session_id AND h.flow_id = e.flow_id AND h.kind = 'handoff'))
       GROUP BY e.flow_id, e.kind, IF(e.kind = 'stop', e.node_id, NULL), IF(e.kind = 'stop', e.module_id, NULL)`,
      [botId, from, to],
    );
    return {
      outcomes: outcomes.map((r) => ({ day: Number(r.day), outcome: r.outcome as SessionOutcome, stalled: Number(r.stalled) === 1, n: Number(r.n) })),
      drops: drops.map((r) => ({ flow: String(r.wait_flow), node: String(r.wait_node), module: r.wait_module === null ? null : String(r.wait_module), n: Number(r.n) })),
      events: events.map((r) => ({ flow: String(r.flow_id), kind: r.kind, node: r.node_id === null ? null : String(r.node_id), module: r.module_id === null ? null : String(r.module_id), n: Number(r.n) })),
    };
  }

  private since: Promise<number | null> | undefined;
  async eventsSince(): Promise<number | null> {
    this.since ??= this.pool.query<RowDataPacket[]>(`SELECT UNIX_TIMESTAMP(applied_at) AS at FROM ${this.t.migrations} WHERE version = ?`, [EVENTS_STEP])
      .then(([rows]) => (rows.length ? Number(rows[0].at) * 1000 : null));
    return this.since;
  }

  async session(id: string): Promise<SessionRecord | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(`SELECT ${SESSION_COLUMNS}, rich FROM ${this.t.sessions} WHERE id = ?`, [id]);
    return rows.length ? toSessionRecord(rows[0]) : null;
  }

  async recentSessions(botId: string, limit: number, sinceMs = 0): Promise<SessionRecord[]> {
    // 채팅창을 열기만 하고 아무 말도 하지 않은 세션(메시지 0개)은 뺀다.
    // 그린 결과(rich)는 읽지 않는다 — 목록 · 통계는 메시지의 종류 · 글과 실행 기록만 본다(대화마다 수십 KB 가 될 수 있다)
    // 정렬은 id · 시각만 들고 한다 — 대화 상태(JSON)는 조건에만 써도 정렬에 딸려 들어가 「Out of sort memory」가 난다.
    // 그래서 조건은 안쪽에서 먼저 거르고(NO_MERGE 로 합치지 않게), 상태는 고른 id 로 따로 읽어 순서를 다시 맞춘다
    const [picked] = await this.pool.query<RowDataPacket[]>(
      `SELECT /*+ NO_MERGE(x) */ x.id FROM (
         SELECT id, updated_at FROM ${this.t.sessions}
         WHERE bot_id = ? AND JSON_LENGTH(state, '$.msgs') > 0 AND updated_at >= FROM_UNIXTIME(?)
       ) x ORDER BY x.updated_at DESC, x.id LIMIT ?`,
      [botId, Math.max(0, Math.floor(sinceMs / 1000)), Math.max(1, Math.floor(limit))],
    );
    const ids = picked.map((row) => String(row.id));
    const byId = new Map<string, SessionRecord>();
    for (let i = 0; i < ids.length; i += READ_BATCH) {
      const [rows] = await this.pool.query<RowDataPacket[]>(`SELECT ${SESSION_COLUMNS} FROM ${this.t.sessions} WHERE id IN (?)`, [ids.slice(i, i + READ_BATCH)]);
      for (const row of rows) byId.set(String(row.id), toSessionRecord(row));
    }
    // 그 사이 지워진 대화는 건너뛴다
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  async saveSession(record: SessionRecord): Promise<void> {
    const { light, rich } = splitRich(record.state);
    await this.inTransaction(async (connection) => {
      const [result] = await connection.execute<ResultSetHeader>(
        `UPDATE ${this.t.sessions} SET state = ?, rich = ?, rev = rev + 1 WHERE id = ? AND rev = ?`,
        [JSON.stringify(light), jsonOrNull(rich), record.id, record.rev],
      );
      if (result.affectedRows !== 1) throw new Conflict('다른 요청이 먼저 이 대화를 바꿨습니다.');
      await this.keepFacts(connection, record);
    });
  }

  async removeIdleSessions(idleMs: number): Promise<number> {
    // 시각은 DB 의 시계로 견준다 — 서버와 DB 의 시간대가 달라도 어긋나지 않는다
    const idleSeconds = Math.max(0, Math.floor(idleMs / 1000));
    let removed = 0;
    for (;;) {
      const [result] = await this.pool.query<ResultSetHeader>(
        `DELETE FROM ${this.t.sessions} WHERE updated_at < NOW() - INTERVAL ? SECOND LIMIT ${REMOVE_BATCH}`,
        [idleSeconds],
      );
      removed += result.affectedRows;
      if (result.affectedRows < REMOVE_BATCH) return removed;
    }
  }

  async vectors(model: string, hashes: string[]): Promise<Map<string, Float32Array>> {
    const out = new Map<string, Float32Array>();
    for (let i = 0; i < hashes.length; i += VECTOR_BATCH) {
      const part = hashes.slice(i, i + VECTOR_BATCH);
      const [rows] = await this.pool.query<RowDataPacket[]>(`SELECT hash, vec FROM ${this.t.vectors} WHERE model = ? AND hash IN (?)`, [model, part]);
      rows.forEach((row) => out.set(String(row.hash), fromBlob(row.vec as Buffer)));
    }
    return out;
  }

  async putVectors(model: string, entries: { hash: string; vector: Float32Array }[]): Promise<void> {
    for (let i = 0; i < entries.length; i += VECTOR_BATCH) {
      const rows = entries.slice(i, i + VECTOR_BATCH).map(({ hash, vector }) => [hash, model, toBlob(vector)]);
      await this.pool.query(`INSERT IGNORE INTO ${this.t.vectors} (hash, model, vec) VALUES ?`, [rows]);
    }
  }

  async takeDaily(day: string, kind: string, limit: number): Promise<{ ok: boolean; used: number }> {
    await this.pool.execute(`INSERT IGNORE INTO ${this.t.usage} (day, kind, used) VALUES (?, ?, 0)`, [day, kind]);
    // 조건을 붙인 UPDATE 한 번이라 동시에 와도 limit 을 넘지 않는다
    const [result] = await this.pool.execute<ResultSetHeader>(
      `UPDATE ${this.t.usage} SET used = used + 1 WHERE day = ? AND kind = ? AND (? = 0 OR used < ?)`,
      [day, kind, limit, limit],
    );
    const [rows] = await this.pool.execute<RowDataPacket[]>(`SELECT used FROM ${this.t.usage} WHERE day = ? AND kind = ?`, [day, kind]);
    return { ok: result.affectedRows === 1, used: Number(rows[0]?.used ?? 0) };
  }

  async daily(day: string): Promise<Record<string, number>> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(`SELECT kind, used FROM ${this.t.usage} WHERE day = ?`, [day]);
    return Object.fromEntries(rows.map((row) => [String(row.kind), Number(row.used)]));
  }

  async createAiRun(record: AiRunRecord): Promise<void> {
    await this.pool.execute(
      `INSERT INTO ${this.t.aiRuns} (id, bot_id, status, state) VALUES (?, ?, ?, ?)`,
      [record.id, record.botId, record.status, JSON.stringify(record.state)],
    );
  }

  async saveAiRun(record: AiRunRecord): Promise<void> {
    // updated_at 은 ON UPDATE 로 바뀌지만, 같은 값을 다시 넣으면 바뀌지 않으므로 직접 넣는다
    await this.pool.execute(
      `UPDATE ${this.t.aiRuns} SET status = ?, state = ?, updated_at = NOW() WHERE id = ?`,
      [record.status, JSON.stringify(record.state), record.id],
    );
  }

  async aiRun(id: string): Promise<AiRunRecord | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      `SELECT id, bot_id, status, state, UNIX_TIMESTAMP(created_at) AS created, UNIX_TIMESTAMP(updated_at) AS updated FROM ${this.t.aiRuns} WHERE id = ?`,
      [id],
    );
    return rows.length ? toAiRun(rows[0], rows[0].state as Record<string, unknown>) : null;
  }

  async recentAiRuns(botId: string, limit: number): Promise<AiRunRecord[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT id, bot_id, status, JSON_UNQUOTE(JSON_EXTRACT(state, '$.prompt')) AS prompt, JSON_UNQUOTE(JSON_EXTRACT(state, '$.waitingFor')) AS waiting_for,
         JSON_UNQUOTE(JSON_EXTRACT(state, '$.phase')) AS phase, JSON_TYPE(JSON_EXTRACT(state, '$.report')) = 'OBJECT' AS has_report,
         UNIX_TIMESTAMP(created_at) AS created, UNIX_TIMESTAMP(updated_at) AS updated
       FROM (SELECT id AS picked FROM ${this.t.aiRuns} WHERE bot_id = ? ORDER BY updated_at DESC, id LIMIT ?) p
       JOIN ${this.t.aiRuns} r ON r.id = p.picked`,
      [botId, Math.max(1, Math.floor(limit))],
    );
    // 정렬은 안쪽에서 id 만 들고 한다(실행 상태 JSON 을 든 채 정렬하지 않게) — 합친 뒤의 순서는 정해져 있지 않아 여기서 다시 맞춘다
    rows.sort((a, b) => Number(b.updated) - Number(a.updated) || (String(a.id) < String(b.id) ? -1 : 1));
    // phase · report(있는지만)는 옛 기록 읽기(settledRun)가 본다
    return rows.map((row) => toAiRun(row, { prompt: row.prompt ?? '', waitingFor: row.waiting_for === 'confirm' || row.waiting_for === 'reply' ? row.waiting_for : null, phase: row.phase ?? null, report: row.has_report ? true : null }));
  }

  async removeOldAiRuns(maxAgeMs: number): Promise<number> {
    const seconds = Math.max(0, Math.floor(maxAgeMs / 1000));
    let removed = 0;
    for (;;) {
      const [result] = await this.pool.query<ResultSetHeader>(
        `DELETE FROM ${this.t.aiRuns} WHERE updated_at < NOW() - INTERVAL ? SECOND LIMIT ${REMOVE_BATCH}`,
        [seconds],
      );
      removed += result.affectedRows;
      if (result.affectedRows < REMOVE_BATCH) return removed;
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

const toAiRun = (row: RowDataPacket, state: Record<string, unknown>): AiRunRecord => ({
  id: String(row.id),
  botId: String(row.bot_id),
  status: row.status === 'running' || row.status === 'waiting' ? row.status : 'ended',
  state,
  createdAt: Math.round(Number(row.created) * 1000),
  updatedAt: Math.round(Number(row.updated) * 1000),
});

/** 아직 실행하지 않은 스키마 단계를 순서대로 실행한다. 인스턴스 둘이 함께 떠도 한쪽만 실행하게 이름 있는 잠금을 잡는다. */
async function migrate(pool: Pool, t: Tables): Promise<void> {
  const connection = await pool.getConnection();
  const lockName = `${t.migrations}:lock`;
  try {
    const [locked] = await connection.query<RowDataPacket[]>('SELECT GET_LOCK(?, 30) AS ok', [lockName]);
    if (Number(locked[0].ok) !== 1) throw new Error('스키마를 바꾸는 다른 인스턴스를 기다리다 시간이 넘었습니다.');
    try {
      await runSteps(connection, t);
    } finally {
      await connection.query('SELECT RELEASE_LOCK(?)', [lockName]);
    }
  } finally {
    connection.release();
  }
}

async function runSteps(connection: PoolConnection, t: Tables): Promise<void> {
  await connection.query(
    `CREATE TABLE IF NOT EXISTS ${t.migrations} (version INT UNSIGNED NOT NULL PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  );
  const [rows] = await connection.query<RowDataPacket[]>(`SELECT COALESCE(MAX(version), 0) AS version FROM ${t.migrations}`);
  const applied = Number(rows[0].version);
  const steps = schemaSteps(t);
  for (let version = applied + 1; version <= steps.length; version++) {
    const step = steps[version - 1];
    if (typeof step === 'string') await connection.query(step); else await step(connection);
    await connection.query(`INSERT INTO ${t.migrations} (version) VALUES (?)`, [version]);
  }
}

/** 스키마 단계의 수 — 테스트가 모두 실행됐는지 볼 때 쓴다 */
export const SCHEMA_VERSION = schemaSteps(tablesOf('')).length;
