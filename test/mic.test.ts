import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import WebSocket from 'ws'
import { serve } from '../src/server/http.ts'
import { rigCfg } from '../src/core/settings.ts'
import { BLOCK, Blocks, Line, RATE, Resample, toInt } from '../src/core/voice.ts'

const open: (() => unknown)[] = []
afterEach(async () => { for (const f of open.splice(0).reverse()) await f() })
const nap = (ms: number) => new Promise(r => setTimeout(r, ms))
const wait = async (f: () => unknown, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return; await nap(10) } throw new Error('timed out waiting for ' + f) }

describe('voice blocks', () => {
  const run = (from: number, hz: number) => { const r = new Resample(from, RATE), o: number[] = []; for (let i = 0; i < from; i += 512) o.push(...r.push(Float32Array.from({ length: 512 }, (_, k) => Math.sin(2 * Math.PI * hz * (i + k) / from)))); return o }
  const loud = (o: number[]) => Math.max(...o.slice(2000, 12000).map(Math.abs))
  it.each([48000, 44100, 16000, 8000])('takes %i Hz to 16000', from => {
    const o = run(from, 1000); expect(Math.abs(o.length - RATE)).toBeLessThan(600); expect(loud(o)).toBeGreaterThan(0.97); expect(loud(o)).toBeLessThan(1.03)
    let turns = 0; for (let i = 2001; i < 10001; i++) if (o[i - 1] < 0 && o[i] >= 0) turns++
    expect(Math.abs(turns - 500)).toBeLessThan(3)
  })
  it('does not fold high sounds back into the voice', () => { expect(loud(run(48000, 11000))).toBeLessThan(0.02) })
  it('makes even blocks', () => { const n: number[] = [], b = new Blocks(BLOCK, d => n.push(d.length)); b.push(new Float32Array(500)); b.push(new Float32Array(500)); expect(n).toEqual([320, 320, 320]) })
  it('lines blocks up, and drops what comes far too late', () => {
    const l = new Line(0.15, 0.6)
    expect(l.next(1, 0.02)).toBeCloseTo(1.15); expect(l.next(1.01, 0.02)).toBeCloseTo(1.17)
    for (let i = 0; i < 40; i++) l.next(1.02, 0.02)
    expect(l.next(1.02, 0.02)).toBeNull(); expect(l.next(5, 0.02)).toBeCloseTo(5.15)
  })
})

