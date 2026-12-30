import { pickAnt } from '../src/server/hub.ts'
import { afterEach, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import net from 'node:net'
import dgram from 'node:dgram'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import WebSocket, { WebSocketServer } from 'ws'
import { regPorts } from '../src/server/link.ts'
import { HoldKey } from '../src/server/holdkey.ts'
import { serve, type Running } from '../src/server/http.ts'
import { bcd, unbcd, makeRig } from '../src/server/rigs.ts'
import { rigCfg, keyerCfg, type RigCfg } from '../src/core/settings.ts'
import { WinKeyer, cwMs } from '../src/server/keyer.ts'
import { wsEncode } from '../src/core/wsjt.ts'
import { blankLog } from '../src/core/exports.ts'
import type { Qso } from '../src/core/types.ts'

const open: (() => unknown)[] = []
afterEach(async () => { for (const f of open.splice(0).reverse()) await f() })
const wait = async (f: () => unknown, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return; await new Promise(r => setTimeout(r, 15)) } throw new Error('timed out waiting for ' + f) }
const tcp = (on: (s: net.Socket) => void) => new Promise<number>(r => { const socks = new Set<net.Socket>(); const s = net.createServer(c => { socks.add(c); c.on('error', () => {}); on(c) }); s.listen(0, '127.0.0.1', () => { open.push(() => { socks.forEach(c => c.destroy()); s.close() }); r((s.address() as net.AddressInfo).port) }) })
const app = async (over: Record<string, unknown> = {}) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-')); const r = await serve({ dir, ui: 'src/ui', data: 'data', version: '0.0.1' }); r.hub.api.setSettings({ ...r.hub.set, udpIn: false, wsjt: { ...r.hub.set.wsjt, rigctl: false }, station: { ...r.hub.set.station, call: 'K1ABC', cqz: 5, ituz: 8, state: 'CT', grid: 'FN31pr' }, ...over }); open.push(async () => { await r.close(); fs.rmSync(dir, { recursive: true, force: true }) }); return r }
const log = (r: Running, contest = 'CQWWCW') => { const b = blankLog({ id: '', contest, name: contest }); return r.hub.api.newLog({ contest, name: contest, start: b.start, cat: b.cat, exS: '5', ops: '', soapbox: '' }) }
const q = (r: Running, call: string, o: Partial<Qso> = {}): Qso => ({ id: 'id' + Math.random(), log: r.hub.cur!.id, ts: Date.now(), call, band: '20m', mode: 'CW', rx: 14025000, tx: 14025000, rstS: '599', rstR: '599', nrS: 1, exS: '5', x: { zone: '14' }, op: 'K1ABC', run: true, radio: 1, station: '', upd: Date.now(), ...o })

describe('antenna choice', () => {
  const a = (name: string, code: number, o = {}) => ({ name, code, bands: ['20m'], rotor: '', ...o }) as never
  it('goes by band, then by heading', () => {
    const l = [a('Europe', 1, { from: 20, to: 80 }), a('Japan', 2, { from: 300, to: 20 }), a('Side', 3, { from: 100, to: 140, both: true }), a('Vertical', 4)]
    expect([45, 350, 120, 290, 200].map(d => pickAnt(l, '20m', d)?.name)).toEqual(['Europe', 'Japan', 'Side', 'Side', 'Vertical'])
    expect(pickAnt(l, '40m', 45)).toBeUndefined()
  })
})

