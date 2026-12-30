// Runs the noise canceller. It lives outside the panels, so it keeps going whatever is on screen.
import { create } from 'zustand'
import { get, modeAt, setCfg, toast, useS } from './store.ts'
import { findDev, gainOf, intoRadio, type Dev, type NoiseSet } from '../core/noise/route.ts'
import { kindOf, type Kind } from '../core/noise/pick.ts'
import type { ChainSet } from '../core/noise/chain.ts'
import type { FromWorker, Loaded, ToWorker } from './noise.worker.ts'
import { encodeWav } from './audio.ts'
import { openIn } from './far.ts'
import { STATION } from '../core/station.ts'

export type Problem = 'mic' | 'nomic' | 'radio' | 'out' | 'lost' | 'broke'
interface N { state: 'off' | 'starting' | 'on' | 'error'; problem: Problem | null; why: string; /** gave up on cleaning, too slow */ heavy: boolean; kind: Kind; by: 'you' | 'radio' | 'ear'; leave: boolean; active: boolean; models: Loaded | null; whistles: number[]; delay: number; load: number; gaps: number; vin: number; vout: number; input: string; output: string; original: boolean; job: { name: string; done: number } | null }
export const useNoise = create<N>(() => ({ state: 'off', problem: null, why: '', heavy: false, kind: 'ssb', by: 'ear', leave: false, active: false, models: null, whistles: [], delay: 0, load: 0, gaps: 0, vin: 0, vout: 0, input: '', output: '', original: false, job: null }))
const up = useNoise.setState

/** The last stretch of spectrum, so a panel that opens has something to draw. */
export const WIDE = 480
export const cols: { a: Uint8Array; b: Uint8Array }[] = []
const drawn = new Set<(n: number) => void>()
const look = (on: boolean) => { if (wk) post({ t: 'look', on }) }
/** Calls f with the number of new columns. With nobody watching there is no work for it. */
export function watch(f: (n: number) => void) { if (!drawn.size) { cols.length = 0; look(true) } drawn.add(f); return () => { drawn.delete(f); if (!drawn.size) look(false) } }

let wk: Worker | null = null, ctx: (AudioContext & { sinkId?: string }) | null = null, node: AudioWorkletNode | null = null, st: MediaStream | null = null, turn = 0, wait = 0, src = '', retry: ReturnType<typeof setTimeout> | undefined
const jobs = new Map<number, (m: FromWorker) => void>()
const post = (m: ToWorker, x: Transferable[] = []) => worker().postMessage(m, x)
function worker() {
  if (wk) return wk
  wk = new Worker(new URL('./noise.worker.ts', import.meta.url), { type: 'module' })
  wk.onmessage = (e: MessageEvent<FromWorker>) => {
    const m = e.data
    if (m.t === 'cols') { cols.push(m); if (cols.length > WIDE) cols.shift(); for (const f of drawn) f(1) }
    else if (m.t === 'stat') { const n = useNoise.getState(); up({ vin: Math.max(m.in, n.vin * 0.7), vout: Math.max(m.out, n.vout * 0.7), load: m.load, active: m.active, delay: Math.round(((m.delay + 480 + wait) / 48) + 1000 * ((ctx?.baseLatency ?? 0) + (ctx?.outputLatency ?? 0))), ...(String(n.whistles) !== String(m.whistles) ? { whistles: m.whistles } : {}) }) }
    else if (m.t === 'mode') up({ kind: m.k })
    else if (m.t === 'loaded') { up({ models: m.m }); node?.port.postMessage({ need: m.m.size + 480 }); if (m.m.problem) toast(m.m.problem, 'warn') }
    else if (m.t === 'heavy') {
      // could be something else keeping it busy, a boot for one, so try again a few times
      if (!heavies) toast('Cleaning is too heavy for this computer right now, so you hear the plain sound.', 'warn')
      up({ heavy: true }); clearTimeout(later)
      if (heavies++ < 3) later = setTimeout(() => { if (cfg().on) start(true) }, 60000)
    }
    else if (m.t === 'fail') broke('broke', m.why)
    else jobs.get(m.id)?.(m)
  }
  wk.postMessage({ t: 'look', on: drawn.size > 0 })
  wk.onerror = e => { wk = null; broke('broke', e.message || 'The filter did not start') }
  return wk
}

