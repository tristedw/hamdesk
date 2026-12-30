// Joins a HamDesk at the radio with a HamDesk somewhere else. Both dial out to here.
// What passes through is encrypted by HamDesk, this end cannot read it.
import { DurableObject } from 'cloudflare:workers'

const hash = async t => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(x => x.toString(16).padStart(2, '0')).join('')
const no = (status, text, headers) => new Response(text, { status, headers })
/** A friend's pass is an id and a seal the station made from the owner's hash. Says who it is, null when it is not real. */
async function friend(pass, owner) {
  if (pass.length !== 55) return null
  const id = pass.slice(0, 12), e = new TextEncoder(), k = await crypto.subtle.importKey('raw', e.encode(owner), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  try { return await crypto.subtle.verify('HMAC', k, Uint8Array.from(atob(pass.slice(12).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)), e.encode(`friend|${id}`)) ? id : null } catch { return null }
}
/** Friends who were cut off, so they don't use up requests by trying. */
const off = new Map()

export default {
  async fetch(q, env) {
    // browsers always send an origin, HamDesk never does
    if (q.headers.get('upgrade')?.toLowerCase() !== 'websocket' || q.headers.has('origin')) return no(404, 'Not found')
    // OWNER is a hash, set when this was deployed. Without it nobody gets in
    const pass = q.headers.get('authorization')?.match(/^Bearer ([\w-]{20,80})$/)?.[1]
    if (!pass || !env.OWNER) return no(403, 'No')
    const who = await hash(pass) === env.OWNER ? '' : await friend(pass, env.OWNER)
    // only the owner can be the station
    if (who === null || (who && (q.headers.get('x-hamdesk') !== 'guest' || off.get(who) > Date.now()))) return no(403, 'No')
    const headers = new Headers(q.headers)
    headers.set('x-who', who)
    try {
      const r = await env.ROOM.get(env.ROOM.idFromName('main')).fetch(new Request(q, { headers }))
      if (r.status === 403 && who) { if (off.size > 500) off.clear(); off.set(who, Date.now() + 20000) }
      return r
    }
    catch (e) { return /exceed|free tier/i.test(e.message) ? no(429, 'Used up for today') : no(503, 'Try again') }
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
    const as = q.headers.get('x-hamdesk'), who = q.headers.get('x-who') ?? ''
    if (as !== 'station' && as !== 'guest') return no(400, 'Who')
    if (as === 'guest' && !this.live('station')) return no(404, 'The station is not here')
    if (who && !(await this.ctx.storage.get('friends') ?? []).includes(who)) return no(403, 'No')
    const on = as === 'guest' && this.live('guest')?.deserializeAttachment()
    if (on) {
      // a friend never pushes anyone off, the owner is asked first
      if (who && on.who !== who) { if (!on.who) this.live('station')?.send(`w:${who}`); return no(423, 'In use') }
      if (!who && on.who && q.headers.get('x-take') === '0') return no(423, 'In use', { 'x-who': on.who })
    }
    const id = await this.ctx.storage.get('n') ?? 0
    await this.ctx.storage.put('n', id + 1)
    const [there, here] = Object.values(new WebSocketPair())
    // the newest one wins, the old one may be a dead link
    const old = this.live(as), guest = this.live('guest')
    if (as === 'station' && guest) this.end(guest, 4404, 'The station left')
    if (old && old !== guest) this.end(old, 4409, 'Replaced')
    if (as === 'guest' && guest) this.end(guest, 4409, 'Replaced')
    this.ctx.acceptWebSocket(here, [as])
    here.serializeAttachment({ as, id, who })
    if (as === 'guest') this.live('station')?.send(who ? `o:${id}:${who}` : `o:${id}`)
    return new Response(null, { status: 101, webSocket: there })
  }
  async webSocketMessage(w, d) {
    const me = w.deserializeAttachment()
    if (me.old) return
    if (me.as === 'guest') { if (typeof d !== 'string') this.live('station')?.send(d); return }
    const g = this.live('guest')
    if (typeof d === 'string' && /^g:[\w,-]{0,1000}$/.test(d)) {
      const l = d.slice(2).split(',').filter(x => x.length === 12), who = g?.deserializeAttachment().who
      if (JSON.stringify(await this.ctx.storage.get('friends') ?? []) !== JSON.stringify(l)) await this.ctx.storage.put('friends', l)
      if (who && !l.includes(who)) { this.end(g, 4403, 'No'); w.send(`x:${g.deserializeAttachment().id}`) }
      w.send('g')
      return
    }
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