describe('radios', () => {
  const cfg = (o: Partial<RigCfg>, port: number): RigCfg => ({ ...rigCfg(1), poll: 30, host: '127.0.0.1', tcpPort: port, port: { path: 'tcp:127.0.0.1:' + port, baud: 19200 }, ...o })
  it('bcd', () => { expect(unbcd(bcd(14025120))).toBe(14025120); expect(bcd(14025120)).toEqual([0x20, 0x51, 0x02, 0x14, 0]) })
  it('icom', async () => {
    const st = { a: 14025000, b: 14030000, mode: 3, split: 0, ptt: 0 }, cw: string[] = []
    const port = await tcp(s => { let b: number[] = []; s.on('data', d => { for (const x of d as Buffer) { b.push(x); if (x !== 0xfd) continue; const f = b; b = []; const c = f[4], p = f.slice(5, -1); const re = (...y: number[]) => s.write(Buffer.from([0xfe, 0xfe, 0xe0, 0x94, ...y, 0xfd]))
      s.write(Buffer.from(f)) // real ci-v echoes
      if (c === 0x25 && p.length === 1) re(0x25, p[0], ...bcd(p[0] ? st.b : st.a)); else if (c === 0x25) st[p[0] ? 'b' : 'a'] = unbcd(p.slice(1)); else if (c === 0x05) st.a = unbcd(p); else if (c === 0x26 && p.length > 1) st.mode = p[1]; else if (c === 0x03) re(3, ...bcd(st.a)); else if (c === 0x04) re(4, st.mode, 1); else if (c === 0x06) st.mode = p[0]; else if (c === 0x0f) { if (p.length) st.split = p[0]; else re(0x0f, st.split) } else if (c === 0x17) cw.push(p[0] === 255 ? 'STOP' : Buffer.from(p).toString()); else if (c === 0x1c && p.length === 2) st.ptt = p[1] } }) })
    const r = makeRig(1, cfg({ kind: 'icom', civ: 0x94 }, port))!
    open.push(() => r.close())
    await wait(() => r.s.connected && r.s.freqB === 14030000 && r.s.mode === 'CW')
    r.setFreq('A', 21025500); await wait(() => st.a === 21025500)
    r.setMode('USB'); await wait(() => st.mode === 1)
    r.setSplit(true); await wait(() => st.split === 1)
    r.cw('cq test k1abc'); await wait(() => cw[0] === 'CQ TEST K1ABC'); r.cwStop(); await wait(() => cw.includes('STOP'))
    st.a = 7010000; await wait(() => r.s.freqA === 7010000)
  })
  it('icom scope', async () => {
    let sk: net.Socket | undefined
    const port = await tcp(s => { sk = s })
    const r = makeRig(1, cfg({ kind: 'icom', civ: 0x94 }, port))!; open.push(() => r.close())
    let got: { lo: number; hi: number; data: number[] } | undefined
    r.on('scope', s => { got = s }); await wait(() => sk)
    sk!.write(Buffer.from([0xfe, 0xfe, 0xe0, 0x94, 0x27, 0, 0, 1, 2, 0, ...bcd(14050000), ...bcd(25000), 0, 0xfd])); sk!.write(Buffer.from([0xfe, 0xfe, 0xe0, 0x94, 0x27, 0, 0, 2, 2, ...Array(100).fill(20), 0xfd]))
    await wait(() => got); expect(got).toMatchObject({ lo: 14025000, hi: 14075000 }); expect(got!.data).toHaveLength(100)
  })
  it('elecraft', async () => {
    const st = { a: 14025000, md: 3, sent: [] as string[] }
    const port = await tcp(s => s.on('data', d => { for (const c of d.toString().split(';')) { if (c === 'FA') s.write(`FA${String(st.a).padStart(11, '0')};`); else if (/^FA\d/.test(c)) st.a = +c.slice(2); else if (c === 'FB') s.write('FB00014030000;'); else if (c === 'IF') s.write(`IF${String(st.a).padStart(11, '0')}     +00500100003000101;`.replace('+0050', '+0050').replace(/;$/, ' ;')); else if (c) st.sent.push(c) } }))
    const r = makeRig(1, cfg({ kind: 'elecraft' }, port))!; open.push(() => r.close())
    await wait(() => r.s.connected && r.s.freqB === 14030000 && r.s.freqA === 14025000); r.setFreq('A', 7025000); await wait(() => st.a === 7025000); r.cw('test'); await wait(() => st.sent.includes('KY TEST')); r.cwSpeed(30); await wait(() => st.sent.includes('KS030'))
  })
  it('yaesu', async () => {
    const st = { a: 14025000, sent: [] as string[] }
    const port = await tcp(s => s.on('data', d => { for (const c of d.toString().split(';')) { if (c === 'FA') s.write(`FA${String(st.a).padStart(9, '0')};`); else if (/^FA\d/.test(c)) st.a = +c.slice(2); else if (c === 'MD0') s.write('MD02;'); else if (c === 'ST') s.write('ST1;'); else if (c) st.sent.push(c) } }))
    const r = makeRig(1, cfg({ kind: 'yaesu' }, port), 'st')!; open.push(() => r.close())
    await wait(() => r.s.mode === 'USB' && r.s.split); r.setFreq('A', 28400000); await wait(() => st.a === 28400000); r.ptt(true); await wait(() => st.sent.includes('TX1'))
  })
  it('yaesu 817', async () => {
    let set = 0
    const port = await tcp(s => s.on('data', d => { const b = d as Buffer; for (let i = 0; i + 5 <= b.length; i += 5) { if (b[i + 4] === 3) s.write(Buffer.from([0x01, 0x40, 0x25, 0x00, 0x02])); if (b[i + 4] === 1) set = parseInt(b.subarray(i, i + 4).toString('hex')) * 10 } }))
    const r = makeRig(1, cfg({ kind: 'yaesu5' }, port))!; open.push(() => r.close())
    await wait(() => r.s.freqA === 14025000 && r.s.mode === 'CW' && r.s.connected); r.setFreq('A', 7031000); await wait(() => set === 7031000)
  })
  it('hamlib client against our own radio sharing', async () => {
    const { RigServer } = await import('../src/server/aux.ts')
    const sim = makeRig(1, cfg({ kind: 'sim' }, 0))!
    const port = 20000 + Math.floor(Math.random() * 20000)
    const srv = new RigServer(port, () => sim, on => sim.ptt(on), e => { throw new Error(e) }); open.push(() => srv.close())
    const r = makeRig(1, cfg({ kind: 'hamlib' }, port))!; open.push(() => r.close())
    await wait(() => r.s.connected && r.s.freqA === 14025000)
    r.setFreq('A', 18075000); await wait(() => sim.s.freqA === 18075000); r.setMode('USB'); await wait(() => sim.s.mode === 'USB'); r.ptt(true); await wait(() => sim.s.ptt); sim.setFreq('A', 3525000); await wait(() => r.s.freqA === 3525000)
  })
  it('flex', async () => {
    const got: string[] = []
    const port = await tcp(s => { s.write('V1.4\nH1234\n'); s.on('data', d => { for (const l of d.toString().split('\n')) if (l) { got.push(l.split('|')[1]); if (/sub slice/.test(l)) s.write('S1|slice 0 in_use=1 RF_frequency=14.025000 mode=CW tx=1\nS1|slice 1 in_use=1 RF_frequency=14.030000 mode=CW tx=0\n') } }) })
    const r = makeRig(1, cfg({ kind: 'flex' }, port))!; open.push(() => r.close())
    await wait(() => r.s.freqA === 14025000 && r.s.freqB === 14030000 && got.length > 2); r.setFreq('A', 7010000); await wait(() => got.some(x => x.startsWith('slice tune 0 7.010000'))); r.cw('cq de'); await wait(() => got.includes('cwx send "cq\x7fde"'))
  })
  it('tci', async () => {
    const got: string[] = []
    const w = new WebSocketServer({ port: 0, host: '127.0.0.1' }); await new Promise(r => w.on('listening', r)); open.push(() => { w.clients.forEach(c => c.terminate()); w.close() })
    w.on('connection', s => { s.send('vfo:0,0,21030000;modulation:0,cw;'); s.on('message', d => got.push(d.toString())) })
    const r = makeRig(1, cfg({ kind: 'tci' }, (w.address() as net.AddressInfo).port))!; open.push(() => r.close())
    await wait(() => r.s.freqA === 21030000 && r.s.mode === 'CW'); r.setFreq('B', 21040000); await wait(() => got.includes('vfo:0,1,21040000;')); r.cw('tu, k1a'); await wait(() => got.includes('cw_macros:0,tu~ k1a;'))
  })
  it('winkeyer', async () => {
    let txt = '', stopped = 0, speed = 0
    const port = await tcp(s => s.on('data', d => { const b = [...(d as Buffer)]; while (b.length) { const c = b.shift()!; if (c === 0) { if (b.shift() === 2) s.write(Buffer.from([23])) } else if (c === 0x0a) { stopped++; txt = '' } else if (c === 2) speed = b.shift()!; else if (c === 5) b.splice(0, 3); else if (c === 4) b.splice(0, 2); else if ([1, 3, 9, 0x0b, 0x0e, 0x10, 0x11].includes(c)) b.shift(); else if (c >= 32) txt += String.fromCharCode(c) } if (txt) { s.write(Buffer.from([0xc4])); setTimeout(() => s.write(Buffer.from([0xc0])), 200) } }))
    const k = new WinKeyer({ ...keyerCfg(1), port: { path: 'tcp:127.0.0.1:' + port, baud: 1200 } }); open.push(() => k.close())
    await wait(() => k.ok); expect(k.version).toBe(23); k.speed(32); await wait(() => speed === 32)
    const t = Date.now(); expect(await k.send('cq test')).toBe(true); expect(Date.now() - t).toBeGreaterThan(150); expect(txt).toBe('CQ TEST')
    const p = k.send('cq cq cq'); k.stop(); expect(await p).toBe(false); await wait(() => stopped > 0)
  })
  it('cw timing', () => expect(Math.round(cwMs('PARIS', 20))).toBe(Math.round((43 * 1200) / 20)))
})

