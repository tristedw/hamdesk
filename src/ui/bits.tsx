import { useEffect, useRef, useState, type ReactNode } from 'react'
import { get, put, setCfg, useS, dlg } from './store.ts'
import { create } from 'zustand'

/** Numbers in fixed width cells, since Poppins digits differ in width. */
export function D({ v }: { v: string | number }) { return <>{[...String(v)].map((c, i) => (/\d/.test(c) ? <span key={i} className="d">{c}</span> : /[.:,]/.test(c) ? <span key={i} className="d dp">{c}</span> : c))}</> }
export const hz = (f: number) => { const k = Math.floor(f / 1000); return `${Math.floor(k / 1000)}.${String(k % 1000).padStart(3, '0')}` }
export const khz = (f: number) => (f / 1000).toFixed(1)
export const utc = (ts: number, sec = false) => new Date(ts).toISOString().slice(11, sec ? 19 : 16)
export const n0 = (n: number) => Math.round(n).toLocaleString('en-US')
export const ago = (ts: number, now = Date.now()) => { const m = Math.max(0, Math.floor((now - ts) / 60000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60}` }
export const dur = (ms: number) => { const m = Math.floor(ms / 60000); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}` }
export const useTick = (every = 1) => useS(s => Math.floor(s.tick / every))

export function Void({ children, act, run }: { children: ReactNode; act?: string; run?: () => void }) { return <div className="void"><div>{children}</div>{act && <button className="b main" onClick={run}>{act}</button>}</div> }
export function Seg<T extends string>({ v, o, set, label }: { v: T; o: readonly (readonly [T, string])[]; set: (v: T) => void; label?: string }) { return <div className="seg" role="group" aria-label={label}>{o.map(([k, l]) => <button key={k} className={k === v ? 'on' : ''} aria-pressed={k === v} onClick={() => set(k)}>{l}</button>)}</div> }
export function Fld({ l, children, w2, hint }: { l: string; children: ReactNode; w2?: boolean; hint?: string }) { return <label className={'fld' + (w2 ? ' w2' : '')}><span>{l}</span>{children}{hint && <small>{hint}</small>}</label> }
export function Chk({ l, v, set }: { l: string; v: boolean; set: (v: boolean) => void }) { return <label className="chk"><input type="checkbox" checked={v} onChange={e => set(e.target.checked)} />{l}</label> }

export function Box({ title, children, foot, cls = '', close = true }: { title: string; children: ReactNode; foot?: ReactNode; cls?: string; close?: boolean }) {
  const r = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = r.current!, was = document.activeElement as HTMLElement | null
    ;(el.querySelector<HTMLElement>('[data-first]') ?? el.querySelector<HTMLElement>('main input') ?? el.querySelector<HTMLElement>('main select, main button, footer .main'))?.focus()
    return () => { if (was?.isConnected) was.focus() }
  }, [])
  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return
    const f = [...r.current!.querySelectorAll<HTMLElement>('button,input,select,textarea,[tabindex]')].filter(x => !x.hasAttribute('disabled') && x.offsetParent), a = f[0], z = f.at(-1)
    if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z?.focus() } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a?.focus() }
  }
  return <div className="shade" onMouseDown={e => { if (e.target === e.currentTarget && close) dlg(null) }}><div className={'box ' + cls} ref={r} role="dialog" aria-modal="true" aria-label={title} onKeyDown={trap}><header><h2>{title}</h2>{close && <button className="b plain" onClick={() => dlg(null)}>Close</button>}</header>{children}{foot && <footer>{foot}</footer>}</div></div>
}

type Item = { l: string; run: () => void; k?: string } | null
export const useMenu = create<{ m: { x: number; y: number; items: Item[] } | null }>(() => ({ m: null }))
export const menu = (e: { clientX: number; clientY: number; preventDefault: () => void }, items: Item[]) => { e.preventDefault(); useMenu.setState({ m: { x: e.clientX, y: e.clientY, items } }) }
export const tick = (on: boolean, l: string) => (on ? '✓ ' : '') + l
export function Menu() {
  const m = useMenu(s => s.m), r = useRef<HTMLDivElement>(null)
  useEffect(() => { if (!m) return; const off = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' || e.ctrlKey : !(e.target instanceof Node && r.current?.contains(e.target))) useMenu.setState({ m: null }) }; const was = document.activeElement as HTMLElement | null; window.addEventListener('mousedown', off); window.addEventListener('keydown', off, true); r.current?.querySelector('button')?.focus(); return () => { window.removeEventListener('mousedown', off); window.removeEventListener('keydown', off, true); if (was?.isConnected && (document.activeElement === document.body || !document.activeElement)) was.focus() } }, [m])
  if (!m) return null
  const z = get().set.look.scale, W = window.innerWidth / z, H = window.innerHeight / z, row = get().set.look.big ? 36 : 30, many = m.items.length * row > H - 20 || (m.items.length > 18 && !m.items.includes(null))
  const walk = (e: React.KeyboardEvent) => { const k = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!k) return; e.preventDefault(); e.stopPropagation(); const l = [...r.current!.querySelectorAll('button')]; l[(l.indexOf(document.activeElement as HTMLButtonElement) + k + l.length) % l.length]?.focus() }
  return <div className={'menu' + (many ? ' many' : '')} ref={r} role="menu" onKeyDown={walk} style={{ left: Math.min(m.x / z, W - (many ? 420 : 230)), top: Math.max(4, Math.min(m.y / z, H - (many ? Math.ceil(m.items.length / 2) : m.items.length) * row - 14)), maxHeight: H - 8, overflow: 'auto' }}>{m.items.map((i, k) => (i ? <button key={k} role="menuitem" onClick={() => { useMenu.setState({ m: null }); i.run() }}>{i.l}{i.k && <kbd>{i.k}</kbd>}</button> : <hr key={k} />))}</div>
}
export function useSize<T extends HTMLElement>() {
  const r = useRef<T>(null), [s, set] = useState({ w: 0, h: 0 }), on = useRef<{ el: T; o: ResizeObserver } | null>(null)
  // the element can come and go, so look again after each render
  useEffect(() => {
    const el = r.current
    if (on.current?.el === el) return
    on.current?.o.disconnect(); on.current = null
    if (el) { const o = new ResizeObserver(() => set({ w: el.clientWidth, h: el.clientHeight })); o.observe(el); on.current = { el, o } }
  })
  useEffect(() => () => { on.current?.o.disconnect(); on.current = null }, [])
  return [r, s] as const
}
/** A choice inside a panel that is remembered. */
export function useView<T>(key: string, def: T): [T, (v: T) => void] {
  const v = useS(s => (s.set.view[key] ?? def) as T)
  return [v, x => { setCfg(s => { s.view[key] = x }) }]
}
export const copy = (t: string) => navigator.clipboard.writeText(t).then(() => put(s => s), () => {})
export function save(name: string, text: string | Blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(text instanceof Blob ? text : new Blob([text])); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000) }
export const pick = (accept: string) => new Promise<File | null>(ok => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.onchange = () => ok(i.files?.[0] ?? null); i.addEventListener('cancel', () => ok(null)); i.click() })
/** Where a click landed inside a box, in the box's own pixels. The text size setting makes those differ from screen pixels. */
export const spotIn = (e: { clientX: number; clientY: number }, el: HTMLElement) => { const b = el.getBoundingClientRect(), k = el.offsetWidth / (b.width || 1); return [(e.clientX - b.left) * k, (e.clientY - b.top) * k] as const }
export const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim()
export const hasLog = () => !!get().info
