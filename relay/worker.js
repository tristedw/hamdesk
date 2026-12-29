// Joins a HamDesk at the radio with a HamDesk somewhere else. Both dial out to here.
// What passes through is encrypted by HamDesk, this end cannot read it.
import { DurableObject } from 'cloudflare:workers'

const hash = async t => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(x => x.toString(16).padStart(2, '0')).join('')
const no = (status, text) => new Response(text, { status })

export default {
  fetch(q, env) {
    // browsers always send an origin, HamDesk never does
    if (q.headers.get('upgrade')?.toLowerCase() !== 'websocket' || q.headers.has('origin')) return no(426, 'HamDesk relay')
    if (!/^Bearer [\w-]{20,80}$/.test(q.headers.get('authorization') ?? '')) return no(403, 'No')
    return env.ROOM.get(env.ROOM.idFromName('main')).fetch(q)
  }
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('p', 'q'))
  }
  live(as) { return this.ctx.getWebSockets(as).find(w => w.readyState === 1 && !w.deserializeAttachment().old) }
  end(w, code, why) { w.serializeAttachment({ ...w.deserializeAttachment(), old: true }); try { w.close(code, why) } catch {} }

  async fetch(q) {
    const as = q.headers.get('x-hamdesk'), pass = await hash(q.headers.get('authorization'))
    if (as !== 'station' && as !== 'guest') return no(400, 'Who')
    // the first station here owns this relay
    let own = await this.ctx.storage.get('pass')
    if (!own && as === 'station') await this.ctx.storage.put('pass', own = pass)
    if (own !== pass) return no(403, 'No')
    if (as === 'guest' && !this.live('station')) return no(404, 'The station is not here')
    const id = await this.ctx.storage.get('n') ?? 0
    await this.ctx.storage.put('n', id + 1)
    const [there, here] = Object.values(new WebSocketPair())
    // the newest one wins, the old one may be a dead link
    const old = this.live(as), guest = this.live('guest')
    if (as === 'station' && guest) this.end(guest, 4404, 'The station left')
    if (old && old !== guest) this.end(old, 4409, 'Replaced')
    if (as === 'guest' && guest) this.end(guest, 4409, 'Replaced')
    this.ctx.acceptWebSocket(here, [as])
    here.serializeAttachment({ as, id })
    if (as === 'guest') this.live('station')?.send(`o:${id}`)
    return new Response(null, { status: 101, webSocket: there })
  }
  webSocketMessage(w, d) {
    const me = w.deserializeAttachment()
    if (me.old) return
    if (me.as === 'guest') { if (typeof d !== 'string') this.live('station')?.send(d); return }
    const g = this.live('guest')
    if (!g) return
    const id = g.deserializeAttachment().id
    if (typeof d === 'string') { if (d === `x:${id}`) this.end(g, 1000, 'Closed') }
    // four bytes say which guest it is for
    else if (d.byteLength > 4 && new DataView(d).getUint32(0) === id) g.send(d.slice(4))
  }
  webSocketClose(w) { this.gone(w) }
  webSocketError(w) { this.gone(w) }
  gone(w) {
    const me = w.deserializeAttachment()
    if (me.old) return
    this.end(w, 1000, '')
    if (me.as === 'guest') this.live('station')?.send(`x:${me.id}`)
    else { const g = this.live('guest'); if (g) this.end(g, 4404, 'The station left') }
  }
}
