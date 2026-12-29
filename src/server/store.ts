import { DatabaseSync, type StatementSync } from 'node:sqlite'
import type { Card } from '../core/callbook.ts'
import type { CallHist, LogInfo, Qso, Qtc, Sked } from '../core/types.ts'

/** One sqlite file holds everything. Rows keep their json next to the columns we search on. */
export class Store {
  db: DatabaseSync
  private st = new Map<string, StatementSync>()
  constructor(public file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
      CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS logs(id TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS qsos(id TEXT PRIMARY KEY, log TEXT, ts INTEGER, call TEXT, v TEXT);
      CREATE INDEX IF NOT EXISTS qso_log ON qsos(log, ts); CREATE INDEX IF NOT EXISTS qso_call ON qsos(call);
      CREATE TABLE IF NOT EXISTS qtcs(id TEXT PRIMARY KEY, log TEXT, v TEXT);
      CREATE TABLE IF NOT EXISTS skeds(id TEXT PRIMARY KEY, log TEXT, v TEXT);
      CREATE TABLE IF NOT EXISTS hist(src TEXT, call TEXT, v TEXT, PRIMARY KEY(src, call));
      CREATE TABLE IF NOT EXISTS book(call TEXT PRIMARY KEY, at INTEGER, v TEXT);
      CREATE TABLE IF NOT EXISTS udc(id TEXT PRIMARY KEY, txt TEXT, secs TEXT);
      CREATE TABLE IF NOT EXISTS journal(n INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, kind TEXT, v TEXT);`)
  }
  private q(sql: string) { let s = this.st.get(sql); if (!s) this.st.set(sql, (s = this.db.prepare(sql))); return s }
  tx(f: () => void) { this.db.exec('BEGIN'); try { f(); this.db.exec('COMMIT') } catch (e) { this.db.exec('ROLLBACK'); throw e } }

  get<T>(k: string): T | undefined { const r = this.q('SELECT v FROM kv WHERE k=?').get(k) as { v: string } | undefined; return r && (JSON.parse(r.v) as T) }
  set(k: string, v: unknown) { this.q('INSERT INTO kv VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, JSON.stringify(v)) }

  private all<T>(sql: string, ...a: (string | number)[]) { return (this.q(sql).all(...a) as { v: string }[]).map(r => JSON.parse(r.v) as T) }
  logs() { return this.all<LogInfo>('SELECT v FROM logs').filter(l => !l.deleted).sort((a, b) => b.created - a.created) }
  log(id: string) { return this.all<LogInfo>('SELECT v FROM logs WHERE id=?', id)[0] }
  putLog(l: LogInfo) { this.q('INSERT INTO logs VALUES(?,?) ON CONFLICT(id) DO UPDATE SET v=excluded.v').run(l.id, JSON.stringify(l)) }
  counts() { return Object.fromEntries((this.q('SELECT log, count(*) n FROM qsos GROUP BY log').all() as { log: string; n: number }[]).map(r => [r.log, r.n])) }

  /** Includes deleted rows, they are needed when merging with other stations. */
  qsos(log: string) { return this.all<Qso>('SELECT v FROM qsos WHERE log=? ORDER BY ts', log) }
  qso(id: string) { return this.all<Qso>('SELECT v FROM qsos WHERE id=?', id)[0] }
  putQso(q: Qso, journal = true) {
    this.q('INSERT INTO qsos VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET log=excluded.log, ts=excluded.ts, call=excluded.call, v=excluded.v').run(q.id, q.log, q.ts, q.call, JSON.stringify(q))
    if (journal) this.q('INSERT INTO journal(at,kind,v) VALUES(?,?,?)').run(Date.now(), 'qso', JSON.stringify(q))
  }
  wipe(log: string) { this.tx(() => { this.q('DELETE FROM qsos WHERE log=?').run(log); this.q('DELETE FROM qtcs WHERE log=?').run(log) }) }
  before(call: string) { return this.all<Qso>('SELECT v FROM qsos WHERE call=? ORDER BY ts DESC LIMIT 200', call).filter(q => !q.deleted) }
  callsWorked() { return (this.q('SELECT DISTINCT call FROM qsos').all() as { call: string }[]).map(r => r.call) }

  qtcs(log: string) { return this.all<Qtc>('SELECT v FROM qtcs WHERE log=?', log) }
  putQtc(t: Qtc) { this.q('INSERT INTO qtcs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET v=excluded.v').run(t.id, t.log, JSON.stringify(t)) }
  skeds() { return this.all<Sked>('SELECT v FROM skeds').sort((a, b) => a.ts - b.ts) }
  putSked(s: Sked) { this.q('INSERT INTO skeds VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET v=excluded.v').run(s.id, s.log, JSON.stringify(s)) }
  purgeSkeds(log: string) { this.q('DELETE FROM skeds WHERE log=?').run(log) }

  hist(src: string) { return this.all<CallHist>('SELECT v FROM hist WHERE src=?', src) }
  histNames() { return this.q('SELECT src, count(*) n FROM hist GROUP BY src ORDER BY src').all() as { src: string; n: number }[] }
  putHist(src: string, rows: CallHist[], replace = true) {
    this.tx(() => { if (replace) this.q('DELETE FROM hist WHERE src=?').run(src); const s = this.q('INSERT OR REPLACE INTO hist VALUES(?,?,?)'); for (const r of rows) s.run(src, r.call, JSON.stringify(r)) })
  }
  dropHist(src: string) { this.q('DELETE FROM hist WHERE src=?').run(src) }
  /** what the callbooks said */
  book = {
    get: (call: string) => { const r = this.q('SELECT at, v FROM book WHERE call=?').get(call) as { at: number; v: string } | undefined; return r && { at: r.at, c: JSON.parse(r.v) as Card } },
    put: (at: number, c: Card) => { this.q('INSERT OR REPLACE INTO book VALUES(?,?,?)').run(c.call, at, JSON.stringify(c)) },
    clear: () => { this.q('DELETE FROM book').run() },
  }
  udcs() { return this.q('SELECT id, txt, secs FROM udc').all() as { id: string; txt: string; secs: string }[] }
  putUdc(id: string, txt: string, secs: string[]) { this.q('INSERT OR REPLACE INTO udc VALUES(?,?,?)').run(id, txt, JSON.stringify(secs)) }
  dropUdc(id: string) { this.q('DELETE FROM udc WHERE id=?').run(id) }
  journal(limit = 100000) { return this.q('SELECT at, kind, v FROM journal ORDER BY n DESC LIMIT ?').all(limit) as { at: number; kind: string; v: string }[] }
  backup(to: string) { this.db.exec(`VACUUM INTO '${to.replace(/'/g, "''")}'`) }
  close() { this.db.close() }
}