describe('hub', () => {
  it('logs, scores and survives a restart', async () => {
    const r = await app(); log(r); r.hub.api.putQso(q(r, 'DL1ABC')); r.hub.api.putQso(q(r, 'JA1AA', { x: { zone: '25' }, nrS: 2 }))
    expect(r.hub.eng!.score_()).toBe(6 * 4); expect(r.hub.api.exportText('cabrillo')!.text).toContain('CLAIMED-SCORE: 24')
    const { Hub } = await import('../src/server/hub.ts'); const h2 = new Hub(r.hub.dir, 'data', 'x', () => {}); expect(h2.eng!.score_()).toBe(24); h2.close()
  })
  it('serials do not collide across radios', async () => { const r = await app(); log(r, 'CQWPXCW'); const a = r.hub.api.claimNr('20m'), b = r.hub.api.claimNr('15m'); expect([a, b]).toEqual([1, 2]); r.hub.api.putQso(q(r, 'DL1A', { nrS: 1 })); r.hub.api.freeNr('15m', 2); expect(r.hub.api.claimNr('20m')).toBe(2) })
  it('cluster login and spots', async () => {
    let got = ''
    const port = await tcp(s => { s.write('Welcome\r\nPlease enter your call: '); s.on('data', d => { got += d; if (/K1ABC/.test(String(d))) s.write('Hello\r\nDX de W3LPL:     14025.0  P5DX         up 2                           0000Z\r\n') }) })
    const r = await app({ clusters: [{ id: 'x', name: 'x', host: '127.0.0.1', port, login: '', init: '', on: true, keepalive: 0 }] })
    await wait(() => r.hub.spots.m.size === 1); expect([...r.hub.spots.m.values()][0].call).toBe('P5DX'); r.hub.api.spot({ call: 'E51DX', freq: 21025000, mode: 'CW', comment: 'loud', send: true }); await wait(() => got.includes('DX 21025.0 E51DX loud'))
  })
  it('flags busted spots', async () => { const r = await app(); const s = (call: string, by: string) => r.hub.addSpot({ id: `${call}|20m|CW`, call, freq: 14025000, band: '20m', mode: 'CW', ts: Date.now(), by, comment: '', src: 'rbn' }); s('DL1ABC', 'A'); s('DL1ABC', 'B'); s('DL1ABC', 'C'); s('DL1ABD', 'D'); expect(r.hub.spots.m.get('DL1ABD|20m|CW')!.bust).toBe('DL1ABC') })
  it('sends udp broadcasts', async () => {
    const got: string[] = []; const u = dgram.createSocket('udp4'); await new Promise<void>(f => u.bind(0, '127.0.0.1', f)); open.push(() => u.close()); u.on('message', d => got.push(d.toString())); const t = '127.0.0.1:' + u.address().port
    const r = await app({ udp: { on: true, radio: t, contact: t, score: '', spots: '', lookup: '', app: '' } }); log(r); const a = q(r, 'DL1ABC'); r.hub.api.putQso(a); await wait(() => got.some(x => x.includes('<contactinfo>'))); r.hub.api.putQso({ ...a, deleted: true, upd: a.upd + 5 }); await wait(() => got.some(x => x.includes('<contactdelete>')))
  })
  it('logs from WSJT-X once', async () => {
    const port = 21000 + Math.floor(Math.random() * 9000); const r = await app({ wsjt: { on: true, port: [port, port + 1], group: '', path: '', rigctl: false, rigctlPort: [0, 0], highlight: true } }); log(r, 'WWDIGI')
    const b = new wsEncode.W().head(12, 'WSJT-X').str('<call:6>DL1ABC<gridsquare:4>JO31<mode:3>FT8<qso_date:8>20261024<time_on:6>123000<band:3>20m<freq:9>14.075500<EOR>').out(); const u = dgram.createSocket('udp4'); open.push(() => u.close())
    await new Promise(f => setTimeout(f, 100)); u.send(b, port, '127.0.0.1'); u.send(b, port, '127.0.0.1'); await wait(() => r.hub.eng!.qsos.length); await new Promise(f => setTimeout(f, 100)); expect(r.hub.eng!.qsos).toHaveLength(1); expect(r.hub.eng!.points).toBe(2)
  })
  it('two stations share a log', async () => {
    const p1 = 31000 + Math.floor(Math.random() * 9000), n = (name: string, port: number, peers: string, key = 'pw') => ({ net: { on: true, name, key, port, peers, block: 'band', role: 'run', shareSpots: true } })
    const a = await app(n('A', p1, '')); log(a); a.hub.api.putQso(q(a, 'DL1ABC'))
    const b = await app(n('B', p1 + 1, '127.0.0.1:' + p1)); const bad = await app(n('C', p1 + 2, '127.0.0.1:' + p1, 'wrong'))
    await wait(() => [...(b.hub.net?.peers.values() ?? [])].some(p => p.up)); await wait(() => Object.keys(b.hub.api.netOffers()).length)
    const [pid, logs] = Object.entries(b.hub.api.netOffers())[0]; expect(b.hub.api.netJoin(pid, logs[0].id)).toBe(true); await wait(() => b.hub.eng?.qsos.length === 1)
    b.hub.api.putQso(q(b, 'JA1AA', { x: { zone: '25' } })); await wait(() => a.hub.eng!.qsos.length === 2); expect(a.hub.eng!.score_()).toBe(b.hub.eng!.score_())
    b.hub.ptt(1, true, 'CW'); await wait(() => [...a.hub.net!.peers.values()].some(p => p.tx)); expect(a.hub.ptt(1, true, 'CW').ok).toBe(false)
    expect(bad.hub.net!.peers.size).toBe(0)
  })
  it('takes a database from another logger', async () => {
    const f = path.join(os.tmpdir(), `n1-${Math.random()}.s3db`); const db = new DatabaseSync(f); db.exec("CREATE TABLE DXLOG(TS TEXT, Call TEXT, Freq REAL, QSXFreq REAL, Mode TEXT, ContestName TEXT, SNT TEXT, RCV TEXT, NR INT, Sect TEXT, Prec TEXT, CK INT, ZN INT, SentNr INT, Exchange1 TEXT, RadioNR INT, ContestNR INT, Operator TEXT, GridSquare TEXT, NetBiosName TEXT, IsRunQSO INT, MiscText TEXT, Name TEXT, Comment TEXT, Power TEXT, RoverLocation TEXT); CREATE TABLE ContestInstance(ContestID INT, ContestName TEXT, SentExchange TEXT, Operators TEXT);INSERT INTO DXLOG VALUES('2025-11-29 00:01:00','DL1ABC',14025.1,14025.1,'CW','CQWWCW','599','599',0,'','',0,14,1,'',1,7,'K1ABC','','SHACK',1,'','','','','');INSERT INTO ContestInstance VALUES(7,'CQWWCW','5','K1ABC');"); db.close()
    const r = await app(); const res = r.hub.api.importDb(fs.readFileSync(f).toString('base64')); fs.rmSync(f); expect(res).toEqual([{ name: 'CQ World Wide DX CW 2025-11-29', n: 1 }]); r.hub.api.openLog(r.hub.store.logs()[0].id); expect(r.hub.eng!.qsos[0]).toMatchObject({ call: 'DL1ABC', x: { zone: '14' }, rx: 14025100 }); expect(r.hub.eng!.score_()).toBe(6)
  })
  it('posts scores', async () => {
    let body = '', auth = ''; const s = http.createServer((a, b) => { auth = a.headers.authorization ?? ''; a.on('data', d => (body += d)); a.on('end', () => b.end('ok')) }); await new Promise<void>(f => s.listen(0, '127.0.0.1', f)); open.push(() => s.close())
    const r = await app({ score: { on: false, urls: `http://127.0.0.1:${(s.address() as net.AddressInfo).port}/post/`, user: 'K1ABC', pass: 'x', minutes: 2 } }); log(r); r.hub.api.putQso(q(r, 'DL1ABC')); r.hub.api.postScore(); await wait(() => body.includes('<score>6</score>')); expect(auth).toMatch(/^Basic /)
  })
  it('backup and wipe and recover', async () => { const r = await app(); log(r); r.hub.api.putQso(q(r, 'DL1ABC')); expect(fs.existsSync(r.hub.api.backup())).toBe(true); expect(r.hub.api.wipeLog()).toBe(1); expect(r.hub.eng!.qsos).toHaveLength(0); expect(r.hub.api.recover(0)).toBe(1) })
  it('adif import skips repeats', async () => { const r = await app(); log(r); r.hub.api.putQso(q(r, 'DL1ABC')); const t = r.hub.api.exportText('adif')!.text; expect(r.hub.api.importAdif(t)).toMatchObject({ added: 0, dup: 1 }) })
})

