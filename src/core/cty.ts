export interface Entity { p: string; name: string; cont: string; cq: number; itu: number; lat: number; lon: number; tz: number; code: number; wae?: boolean; parent?: string }
export interface CtyHit extends Entity { cqz: number; ituz: number }
type Ov = { p: string; c?: number; i?: number; co?: string }

export interface BigCty {
  entities: Record<string, { entityPrefix: string; name: string; dxccCode: number; continent: string; cqZone: number; ituZone: number; lat: number; lon: number; tz: string; isWAE?: boolean }>
  exact: Record<string, Ov>
  prefix: Record<string, Ov>
  prefixWAE: Record<string, Ov>
  exactWAE: Record<string, Ov>
}

const WAE_PARENT: Record<string, string> = { '*GM/s': 'GM', '*JW/b': 'JW', '*IT9': 'I', '*IG9': 'I', '*TA1': 'TA', '*4U1V': 'OE' }
const SKIP = new Set(['P', 'M', 'QRP', 'QRPP', 'A', 'B', 'LH', 'LGT', 'J', 'R', 'AE', 'AG', 'KT', 'T', 'E', 'NLD', 'YL', 'PM', 'LT', 'VHF'])

export class Cty {
  ents = new Map<string, Entity>()
  exact = new Map<string, Ov>()
  prefix = new Map<string, Ov>()
  exactW = new Map<string, Ov>()
  prefixW = new Map<string, Ov>()
  version = ''
  private cache = new Map<string, CtyHit | null>()

  static fromJson(d: BigCty) {
    const c = new Cty()
    for (const [k, e] of Object.entries(d.entities))
      c.ents.set(k, { p: e.entityPrefix, name: e.name, cont: e.continent, cq: e.cqZone, itu: e.ituZone, lat: e.lat, lon: e.lon, tz: parseFloat(e.tz.replace('GMT', '') || '0') || 0, code: e.dxccCode, wae: e.isWAE, parent: WAE_PARENT[k] })
    for (const [k, v] of Object.entries(d.exact)) c.exact.set(k, v)
    for (const [k, v] of Object.entries(d.prefix)) c.prefix.set(k, v)
    for (const [k, v] of Object.entries(d.exactWAE)) c.exactW.set(k, v)
    for (const [k, v] of Object.entries(d.prefixWAE)) c.prefixW.set(k, v)
    c.version = 'bundled'
    return c
  }

  /** cty.dat, wl_cty.dat and bigcty all share this layout. */
  static fromDat(txt: string) {
    const c = new Cty()
    for (const rec of txt.split(';')) {
      const s = rec.trim()
      if (!s) continue
      const p = s.split(':').map(v => v.trim())
      if (p.length < 9) continue
      const key = p[7]
      const wae = key.startsWith('*')
      c.ents.set(key, { p: key, name: p[0], cq: +p[1], itu: +p[2], cont: p[3], lat: +p[4], lon: -p[5], tz: -p[6], code: 0, wae, parent: WAE_PARENT[key] })
      for (let a of p.slice(8).join(':').split(',')) {
        a = a.trim()
        if (!a) continue
        const ov: Ov = { p: key }
        const cq = a.match(/\((\d+)\)/), it = a.match(/\[(\d+)\]/), co = a.match(/\{(\w+)\}/)
        if (cq) ov.c = +cq[1]
        if (it) ov.i = +it[1]
        if (co) ov.co = co[1]
        const ex = a.startsWith('=')
        a = a.replace(/^=/, '').replace(/[([{<~].*$/, '')
        if (/^VER\d{8}$/.test(a)) c.version = a.slice(3)
        ;(wae ? (ex ? c.exactW : c.prefixW) : ex ? c.exact : c.prefix).set(a, ov)
      }
    }
    return c
  }

  addCall(pfx: string, call: string) {
    this.exact.set(call.toUpperCase(), { p: pfx })
    this.cache.clear()
  }

  private hit(o: Ov | undefined): CtyHit | null {
    if (!o) return null
    const e = this.ents.get(o.p)
    return e ? { ...e, cont: o.co ?? e.cont, cqz: o.c ?? e.cq, ituz: o.i ?? e.itu } : null
  }

  private byPrefix(s: string, wae: boolean): CtyHit | null {
    for (let n = s.length; n > 0; n--) {
      const k = s.slice(0, n)
      const o = (wae && this.prefixW.get(k)) || this.prefix.get(k)
      if (o) return this.hit(o)
    }
    return null
  }

  lookup(call: string, wae = false): CtyHit | null {
    const key = (wae ? '*' : '') + call
    const c = this.cache.get(key)
    if (c !== undefined) return c
    const r = this.find(call.toUpperCase(), wae)
    if (this.cache.size > 40000) this.cache.clear()
    this.cache.set(key, r)
    return r
  }

  private find(call: string, wae: boolean): CtyHit | null {
    const ex = (wae && this.exactW.get(call)) || this.exact.get(call)
    if (ex) return this.hit(ex)
    const parts = call.split('/').filter(Boolean)
    if (!parts.length) return null
    if (/\/(MM|AM)$/.test(call)) return null
    if (parts.length === 1) return this.byPrefix(parts[0] ?? '', wae)
    const keep = parts.filter((p, i) => i === 0 || !SKIP.has(p))
    if (keep.length === 1) return this.find(keep[0], wae)
    const digit = keep.find((p, i) => i > 0 && /^\d$/.test(p))
    if (digit) {
      const base = keep[0].replace(/^([A-Z0-9]*?[A-Z])\d+([A-Z]+)$/, `$1${digit}$2`)
      return this.byPrefix(base, wae)
    }
    // the short part is the prefix we are operating from
    const pfx = keep.reduce((a, b) => (b.length < a.length ? b : a))
    return this.byPrefix(pfx, wae) ?? this.byPrefix(keep[0], wae)
  }
}
