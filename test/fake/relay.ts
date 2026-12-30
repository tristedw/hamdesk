import http from 'node:http'
import { createHash, createHmac } from 'node:crypto'
import { WebSocketServer, type WebSocket } from 'ws'

/** Does what relay/worker.js does. For the real one: wrangler dev --var OWNER:<sha256 of the pass in the test>, then HAMDESK_RELAY=host:port. */
export async function relay(port: number, pass: string, o: { spy?: (d: Buffer) => Buffer; /** from before friends */ old?: boolean } = {}) {
  let st: WebSocket | null = null, g: WebSocket | null = null, id = 0, stuck = false, on = '', list: string[] = []
  const owner = createHash('sha256').update(pass).digest('hex')
  const whoIs = (p: string) => (p === pass ? '' : !o.old && p.length === 55 && createHmac('sha256', owner).update(`friend|${p.slice(0, 12)}`).digest('base64url') === p.slice(12) ? p.slice(0, 12) : null)
  const srv = http.createServer((_q, s) => { s.writeHead(426).end() }), wss = new WebSocketServer({ noServer: true })
  srv.on('upgrade', (q, sk, head) => {
    const no = (n: number, h = '') => sk.end(`HTTP/1.1 ${n} No\r\n${h}Content-Length: 0\r\nConnection: close\r\n\r\n`), as = q.headers['x-hamdesk'], who = whoIs((q.headers.authorization ?? '').slice(7))
    if (who === null || (who && (as !== 'guest' || !list.includes(who)))) return no(403)
    if (as === 'guest' && !st) return no(404)
    if (as === 'guest' && g && who && on !== who) { if (!on) st!.send(`w:${who}`); return no(423) }
    if (as === 'guest' && g && !who && on && q.headers['x-take'] === '0') return no(423, `x-who: ${on}\r\n`)
    wss.handleUpgrade(q, sk, head, w => {
      w.on('error', () => {})
      if (as === 'station') {
        st?.close(4409); g?.close(4404); st = w; g = null
        w.on('message', (d: Buffer, bin) => {
          if (stuck) return
          const t = bin ? '' : d.toString()
          if (bin) { if (g && d.readUInt32BE(0) === id) g.send(o.spy ? o.spy(Buffer.from(d.subarray(4))) : d.subarray(4)) }
          else if (t === 'p') w.send('q')
          else if (t.startsWith('g:') && !o.old) { list = t.slice(2).split(',').filter(Boolean); if (g && on && !list.includes(on)) { g.close(4403); g = null; w.send(`x:${id}`) } w.send('g') }
          else if (t === `x:${id}`) { g?.close(); g = null }
        })
        w.on('close', () => { if (st === w) { st = null; g?.close(4404); g = null } })
      } else {
        g?.close(4409); g = w; on = who; const n = ++id; st!.send(who ? `o:${n}:${who}` : `o:${n}`)
        w.on('message', d => { if (!stuck && g === w) st?.send(d as Buffer) })
        w.on('close', () => { if (g === w) { g = null; st?.send(`x:${n}`) } })
      }
    })
  })
  await new Promise<void>(f => srv.listen(port, '127.0.0.1', f))
  return { at: `127.0.0.1:${port}`, jam: () => { stuck = true }, cut: () => { for (const c of wss.clients) c.terminate() }, close: () => { for (const c of wss.clients) c.terminate(); srv.closeAllConnections(); return new Promise(f => srv.close(f)) } }
}
