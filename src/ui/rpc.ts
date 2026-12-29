import type { Api } from '../server/hub.ts'
import type { Events } from '../core/api.ts'

type Rpc = { [K in keyof Api]: (...a: Parameters<Api[K]>) => Promise<Awaited<ReturnType<Api[K]>>> }
const wait = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>()
const subs = new Map<string, Set<(v: never) => void>>()
let ws: WebSocket | undefined
let seq = 1
let upCb: (up: boolean) => void = () => {}

export const on = <K extends keyof Events>(k: K, f: (v: Events[K]) => void) => { let s = subs.get(k); if (!s) subs.set(k, (s = new Set())); s.add(f as (v: never) => void); return () => { s.delete(f as (v: never) => void) } }

let bin: (d: ArrayBuffer) => void = () => {}
/** Sound comes and goes as plain bytes, not as calls. */
export const onBin = (f: typeof bin) => { bin = f }
export const sendBin = (d: Uint8Array) => { if (ws?.readyState === 1 && ws.bufferedAmount < 200000) ws.send(d as Uint8Array<ArrayBuffer>) }

export function connect(up: (up: boolean) => void) {
  upCb = up
  ws = new WebSocket(location.origin.replace(/^http/, 'ws'))
  ws.binaryType = 'arraybuffer'
  ws.onopen = () => upCb(true)
  ws.onmessage = e => {
    if (typeof e.data !== 'string') { bin(e.data); return }
    const [k, a, b] = JSON.parse(e.data)
    if (k === '$' || k === '!') { const w = wait.get(a); wait.delete(a); if (k === '$') w?.ok(b); else w?.no(new Error(b)); return }
    subs.get(k)?.forEach(f => f(a as never))
  }
  ws.onclose = () => { for (const w of wait.values()) w.no(new Error('The logger is not answering')); wait.clear(); upCb(false); setTimeout(() => connect(upCb), 800) }
}

export const rpc = new Proxy({} as Rpc, { get: (_t, k: string) => (...a: unknown[]) => new Promise((ok, no) => {
  if (ws?.readyState !== 1) return no(new Error('The logger is not answering'))
  const id = seq++; wait.set(id, { ok, no }); ws.send(JSON.stringify([id, k, a]))
}) })

export const b64 = (b: ArrayBuffer) => new Promise<string>(ok => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.readAsDataURL(new Blob([b])) })