const cfg = () => get().set.noise
/** What to do right now, from the settings, the radio and the hold button. */
export function plan(n: NoiseSet, mode: string, original = false): { set: ChainSet; by: N['by'] } {
  const m = n.mode === 'auto' ? kindOf(mode) : n.mode
  return { set: { on: n.filter && !original, strength: n.strength, notch: n.notch, mode: m }, by: n.mode !== 'auto' ? 'you' : m ? 'radio' : 'ear' }
}
/** Only a radio that answers knows its mode, the one on screen may be a guess. */
const radioMode = () => { const s = get(), nr = s.set.so === 'SO2R' ? s.act : 0; return s.radios[nr]?.connected && s.set.rigs[nr].kind !== 'sim' ? modeAt(s.act, s) : '' }

let less = 1
/** Turns the radio down while we send, 0 is off. Cleaning, the picture and the CW reader go on. */
export function duck(to: number) { if (to !== less) { less = to; gain() } }
function gain() { const s = get(), n = cfg(); node?.port.postMessage({ gain: n.mute || (n.muteTx && s.tx.nr > 0) ? 0 : gainOf(n.volume) * less, ch: n.ch === 'left' ? 1 : n.ch === 'right' ? 2 : 0 }) }

let was = ''
function sync() {
  const s = get(), n = cfg()
  if (!s.ready) return
  const want = n.on && !s.host.guest ? JSON.stringify([n.in || s.set.audio.recIn, n.out, s.set.audio.voiceOut, s.set.audio.digiOut]) : ''
  if (want !== src) { src = want; if (want) start(); else stop() }
  const { set, by } = plan(n, radioMode(), useNoise.getState().original), k = JSON.stringify([set, by])
  if (k !== was) { was = k; if (ctx) post({ t: 'set', set }); up({ by, leave: set.mode === 'off', ...(set.mode === 'cw' || set.mode === 'ssb' ? { kind: set.mode } : {}) }) }
  gain()
}
export function noiseStart() { useS.subscribe((a, b) => { if (a.ready !== b.ready || a.set !== b.set || a.radios !== b.radios || a.act !== b.act || a.en !== b.en || a.tx !== b.tx || a.host !== b.host) sync() }); useNoise.subscribe((a, b) => { if (a.original !== b.original) sync() }); navigator.mediaDevices?.addEventListener('devicechange', () => { clearTimeout(retry); retry = setTimeout(changed, 700) }); sync() }

function shut() {
  turn++; clearTimeout(later)
  if (ctx) post({ t: 'close' })
  st?.getTracks().forEach(t => { t.onended = null; t.stop() }); st = null; node = null
  ctx?.close().catch(() => {}); ctx = null; wait = 0
}
function stop() { shut(); up({ state: 'off', problem: null, why: '', active: false, heavy: false, vin: 0, vout: 0, whistles: [], gaps: 0 }) }
let later: ReturnType<typeof setTimeout>, tries = 0, heavies = 0
function broke(problem: Problem, why = '') {
  shut()
  // sound cards can be slow to show up after a boot or an update, keep looking for them
  if (problem === 'nomic' || problem === 'out' || problem === 'lost') later = setTimeout(() => { if (cfg().on) start(true) }, Math.min(30000, 2000 * 1.5 ** tries++))
  up({ state: 'error', problem, why, active: false, vin: 0, vout: 0, whistles: [] })
}
/** Something was plugged in or pulled out. */
async function changed() {
  if (!cfg().on) return
  const n = useNoise.getState()
  if (n.state === 'error') return start()
  if (n.state === 'on' && intoRadio(cfg().out, await navigator.mediaDevices.enumerateDevices(), radioOuts())) broke('radio')
}
const radioOuts = () => { const a = get().set.audio; return [...a.voiceOut, ...a.digiOut] }

