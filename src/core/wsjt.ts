// WSJT-X and JTDX network messages, schema 2 and 3.
const MAGIC = 0xadbccbda

export type WsMsg =
  | { t: 'heartbeat'; id: string; version: string }
  | { t: 'status'; id: string; freq: number; mode: string; dxCall: string; report: string; txMode: string; txEnabled: boolean; tx: boolean; decoding: boolean; rxDf: number; txDf: number; deCall: string; deGrid: string; dxGrid: string; sub: string; period: number }
  | { t: 'decode'; id: string; isNew: boolean; time: number; snr: number; dt: number; df: number; mode: string; msg: string; low: boolean; raw?: RawDecode }
  | { t: 'clear'; id: string }
  | { t: 'close'; id: string }
  | { t: 'logged'; id: string; adif: string }
  | { t: 'qso'; id: string }
export interface RawDecode { time: number; snr: number; dt: number; df: number; mode: string; msg: string; low: boolean }

export function decodeWsjt(b: Uint8Array): WsMsg | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let p = 0
  const u8 = () => v.getUint8(p++), bool = () => u8() !== 0
  const u32 = () => { const x = v.getUint32(p); p += 4; return x }, i32 = () => { const x = v.getInt32(p); p += 4; return x }
  const u64 = () => { const x = Number(v.getBigUint64(p)); p += 8; return x }, f64 = () => { const x = v.getFloat64(p); p += 8; return x }
  const str = () => { const n = u32(); if (n === 0xffffffff) return ''; const s = new TextDecoder().decode(b.subarray(p, p + n)); p += n; return s }
  try {
    if (u32() !== MAGIC) return null
    u32()
    const type = u32(), id = str()
    switch (type) {
      case 0: { u32(); return { t: 'heartbeat', id, version: p < b.length ? str() : '' } }
      case 1: {
        const freq = u64(), mode = str(), dxCall = str(), report = str(), txMode = str(), txEnabled = bool(), tx = bool(), decoding = bool(), rxDf = u32(), txDf = u32(), deCall = str(), deGrid = str(), dxGrid = str()
        bool(); const sub = p < b.length ? str() : ''
        let period = 0
        if (p + 10 <= b.length) { bool(); u8(); u32(); period = u32() }
        return { t: 'status', id, freq, mode, dxCall, report, txMode, txEnabled, tx, decoding, rxDf, txDf, deCall, deGrid, dxGrid, sub, period }
      }
      case 2: {
        const isNew = bool(), time = u32(), snr = i32(), dt = f64(), df = u32(), mode = str(), msg = str(), low = bool()
        return { t: 'decode', id, isNew, time, snr, dt, df, mode, msg, low, raw: { time, snr, dt, df, mode, msg, low } }
      }
      case 3: return { t: 'clear', id }
      case 5: return { t: 'qso', id }
      case 6: return { t: 'close', id }
      case 12: return { t: 'logged', id, adif: str() }
    }
  } catch { return null }
  return null
}

class W {
  a: number[] = []
  u8(n: number) { this.a.push(n & 255); return this }
  u32(n: number) { this.a.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255); return this }
  f64(n: number) { const d = new DataView(new ArrayBuffer(8)); d.setFloat64(0, n); for (let i = 0; i < 8; i++) this.a.push(d.getUint8(i)); return this }
  str(s: string) { const e = new TextEncoder().encode(s); this.u32(e.length); this.a.push(...e); return this }
  head(type: number, id: string) { return this.u32(MAGIC).u32(2).u32(type).str(id) }
  color(hex: string | null) {
    if (!hex) return this.u8(0).a.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0), this
    const n = parseInt(hex.slice(1), 16), c = (x: number) => { this.a.push(x, x) }
    this.u8(1); c(255); c((n >> 16) & 255); c((n >> 8) & 255); c(n & 255); this.a.push(0, 0)
    return this
  }
  out() { return new Uint8Array(this.a) }
}
/** Same as double clicking the decode in WSJT-X. */
export const wsReply = (id: string, d: RawDecode, mods = 0) => new W().head(4, id).u32(d.time).u32(d.snr >>> 0).f64(d.dt).u32(d.df).str(d.mode).str(d.msg).u8(d.low ? 1 : 0).u8(mods).out()
export const wsHalt = (id: string, autoOnly: boolean) => new W().head(8, id).u8(autoOnly ? 1 : 0).out()
export const wsFreeText = (id: string, text: string, send: boolean) => new W().head(9, id).str(text).u8(send ? 1 : 0).out()
export const wsHighlight = (id: string, call: string, bg: string | null, fg: string | null) => new W().head(13, id).str(call).color(bg).color(fg).u8(0).out()
export const wsReplay = (id: string) => new W().head(7, id).out()
export const wsEncode = { W }

export interface Parsed { cq: boolean; from: string; to: string; grid: string; rest: string; end: boolean }
export function parseDecode(msg: string): Parsed | null {
  const t = msg.replace(/<|>/g, '').replace(/\s+[a?]\d*$|\s{2,}.*$/g, '').trim().split(/\s+/)
  const C = /^(?=.*\d)(?=.*[A-Z])[A-Z0-9/]{3,11}$/
  if (t[0] === 'CQ') {
    const i = t.length > 2 && !C.test(t[1]) ? 2 : t.length > 3 && C.test(t[2]) && t[1].length <= 4 && !/[A-Z]\d+[A-Z]/.test(t[1]) ? 2 : 1
    const g = t[i + 1] ?? ''
    return C.test(t[i] ?? '') ? { cq: true, from: t[i], to: '', grid: /^[A-R]{2}\d{2}$/.test(g) ? g : '', rest: t.slice(i + 1).join(' '), end: false } : null
  }
  if (t.length < 2 || !C.test(t[1])) return null
  const last = t.at(-1)!
  const end = /^(73|RR73|RRR)$/.test(last)
  return { cq: false, from: t[1], to: t[0], grid: !end && /^[A-R]{2}\d{2}$/.test(last) ? last : '', rest: t.slice(2).join(' '), end }
}