describe('door', () => {
  const get = (url: string, h: Record<string, string> = {}) => new Promise<{ s: number; h: http.IncomingHttpHeaders }>(f => http.get(url, { headers: h }, r => { r.resume(); f({ s: r.statusCode!, h: r.headers }) }))
  it('needs the token and the right host', async () => {
    const r = await app(), base = `http://127.0.0.1:${r.port}`
    expect((await get(base + '/')).s).toBe(401); expect((await get(r.url, { Host: 'evil.com' })).s).toBe(403)
    const ok = await get(r.url); expect(ok.s).toBe(302); const cookie = String(ok.h['set-cookie']).split(';')[0]
    expect((await get(base + '/d/cty', { Cookie: cookie })).s).toBe(200); expect((await get(base + '/wav/..%2f..%2fhamdesk.db', { Cookie: cookie })).s).toBe(400)
    const w = new WebSocket(`ws://127.0.0.1:${r.port}`, { headers: { Cookie: cookie, Origin: 'http://evil.com' } }); expect(await new Promise(f => { w.on('open', () => f('open')); w.on('error', () => f('no')) })).toBe('no')
    const g = new WebSocket(`ws://127.0.0.1:${r.port}`, { headers: { Cookie: cookie } }); await new Promise(f => g.on('open', f)); g.send(JSON.stringify([1, 'constructor', []])); expect(String(await new Promise(f => g.once('message', f)))).toContain('No such call')
  })
})