async function start(quiet = false) {
  shut(); clearTimeout(later)
  const me = turn, n = cfg(), dev = n.in || get().set.audio.recIn
  if (!quiet) { tries = heavies = 0; up({ state: 'starting', problem: null, why: '', gaps: 0 }) }
  const there: Dev[] = await navigator.mediaDevices.enumerateDevices()
  if (me !== turn) return
  const fresh = { in: dev && findDev(dev, n.inName, 'audioinput', there), out: n.out && findDev(n.out, n.outName, 'audiooutput', there) }
  // same device under a new id. Saving it starts again with that one
  if ((fresh.in && fresh.in !== dev) || (fresh.out && fresh.out !== n.out)) return setNoise({ ...(fresh.in && fresh.in !== dev ? { in: fresh.in } : {}), ...(fresh.out && fresh.out !== n.out ? { out: fresh.out } : {}) })
  let s: MediaStream
  try { s = await openIn(dev, { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } }) }
  catch (e) { if (me === turn) broke((e as Error).name === 'NotAllowedError' ? 'mic' : 'nomic', (e as Error).message); return }
  const drop = () => s.getTracks().forEach(t => t.stop())
  if (me !== turn) return drop()
  const devs: Dev[] = await navigator.mediaDevices.enumerateDevices()
  if (me !== turn) return drop()
  if (intoRadio(n.out, devs, radioOuts())) { drop(); return broke('radio') }
  // never falls back to another output, that one could be the radio
  if (n.out && !devs.some(d => d.kind === 'audiooutput' && d.deviceId === n.out)) { drop(); return broke('out') }
  const c = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive', ...(n.out ? { sinkId: n.out } : {}) } as AudioContextOptions)
  try {
    await c.audioWorklet.addModule('/noise.js')
    if (c.state !== 'running') await Promise.race([c.resume(), new Promise((_, no) => setTimeout(() => no(new Error('The sound output did not start')), 4000))])
    if (n.out && (c as { sinkId?: string }).sinkId !== n.out) throw new Error('The sound output did not open')
  } catch (e) { drop(); c.close().catch(() => {}); if (me === turn) broke('out', (e as Error).message); return }
  if (me !== turn) { drop(); c.close(); return }
  st = s; ctx = c
  const w = new AudioWorkletNode(c, 'noise', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] }), ch = new MessageChannel()
  node = w
  w.port.onmessage = e => { wait = Math.max(0, e.data.wait); if (e.data.gaps !== useNoise.getState().gaps) up({ gaps: e.data.gaps }) }
  w.port.postMessage({ port: ch.port1 }, [ch.port1])
  post({ t: 'open', set: plan(n, radioMode(), useNoise.getState().original).set, port: ch.port2 }, [ch.port2])
  c.createMediaStreamSource(s).connect(w).connect(c.destination)
  s.getAudioTracks()[0].onended = () => broke('lost')
  const d = devs.find(x => x.kind === 'audiooutput' && x.deviceId === (n.out || 'default'))
  const inName = dev ? devs.find(x => x.kind === 'audioinput' && x.deviceId === dev)?.label ?? '' : '', outName = n.out ? d?.label ?? '' : ''
  if (inName !== n.inName || outName !== n.outName) setNoise({ inName, outName })
  tries = 0
  up({ state: 'on', problem: null, why: '', heavy: false, input: dev === STATION ? 'The station' : s.getAudioTracks()[0].label, output: (d?.label ?? '').replace(/^Default - /, '') })
  was = ''; sync()
}
export const again = () => { if (cfg().on) start(); else setNoise({ on: true }) }
export const reload = () => { post({ t: 'models' }); if (cfg().on) start() }
export const setNoise = (p: Partial<NoiseSet>) => { setCfg(s => { Object.assign(s.noise, p) }) }
export const toggle = () => setNoise({ on: !cfg().on })
export const clean = () => { const n = cfg(); setNoise(n.on ? { filter: !n.filter } : { on: true, filter: true }) }

let nr = 0
/** Cleans a recording and hands back a WAV of the same length. */
export async function cleanFile(f: File): Promise<Blob> {
  const b = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await f.arrayBuffer()), x = new Float32Array(b.length)
  for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < x.length; i++) x[i] += d[i] / b.numberOfChannels }
  const id = ++nr, n = cfg()
  up({ job: { name: f.name, done: 0 } })
  try {
    return await new Promise((ok, no) => {
      jobs.set(id, m => { if (m.t === 'part') up({ job: { name: f.name, done: m.done } }); else if (m.t === 'cleaned') { if (m.why) no(new Error(m.why)); else ok(new Blob([encodeWav(m.y, 48000)], { type: 'audio/wav' })) } })
      post({ t: 'clean', id, x, set: { on: true, strength: n.strength, notch: n.notch, mode: n.mode === 'auto' ? null : n.mode } }, [x.buffer])
    })
  } finally { jobs.delete(id); up({ job: null }) }
}
