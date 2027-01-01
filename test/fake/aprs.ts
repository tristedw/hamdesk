import net from 'node:net'

/** An APRS server on this computer. Keeps what people send it, so a test can see that it was only a login. */
export class FakeAprs {
  got: string[] = []
  socks = new Set<net.Socket>()
  port = 0
  private srv = net.createServer(s => {
    this.socks.add(s); s.on('error', () => {}); s.on('close', () => this.socks.delete(s))
    s.write('# pretend 1.0\r\n')
    let b = ''
    s.on('data', d => { b += d; const l = b.split('\r\n'); b = l.pop()!; for (const x of l) { this.got.push(x); const m = x.match(/^user (\S+)/); if (m) s.write(`# logresp ${m[1]} unverified, server PRETEND\r\n`) } })
  })
  open(port = 0) { return new Promise<number>(f => this.srv.listen(port, '127.0.0.1', () => f(this.port = (this.srv.address() as net.AddressInfo).port))) }
  say(...l: string[]) { for (const s of this.socks) s.write(l.map(x => x + '\r\n').join('')) }
  close() { this.socks.forEach(s => s.destroy()); this.srv.close() }
}
const two = (n: number, w = 2) => String(n).padStart(w, '0')
/** A place the way packets have it. */
export const pos = (lat: number, lon: number, sym = '/>') => { const f = (v: number, w: number) => { const a = Math.abs(v), d = Math.floor(a); return two(d, w) + ((a - d) * 60).toFixed(2).padStart(5, '0') }; return `${f(lat, 2)}${lat < 0 ? 'S' : 'N'}${sym[0]}${f(lon, 3)}${lon < 0 ? 'W' : 'E'}${sym[1]}` }