it('keeps its port, and takes another when it is in use', async () => {
  const d = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hd-'))
  const a = await serve({ dir: d(), ui: '.', data: 'data', version: 't' })
  const b = await serve({ dir: d(), ui: '.', data: 'data', version: 't', port: a.port, any: true })
  expect(b.port).not.toBe(a.port)
  await a.close()
  const c = await serve({ dir: d(), ui: '.', data: 'data', version: 't', port: a.port, any: true })
  expect(c.port).toBe(a.port)
  await b.close(); await c.close()
}, 15000)
it('waits for its port when the old app is slow to let go', async () => {
  const d = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hd-'))
  const a = await serve({ dir: d(), ui: '.', data: 'data', version: 't' })
  setTimeout(() => a.close(), 900)
  const b = await serve({ dir: d(), ui: '.', data: 'data', version: 't', port: a.port, any: true })
  expect(b.port).toBe(a.port)
  await b.close()
}, 15000)

it('finds virtual ports in the Windows registry', () => {
  const t = '\r\nHKEY_LOCAL_MACHINE\\HARDWARE\\DEVICEMAP\\SERIALCOMM\r\n    \\Device\\Silabser0    REG_SZ    COM3\r\n    \\Device\\com0com10    REG_SZ    COM5\r\n\r\n'
  expect(regPorts(t)).toEqual([{ path: 'COM3', name: '' }, { path: 'COM5', name: 'virtual port' }])
})

