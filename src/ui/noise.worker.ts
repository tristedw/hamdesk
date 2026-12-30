import * as ort from 'onnxruntime-web/wasm'
import { Chain, BLOCK, type ChainSet } from '../core/noise/chain.ts'
import { CwFilter } from '../core/noise/cw.ts'
import { checkSet, Model, type Filter, type ModelInfo, type ModelSet } from '../core/noise/model.ts'
import { Plain, TOGETHER, hasSimd } from '../core/noise/plain.ts'
import { Far } from '../core/noise/far.ts'
import { Pick, type Kind } from '../core/noise/pick.ts'

export interface Loaded { updated: string; own: boolean; ssb: string; cw: string; early: boolean; cwEarly: boolean; ear: boolean; /** samples at a time */ size: number; problem: string }
export type ToWorker = { t: 'open'; set: ChainSet; port: MessagePort } | { t: 'set'; set: ChainSet } | { t: 'close' } | { t: 'look'; on: boolean } | { t: 'models' } | { t: 'clean'; id: number; x: Float32Array; set: ChainSet }
export type FromWorker = { t: 'loaded'; m: Loaded } | { t: 'mode'; k: Kind } | { t: 'cols'; a: Uint8Array; b: Uint8Array } | { t: 'stat'; in: number; out: number; load: number; whistles: number[]; delay: number; active: boolean; filter: string } | { t: 'heavy' } | { t: 'fail'; why: string } | { t: 'part'; id: number; done: number } | { t: 'cleaned'; id: number; y: Float32Array; why?: string }

const say = (m: FromWorker, x: Transferable[] = []) => (postMessage as (m: unknown, t: Transferable[]) => void)(m, x)
ort.env.wasm.numThreads = 1
ort.env.logLevel = 'error'
const simd = hasSimd()

type Got = { base: string; set: ModelSet; bytes: Partial<Record<'ssb' | 'cw' | 'detector', Uint8Array>> }
async function fetchSet(base: string): Promise<ModelSet | null> { const r = await fetch(base + 'model.json').catch(() => null); if (!r?.ok) return null; return checkSet(await r.json()) }
async function fetchAll(base: string, set: ModelSet): Promise<Got> {
  const bytes: Got['bytes'] = {}
  for (const k of ['ssb', 'cw', 'detector'] as const) {
    const m = set.models[k]
    if (!m) continue
    const r = await fetch(base + m.file)
    if (!r.ok) throw new Error(`${m.file} is missing`)
    const b = new Uint8Array(await r.arrayBuffer()), h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('')
    if (h !== m.sha256) throw new Error(`${m.file} is not the file model.json describes`)
    bytes[k] = b
  }
  return { base, set, bytes }
}
/** The user's own model folder wins when it is newer than what came with the app. */
async function find(): Promise<{ got: Got | null; problem: string }> {
  let problem = ''
  const app = await fetchSet('/d/noise/app/').catch(() => null)
  try { const own = await fetchSet('/d/noise/own/'); if (own && (!app || own.updated > app.updated)) { const got = await fetchAll('/d/noise/own/', own); for (const k of ['ssb', 'cw', 'detector'] as const) if (got.bytes[k]) (await open(got, k) as Filter).close?.(); return { got, problem } } } catch (e) { problem = `The models in your noise folder were skipped. ${(e as Error).message}` }
  try { if (app) return { got: await fetchAll('/d/noise/app/', app), problem } } catch (e) { problem = (e as Error).message }
  return { got: null, problem: problem || 'The voice model is missing from this copy of HamDesk' }
}
const plain = (g: Got, k: 'ssb' | 'cw' | 'detector') => new Plain(g.bytes[k]!, g.set.models[k] as ModelInfo, k === 'detector' ? 1 : TOGETHER)
const open = async (g: Got, k: 'ssb' | 'cw' | 'detector') => {
  const i = g.set.models[k] as ModelInfo
  if (!simd && k !== 'detector') { const f = await Far.open(`${location.origin.replace(/^http/, 'ws')}/noise/${g.base.split('/')[3]}/${k}`, i, () => plain(g, k)); if (f) return f }
  const m = simd ? new Model(ort, await ort.InferenceSession.create(g.bytes[k]!, { executionProviders: ['wasm'], intraOpNumThreads: 1 }), i) : plain(g, k)
  await m.run(new Float32Array(m.hop), new Float32Array(4096)); m.reset()
  return m
}

let found: ReturnType<typeof find> | undefined
async function build(set: ChainSet, tell = false) {
  let { got, problem } = await (found ??= find())
  const get = async (k: 'ssb' | 'cw' | 'detector') => { if (!got?.bytes[k]) return null; try { return await open(got, k) } catch (e) { problem ||= (e as Error).message; return null } }
  const ssb = await get('ssb'), cw: Filter = (await get('cw')) ?? new CwFilter(), ear = await get('detector')
  const c = new Chain(set, { ssb, cw }, ear ? { f: ear, pick: new Pick(ear.info.decision) } : undefined)
  if (tell) say({ t: 'loaded', m: { updated: got?.set.updated ?? '', own: got?.base === '/d/noise/own/', ssb: ssb?.name ?? '', cw: cw instanceof CwFilter ? '' : cw.name, early: !!ssb && !ssb.info.passed, cwEarly: !(cw instanceof CwFilter) && !got?.set.models.cw?.passed, ear: !!ear, size: c.size, problem } })
  return c
}