describe('remote mic', () => {
  let port = 24000 + Math.floor(Math.random() * 20000)
  const app = async (o: { mode?: string; out?: string } = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-')), r = await serve({ dir, ui: 'src/ui', data: 'data', version: '0.0.1' }), p = ++port
    open.push(() => r.close())
    r.hub.api.setSettings({ ...r.hub.set, udpIn: false, wsjt: { ...r.hub.set.wsjt, on: false, rigctl: false }, rigs: [{ ...rigCfg(1), kind: 'sim' }, rigCfg(2)], audio: { ...r.hub.set.audio, voiceOut: [o.out ?? 'radio', ''] }, remoteMic: { on: true, port: p, key: '' } })
    await wait(() => r.hub.mic?.up)
    const rig = (r.hub as unknown as { rigs: { s: { ptt: boolean; mode: string } }[] }).rigs[0]
    r.hub.api.mode(1, o.mode ?? 'USB'); await wait(() => rig.s.mode === (o.mode ?? 'USB'))
    const heard: (string | undefined)[] = [], emit = r.hub.emit.bind(r.hub)
    r.hub.emit = ((k: never, v: { d?: string }) => { if (k === 'mic') heard.push(v.d); return emit(k, v as never) }) as never
    return { r, p, rig, heard, key: r.hub.set.remoteMic.key }
  }
  const page = async (p: number, key: string, origin = `http://localhost:${p}`) => {
    const w = new WebSocket(`ws://localhost:${p}`, { origin, family: 4 } as never), got: Record<string, unknown>[] = [], bin: Buffer[] = []; let gone = false
    w.on('error', () => {}); w.on('close', () => { gone = true }); w.on('message', (d, b) => { if (b) bin.push(d as Buffer); else got.push(JSON.parse(d.toString())) })
    open.push(() => w.terminate())
    w.on('open', () => w.send(JSON.stringify({ k: 'hi', key })))
    await wait(() => got.length || gone)
    return { w, got, bin, gone: () => gone, say: (m: object) => w.send(JSON.stringify(m)), voice: () => w.send(Buffer.from(toInt(new Float32Array(BLOCK).fill(0.1)).buffer)) }
  }
  const last = (g: Record<string, unknown>[], k: string) => g.filter(x => x.k === k).at(-1)

  it('makes a key of its own and turns wrong ones away', async () => {
    const { p, key } = await app(); expect(key.length).toBe(24)
    const a = await page(p, 'x'.repeat(24)); expect(a.got[0].k).toBe('no'); await wait(a.gone)
    const b = await page(p, key, 'http://evil.example'); expect(b.gone()).toBe(true)
    const code = (path: string, host: string) => new Promise(ok => http.get({ host: '127.0.0.1', port: p, path, headers: { host } }, q => { q.resume(); ok(q.statusCode) }))
    expect(await code('/', 'evil.example')).toBe(403); expect(await code('/', 'localhost:9000')).toBe(200); expect(await code('/index.html', 'localhost')).toBe(404); expect(await code('/assets/..%2f..%2fpackage.json', 'localhost')).toBe(404)
  })
  it('sends while held, plays the sound, and lets the end of a word out', async () => {
    const { p, key, rig, heard } = await app(), a = await page(p, key)
    a.voice(); await nap(50); expect(heard).toEqual([])
    a.say({ k: 'talk', on: true }); await wait(() => rig.s.ptt)
    a.voice(); a.voice(); await wait(() => heard.length === 2)
    a.say({ k: 'talk', on: false }); await nap(120); expect(rig.s.ptt).toBe(true); await wait(() => !rig.s.ptt)
    expect(heard.at(-1)).toBeUndefined(); await wait(() => last(a.got, 'state')!.tx === false)
  })
  it('stops when the link drops or the sound stops', async () => {
    const { p, key, rig } = await app(), a = await page(p, key)
    a.say({ k: 'talk', on: true }); await wait(() => rig.s.ptt); await wait(() => !rig.s.ptt, 1500); await wait(() => last(a.got, 'why')); expect(last(a.got, 'why')!.why).toMatch(/stopped coming/)
    a.say({ k: 'talk', on: true }); await wait(() => rig.s.ptt); a.w.terminate(); await wait(() => !rig.s.ptt, 400)
  })
  it('stops when the station stops it, and needs a new press', async () => {
    const { r, p, key, rig, heard } = await app(), a = await page(p, key)
    a.say({ k: 'talk', on: true }); await wait(() => rig.s.ptt); a.voice(); r.hub.stopTx(); expect(rig.s.ptt).toBe(false)
    await wait(() => last(a.got, 'why')); const n = heard.length; a.voice(); await nap(60); expect(heard.length).toBe(n); expect(rig.s.ptt).toBe(false)
  })
  it('stays out of CW, and off when the radio sound is not picked', async () => {
    const a = await app({ mode: 'CW' }), x = await page(a.p, a.key); x.say({ k: 'talk', on: true }); await wait(() => last(x.got, 'why')); expect(a.rig.s.ptt).toBe(false)
    const b = await app({ out: '' }), y = await page(b.p, b.key); y.say({ k: 'talk', on: true }); await wait(() => last(y.got, 'why')); expect(b.rig.s.ptt).toBe(false)
  })
  it('sends the sound check back without the radio', async () => {
    const { p, key, rig, heard } = await app(), a = await page(p, key)
    a.say({ k: 'echo', on: true }); a.voice(); await wait(() => a.bin.length === 1); expect(a.bin[0].length).toBe(BLOCK * 2); expect(heard).toEqual([]); expect(rig.s.ptt).toBe(false)
  })
  it('gives the mic to the newest page', async () => {
    const { p, key, rig } = await app(), a = await page(p, key)
    a.say({ k: 'talk', on: true }); await wait(() => rig.s.ptt); const b = await page(p, key); await wait(a.gone); expect(rig.s.ptt).toBe(false); expect(last(a.got, 'moved')).toBeTruthy(); expect(b.gone()).toBe(false)
  })
  it('closes the door when switched off', async () => {
    const { r, p, key, rig } = await app(), a = await page(p, key); a.say({ k: 'talk', on: true }); await wait(() => rig.s.ptt)
    r.hub.api.setSettings({ ...r.hub.set, remoteMic: { ...r.hub.set.remoteMic, on: false } }); await wait(a.gone); expect(rig.s.ptt).toBe(false)
  })
})
