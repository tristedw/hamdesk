import fs from 'node:fs'
import path from 'node:path'
import { ZMAX, ZMIN } from '../core/tiles.ts'

interface Note { /** good until */ till: number; etag?: string; mod?: string }
const WEEK = 7 * 86400000
/**
 * Street map squares, kept on disk as long as the map server says. Only what is on screen gets asked for.
 * The server wants programs to say who they are, and to not ask twice.
 */
export class Tiles {
  private busy = new Map<string, Promise<Buffer | null>>()
  private n = 0
  /** leaves the server alone for a while after it did not answer */
  private rest = 0
  constructor(private dir: string, private url: () => string, private most = 6000) {}
  static ok(z: number, x: number, y: number) { return [z, x, y].every(Number.isInteger) && z >= ZMIN && z <= ZMAX && x >= 0 && y >= 0 && x < 2 ** z && y < 2 ** z }
  get(z: number, x: number, y: number): Promise<Buffer | null> {
    if (!Tiles.ok(z, x, y)) return Promise.resolve(null)
    const u = this.url(), k = `${Buffer.from(u).reduce((a, b) => (a * 31 + b) >>> 0, 7).toString(36)}-${z}-${x}-${y}`, b = this.busy.get(k)
    if (b) return b
    const p = this.find(k, u.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))).finally(() => this.busy.delete(k))
    this.busy.set(k, p)
    return p
  }
  private async find(k: string, url: string): Promise<Buffer | null> {
    const f = path.join(this.dir, k), now = Date.now()
    let old: Buffer | null = null, note: Note | null = null
    try { old = fs.readFileSync(f + '.img'); note = JSON.parse(fs.readFileSync(f + '.json', 'utf8')) as Note } catch { /* not here yet */ }
    if (old && note && note.till > now) return old
    if (now < this.rest || !/^(https:\/\/|http:\/\/127\.0\.0\.1:)/.test(url)) return old
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'HamDesk', ...(old && note?.etag ? { 'If-None-Match': note.etag } : {}), ...(old && note?.mod ? { 'If-Modified-Since': note.mod } : {}) }, signal: AbortSignal.timeout(15000) })
      if (r.status === 304 && old) { this.note(f, r, note); return old }
      if (r.status === 404) return old
      if (!r.ok || !/^image\//.test(r.headers.get('content-type') ?? '')) { this.rest = now + (r.status === 429 || r.status === 403 ? 600000 : 20000); return old }
      const b = Buffer.from(await r.arrayBuffer())
      if (b.length > 1e6) return old
      fs.mkdirSync(this.dir, { recursive: true })
      fs.writeFileSync(f + '.img', b); this.note(f, r)
      if (++this.n % 300 === 1) this.tidy()
      return b
    } catch { this.rest = Date.now() + 10000; return old }
  }
  private note(f: string, r: Response, was?: Note | null) {
    const age = r.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1], ex = Date.parse(r.headers.get('expires') ?? ''), till = age ? Date.now() + +age * 1000 : Number.isFinite(ex) ? ex : Date.now() + WEEK
    const n: Note = { till, etag: r.headers.get('etag') ?? was?.etag, mod: r.headers.get('last-modified') ?? was?.mod }
    fs.writeFileSync(f + '.json', JSON.stringify(n))
  }
  /** Lets go of the ones that were fetched longest ago. */
  private tidy() {
    try {
      const l = fs.readdirSync(this.dir).filter(x => x.endsWith('.img'))
      if (l.length <= this.most) return
      const t = l.map(x => ({ x, at: fs.statSync(path.join(this.dir, x)).mtimeMs })).sort((a, b) => a.at - b.at).slice(0, l.length - Math.round(this.most * 0.8))
      for (const { x } of t) for (const e of ['.img', '.json']) fs.rmSync(path.join(this.dir, x.replace(/\.img$/, e)), { force: true })
    } catch { /* next time */ }
  }
}