let run = 0, look = false
// a turn for everything that is waiting: sound that came in, new settings, stop
const door = new MessageChannel(), queue: (() => void)[] = []
door.port1.onmessage = () => queue.shift()?.()
const breathe = () => new Promise<void>(ok => { queue.push(ok); door.port2.postMessage(0) })

async function live(first: ChainSet, port: MessagePort) {
  const me = ++run, q: Float32Array[] = []
  let chain: Chain | undefined, busy = false, load = 0, late = 0, hard = 0, since = 0, gaveUp = false, told = 0, cs: [Uint8Array, Uint8Array][] = []
  cur?.close()
  cur = { set: first, chain: undefined, close: () => { port.close(); if (!busy) chain?.close() } }
  const col = (a: Uint8Array, b: Uint8Array) => { cs.push([a, b]) }
  const pump = async () => {
    if (busy || !chain) return
    busy = true
    const n = chain.size / BLOCK
    try {
      while (q.length >= n && me === run) {
        // cannot keep up: throw away what piled up. When it goes on like that, let this kind of signal through as it is
        if (q.length > 15 + n) { q.splice(0, q.length - n); if (performance.now() - since > 5000) late++ }
        hard = load > 0.8 ? hard + n : 0
        if ((late > 5 || hard > 600) && chain.active && !gaveUp) { gaveUp = true; chain.skip(chain.now); say({ t: 'heavy' }) }
        const x = new Float32Array(chain.size), y = new Float32Array(chain.size)
        for (let i = 0; i < n; i++) x.set(q.shift()!, i * BLOCK)
        const t = performance.now()
        await chain.run(x, y)
        load += ((performance.now() - t) / (chain.size / 48) - load) * 0.02
        port.postMessage(y, [y.buffer])
        told += n
        if (told >= (simd ? 10 : 25)) { told = 0; late = Math.max(0, late - 0.1); say({ t: 'stat', in: chain.peakIn, out: chain.peakOut, load, whistles: chain.whistles(), delay: (chain.active ? chain.delay : 0) + chain.size, active: chain.active, filter: chain.filter }); chain.peakIn = chain.peakOut = 0; for (const [a, b] of cs) say({ t: 'cols', a, b }); cs = [] }
        chain.onColumn = look ? col : undefined
        await breathe()
      }
    } catch (e) { say({ t: 'fail', why: (e as Error).message }) }
    busy = false
    if (me !== run) chain.close()
  }
  // sound passes straight through until the models are in
  port.onmessage = e => { if (me !== run) return; if (!chain) return port.postMessage(e.data, [e.data.buffer]); q.push(e.data); pump() }
  const c = await build(first, true)
  if (me !== run) return c.close()
  c.onMode = k => say({ t: 'mode', k })
  c.update(cur!.set); cur!.chain = c; chain = c; since = performance.now()
}
let cur: { set: ChainSet; chain: Chain | undefined; close: () => void } | null = null

async function clean(id: number, x: Float32Array, set: ChainSet) {
  try {
    const c = await build(set), n = c.size, out = new Float32Array(x.length), a = new Float32Array(n), b = new Float32Array(n)
    // the chain is late by its delay, so run on past the end and shift it back
    let past = 0
    for (let i = 0, last = 0; i < x.length + past; i += n) {
      a.fill(0); if (i < x.length) a.set(x.subarray(i, i + n))
      await c.run(a, b)
      const d = c.active ? Math.round(c.delay) : 0
      past = d + n
      for (let k = 0; k < n; k++) { const p = i + k - d; if (p >= 0 && p < out.length) out[p] = b[k] }
      if (i - last > 480000) { last = i; say({ t: 'part', id, done: i / x.length }); await new Promise(r => setTimeout(r)) }
    }
    c.close()
    say({ t: 'cleaned', id, y: out }, [out.buffer])
  } catch (e) { say({ t: 'cleaned', id, y: new Float32Array(0), why: (e as Error).message }) }
}

onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data
  if (m.t === 'open') live(m.set, m.port).catch(x => say({ t: 'fail', why: (x as Error).message }))
  else if (m.t === 'set') { if (cur) { cur.set = m.set; cur.chain?.update(m.set) } }
  else if (m.t === 'close') { run++; cur?.close(); cur = null }
  else if (m.t === 'look') look = m.on
  else if (m.t === 'models') found = undefined
  else if (m.t === 'clean') clean(m.id, m.x, m.set)
}