describe('talk key', () => {
  const voice = async (talk: object = {}) => {
    const r = await app(); r.hub.api.setSettings({ ...r.hub.set, rigs: [{ ...rigCfg(1), kind: 'sim' }, rigCfg(2)], talk: { ...r.hub.set.talk, ...talk } })
    const rig = r.hub.rigs[0]!; await wait(() => rig.s.connected); rig.setMode('USB'); await wait(() => rig.s.mode === 'USB')
    return { r, rig }
  }
  it('sends while held, and a message that ends does not cut it off', async () => {
    const { r, rig } = await voice()
    r.hub.api.talkKey(true); expect(rig.s.ptt).toBe(true); r.hub.api.talkKey(true)
    r.hub.api.ptt(1, false, ''); expect(rig.s.ptt).toBe(true)
    r.hub.api.talkKey(false); expect(rig.s.ptt).toBe(false)
    r.hub.api.holdTalk(true); expect(rig.s.ptt).toBe(true); r.hub.api.stop(); expect(rig.s.ptt).toBe(false)
  })
  it('toggles', async () => {
    const { r, rig } = await voice({ way: 'toggle' }), k = r.hub.api.talkKey
    k(true); k(false); expect(rig.s.ptt).toBe(true); k(true); k(false); expect(rig.s.ptt).toBe(false)
  })
  it('stays off in CW', async () => {
    const { r, rig } = await voice(); rig.setMode('CW'); await wait(() => rig.s.mode === 'CW')
    r.hub.api.talkKey(true); expect(rig.s.ptt).toBe(false)
  })
  it('lets go after the limit and when the window is gone', async () => {
    const { r, rig } = await voice({ limit: 1 }), g = await fetch(r.url, { redirect: 'manual' }), w = new WebSocket(`ws://127.0.0.1:${r.port}`, { headers: { Cookie: g.headers.get('set-cookie')!.split(';')[0] } }); await wait(() => w.readyState === 1)
    w.send(JSON.stringify([1, 'holdTalk', [true]])); await wait(() => rig.s.ptt); w.terminate(); await wait(() => !rig.s.ptt, 2000)
    r.hub.api.holdTalk(true); expect(rig.s.ptt).toBe(true); await wait(() => !rig.s.ptt, 7000)
  }, 15000)
  it('watches a key through the helper, and lets go if the helper dies', async () => {
    const got: boolean[] = [], js = "console.log('H 1');setTimeout(()=>console.log('K 1'),50);setTimeout(()=>process.exit(1),200)"
    const k = new HoldKey(0xa5, d => got.push(d), () => spawn(process.execPath, ['-e', js])); open.push(() => k.close())
    await wait(() => k.up); await wait(() => got.length === 2); expect(got).toEqual([true, false]); expect(k.up).toBe(false)
  })
})

describe('a quiet moment to restart in', () => {
  it('comes when nobody touched it, logged or came from away', async () => {
    const r = await app(), h = r.hub as unknown as { touched: number; logged: number; talking: number; host: unknown; noRestart: () => string }, min = 60000
    expect(h.noRestart()).toBe('You used HamDesk a moment ago')
    h.touched = Date.now() - 11 * min; expect(h.noRestart()).toBe('')
    r.hub.api.ui({ busy: 'There is a call in the entry line' }); expect(h.noRestart()).toContain('entry line')
    h.touched = Date.now() - 121 * min; expect(h.noRestart()).toBe('')
    log(r); r.hub.saveQso(q(r, 'K1A')); expect(h.noRestart()).toContain('logged a contact')
    h.logged = Date.now() - 31 * min; expect(h.noRestart()).toBe('')
    const was = h.host; h.host = { busy: () => true, close: () => {}, hear: () => {} }; expect(h.noRestart()).toBe('Someone is using this station'); h.host = was
    h.talking = 1; expect(h.noRestart()).toBe('The radio is sending'); h.talking = 0
    r.hub.api.ui({ busy: '' }); r.hub.api.here(); expect(h.noRestart()).toBe('You used HamDesk a moment ago')
  })
})
