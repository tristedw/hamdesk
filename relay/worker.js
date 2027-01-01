// Joins a HamDesk at the radio with a HamDesk somewhere else. Both dial out to here.
// What passes through is encrypted by HamDesk, this end cannot read it.
import { DurableObject } from 'cloudflare:workers'

const hash = async t => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(x => x.toString(16).padStart(2, '0')).join('')
const no = (status, text, headers) => new Response(text, { status, headers })
const page = webSocket => new Response(null, { status: 101, webSocket, headers: { 'sec-websocket-protocol': 'hamdesk' } })
/** A page never sees why it was turned away, so it is let in and told. */
const why = status => { const [there, here] = Object.values(new WebSocketPair()); here.accept(); here.close(4000 + status, 'No'); return page(there) }
/** A friend's pass is an id and a seal the station made from the owner's hash. Says who it is, null when it is not real. */
async function friend(pass, owner) {
  if (pass.length !== 55) return null
  const id = pass.slice(0, 12), e = new TextEncoder(), k = await crypto.subtle.importKey('raw', e.encode(owner), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  try { return await crypto.subtle.verify('HMAC', k, Uint8Array.from(atob(pass.slice(12).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)), e.encode(`friend|${id}`)) ? id : null } catch { return null }
}
/** Friends at the station at the same time, the owner has places of their own. */
const MOST = 6
/** Friends who were cut off, so they don't use up requests by trying. */
const off = new Map()

export default {
  async fetch(q, env) {
    if (q.headers.get('upgrade')?.toLowerCase() !== 'websocket') return no(404, 'Not found')
    // browsers always send an origin, HamDesk never does. Only the phone page from here may be a browser
    const from = q.headers.get('origin'), u = new URL(q.url), phone = from !== null
    if (phone !== (u.pathname === '/phone/ws') || (phone && from !== u.origin)) return no(404, 'Not found')
    // a page can not set headers, so there the pass and the name of the phone come as protocols
    const [kind, ticket, me] = phone ? (q.headers.get('sec-websocket-protocol') ?? '').split(',').map(x => x.trim()) : []
    // OWNER is a hash, set when this was deployed. Without it nobody gets in
    const pass = phone ? kind === 'hamdesk' && /^[\w-]{55}$/.test(ticket) && ticket : q.headers.get('authorization')?.match(/^Bearer ([\w-]{20,80})$/)?.[1]
    if (!pass || !env.OWNER) return phone ? why(403) : no(403, 'No')
    const who = await hash(pass) === env.OWNER ? '' : await friend(pass, env.OWNER)
    // only the owner can be the station, and the owner's own pass has no business in a browser
    if (who === null || (phone && !who) || (who && ((!phone && q.headers.get('x-hamdesk') !== 'guest') || off.get(who) > Date.now()))) return phone ? why(403) : no(403, 'No')
    const headers = new Headers(q.headers)
    headers.set('x-who', who)
    if (phone) { headers.set('x-hamdesk', 'guest'); headers.set('x-me', me ?? ''); headers.delete('x-take') }
    let r
    try { r = await env.ROOM.get(env.ROOM.idFromName('main')).fetch(new Request(q, { headers })) }
    catch (e) { r = /exceed|free tier/i.test(e.message) ? no(429, 'Used up for today') : no(503, 'Try again') }
    if (r.status === 403 && who) { if (off.size > 500) off.clear(); off.set(who, Date.now() + 20000) }
    return !phone ? r : r.status === 101 ? page(r.webSocket) : why(r.status)
  }
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('p', 'q'))
  }
  all(as) { return this.ctx.getWebSockets(as).filter(w => w.readyState === 1 && !w.deserializeAttachment().old) }
  live(as) { return this.ctx.getWebSockets(as).find(w => w.readyState === 1 && !w.deserializeAttachment().old) }
  end(w, code, why) { w.serializeAttachment({ ...w.deserializeAttachment(), old: true }); try { w.close(code, why) } catch {} }

  async fetch(q) {
    const as = q.headers.get('x-hamdesk'), who = q.headers.get('x-who') ?? ''
    if (as !== 'station' && as !== 'guest') return no(400, 'Who')
    if (as === 'guest' && !this.live('station')) return no(404, 'The station is not here')
    if (who && !(await this.ctx.storage.get('friends') ?? []).includes(who)) return no(403, 'No')
    const me = (q.headers.get('x-me') ?? '').slice(0, 20), many = as === 'station' ? q.headers.get('x-many') === '1' : this.live('station').deserializeAttachment().many
    let old = this.all(as)
    if (as === 'guest' && many) {
      // the station decides who operates, here only a lost link makes way for the same person
      old = old.filter(w => { const a = w.deserializeAttachment(); return a.who === who && (who || a.me === me) })
      const others = this.all(as).filter(w => !old.includes(w) && !who === !w.deserializeAttachment().who)
      if (others.length >= (who ? MOST : 3)) return no(423, 'Full', { 'x-full': '1' })
    } else if (as === 'guest' && old[0]) {
      const on = old[0].deserializeAttachment()
      // a friend never pushes anyone off, the owner is asked first
      if (who && on.who !== who) { if (!on.who) this.live('station')?.send(`w:${who}`); return no(423, 'In use') }
      if (!who && on.who && q.headers.get('x-take') === '0') return no(423, 'In use', { 'x-who': on.who })
    }
    const id = await this.ctx.storage.get('n') ?? 0
    await this.ctx.storage.put('n', id + 1)
    const [there, here] = Object.values(new WebSocketPair())
    // the newest one wins, the old one may be a dead link
    if (as === 'station') for (const g of this.all('guest')) this.end(g, 4404, 'The station left')
    for (const w of old) {
      this.end(w, 4409, 'Replaced')
      if (as === 'guest' && many) this.live('station')?.send(`x:${w.deserializeAttachment().id}`)
    }
    this.ctx.acceptWebSocket(here, [as, `n${id}`])
    here.serializeAttachment({ as, id, who, me, many })
    if (as === 'station' && many) { here.send('many'); here.send('page') }
    if (as === 'guest') this.live('station')?.send(who ? `o:${id}:${who}` : `o:${id}`)
    return new Response(null, { status: 101, webSocket: there })
  }
  guest(id) { return this.ctx.getWebSockets(`n${id}`).find(w => { const a = w.deserializeAttachment(); return a.as === 'guest' && !a.old && w.readyState === 1 }) }
  async webSocketMessage(w, d) {
    const me = w.deserializeAttachment()
    if (me.old) return
    if (me.as === 'guest') {
      const s = typeof d !== 'string' && this.live('station')
      if (!s) return
      if (!s.deserializeAttachment().many) { s.send(d); return }
      // the station has to know who it is from
      const b = new Uint8Array(d.byteLength + 4)
      new DataView(b.buffer).setUint32(0, me.id); b.set(new Uint8Array(d), 4); s.send(b)
      return
    }
    if (typeof d === 'string') {
      if (/^g:[\w,-]{0,1000}$/.test(d)) {
        const l = d.slice(2).split(',').filter(x => x.length === 12)
        if (JSON.stringify(await this.ctx.storage.get('friends') ?? []) !== JSON.stringify(l)) await this.ctx.storage.put('friends', l)
        for (const g of this.all('guest')) { const a = g.deserializeAttachment(); if (a.who && !l.includes(a.who)) { this.end(g, 4403, 'No'); w.send(`x:${a.id}`) } }
        w.send('g')
      } else if (/^x:\d+$/.test(d)) { const g = this.guest(d.slice(2)); if (g) this.end(g, 1000, 'Closed') }
      return
    }
    if (d.byteLength <= 4) return
    // four bytes say who it is for, all ones means a part for each: who, how long, and what
    const v = new DataView(d), n = v.getUint32(0)
    if (n !== 0xffffffff) { this.guest(n)?.send(d.slice(4)); return }
    for (let i = 4; i + 8 <= d.byteLength;) {
      const len = v.getUint32(i + 4)
      this.guest(v.getUint32(i))?.send(d.slice(i + 8, i + 8 + len))
      i += 8 + len
    }
  }
  webSocketClose(w) { this.gone(w) }
  webSocketError(w) { this.gone(w) }
  gone(w) {
    const me = w.deserializeAttachment()
    if (me.old) return
    this.end(w, 1000, '')
    if (me.as === 'guest') this.live('station')?.send(`x:${me.id}`)
    else for (const g of this.all('guest')) this.end(g, 4404, 'The station left')
  }
}
