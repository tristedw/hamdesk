import net from 'node:net'
import { WebSocketServer } from 'ws'

/** Signals at 14.025, 14.1 and 14.2 MHz, each weaker than the one before. */
const AT = [14.025e6, 14.1e6, 14.2e6], LV = [0.4, 0.12, 0.04]
const wave = (hz: () => number, rate: () => number, at?: () => number[]) => {
  const ph = [0, 0, 0]
  return (n: number) => {
    const o = new Float32Array(n * 2)
    const f = at?.() ?? AT, r = rate(), c = hz()
    for (let k = ph.length; k < f.length; k++) ph.push(0)
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < f.length; k++) { const d = f[k] - c; if (Math.abs(d) > r / 2) continue; const l = LV[k] ?? 0.05; ph[k] = (ph[k] + (2 * Math.PI * d) / r) % (2 * Math.PI); o[2 * i] += l * Math.cos(ph[k]); o[2 * i + 1] += l * Math.sin(ph[k]) }
      o[2 * i] += (Math.random() - 0.5) * 0.02; o[2 * i + 1] += (Math.random() - 0.5) * 0.02
    }
    return o
  }
}
/** Sends in pieces of 20 ms. */
const flow = (rate: () => number, send: (n: number) => void) => { let t = Date.now(); return setInterval(() => { const n = Date.now(), k = Math.floor(((n - t) / 1000) * rate()); t = n; if (k > 0) send(Math.min(k, 200000)) }, 20) }
const up = (s: net.Server) => new Promise<number>(ok => s.listen(0, '127.0.0.1', () => ok((s.address() as net.AddressInfo).port)))

/** at: where the signals are right now, when it hangs on an IF */
export async function rtlTcp(at?: () => number[]) {
  const cmds: [number, number][] = [], all = new Set<net.Socket>()
  const s = net.createServer(k => {
    all.add(k); k.on('error', () => {})
    let hz = 100e6, rate = 2.048e6; const w = wave(() => hz, () => rate, at), h = Buffer.alloc(12); h.write('RTL0'); h.writeUInt32BE(5, 4); h.writeUInt32BE(29, 8)
    // the head comes in two parts, like it can on a slow line
    k.write(h.subarray(0, 5)); setTimeout(() => k.write(h.subarray(5)), 30)
    k.on('data', (d: Buffer) => { for (let i = 0; i + 5 <= d.length; i += 5) { const c = d[i], v = d.readUInt32BE(i + 1); cmds.push([c, v]); if (c === 1) hz = v; if (c === 2) rate = v } })
    const t = flow(() => rate, n => { if (!cmds.length) return; const f = w(n), b = Buffer.alloc(n * 2); for (let i = 0; i < b.length; i++) b[i] = Math.max(0, Math.min(255, Math.round(f[i] * 128 + 127.4))); k.write(b.subarray(0, 1001)); k.write(b.subarray(1001)) })
    k.on('close', () => { clearInterval(t); all.delete(k) })
  })
  return { port: await up(s), cmds, get on() { return all.size }, close: () => { all.forEach(k => k.destroy()); s.close() } }
}
export async function spyServer() {
  const set: Record<number, number> = {}, all = new Set<net.Socket>(); let hello = ''
  const s = net.createServer(k => {
    all.add(k); k.on('error', () => {})
    const top = 3e6, rate = () => top / 2 ** (set[102] ?? 0), w = wave(() => set[101] ?? 0, rate); let seq = 0, q = Buffer.alloc(0)
    const msg = (t: number, b: Buffer) => { const h = Buffer.alloc(20); [(2 << 24) | 1700, t, 1, seq++, b.length].forEach((v, i) => h.writeUInt32LE(v >>> 0, i * 4)); k.write(Buffer.concat([h, b])) }
    k.on('data', (d: Buffer) => {
      q = Buffer.concat([q, d])
      while (q.length >= 8) {
        const c = q.readUInt32LE(0), n = q.readUInt32LE(4); if (q.length < 8 + n) return
        const b = q.subarray(8, 8 + n); q = q.subarray(8 + n)
        if (c === 0) {
          hello = b.subarray(4).toString(); const i = Buffer.alloc(48); [1, 77, top, 2.4e6, 8, 0, 21, 500, 30e6, 16, 1, 0].forEach((v, j) => i.writeUInt32LE(v, j * 4)); msg(0, i)
          const y = Buffer.alloc(36); y.writeUInt32LE(1); msg(1, y)
        }
        if (c === 2) set[b.readUInt32LE(0)] = b.readUInt32LE(4)
      }
    })
    const t = flow(rate, n => { if (set[1] !== 1 || set[100] !== 2) return; for (let m = n; m > 0; m -= 8192) { const f = w(Math.min(m, 8192)), b = Buffer.alloc(f.length * 2); f.forEach((v, i) => b.writeInt16LE(Math.round(v * 32767), i * 2)); msg(101, b) } })
    k.on('close', () => { clearInterval(t); all.delete(k) })
  })
  return { port: await up(s), set, hello: () => hello, get on() { return all.size }, close: () => { all.forEach(k => k.destroy()); s.close() } }
}
/** half: sends half of what the SDR takes in */
export async function sdrConnect(o: { half?: boolean; hz?: number; stopped?: boolean } = {}) {
  let hz = o.hz ?? 14.1e6, on = false; const sets: string[] = [], told = 2e6, rate = o.half ? told / 2 : told
  const s = new WebSocketServer({ port: 0, host: '127.0.0.1' }); await new Promise(ok => s.on('listening', ok))
  s.on('connection', k => {
    const w = wave(() => hz, () => rate), say = (property: string, value: string) => k.send(JSON.stringify({ event_type: 'property_changed', property, value }))
    k.on('message', d => {
      const m = JSON.parse(d.toString()) as { event_type: string; property: string; value: string }
      if (m.event_type === 'get_property') say(m.property, m.property === 'device_sample_rate' ? String(told) : m.property === 'device_center_frequency' ? String(hz) : 'true')
      if (m.event_type === 'iq_stream_enable') on = m.value === 'true'
      if (m.event_type === 'set_property') { sets.push(`${m.property} ${m.value}`); hz = +m.value; say(m.property, m.value) }
    })
    const t = flow(() => rate, n => { if (!on || o.stopped || k.readyState !== 1) return; const f = w(n), b = Buffer.alloc(2 + f.length * 2); b.writeUInt16LE(2); f.forEach((v, i) => b.writeInt16LE(Math.round(v * 32767), 2 + i * 2)); k.send(b) })
    k.on('close', () => clearInterval(t))
  })
  return { port: (s.address() as net.AddressInfo).port, sets, on: () => on, close: () => { s.clients.forEach(k => k.terminate()); s.close() } }
}
