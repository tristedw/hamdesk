import { useEffect, useMemo, useRef } from 'react'
import { useS, bandAt, modeAt, dlg } from '../store.ts'
import * as L from '../logic.ts'
import { Seg, Void, copy, css, menu, save, tick, useSize, useView } from '../bits.tsx'
import { isCall } from '../../core/call.ts'
import { an, cwClear, cwHold, cwOthers, cwPeaks, cwStart, cwStop, cwText, useCw, type Chr } from '../cw.ts'
import { grab } from './more.tsx'
import '../cwread.css'

const LO = 200, HI = 1300, SURE = 0.6

function Copy({ t, i }: { t: Chr[]; i: number }) {
  const rev = useS(s => s.rev)
  const words = useMemo(() => { const o: { w: string; ok: boolean }[] = []; let w = '', ok = true; const end = () => { if (w) o.push({ w, ok }); w = ''; ok = true }; for (const x of t) if (x.c === ' ') end(); else { w += x.c; if (x.sure < SURE) ok = false } end(); return o }, [t])
  return useMemo(() => <>{words.map(({ w, ok }, k) => { const c = w.replace(/^[^A-Z0-9]+|[^A-Z0-9/]+$/g, ''), call = isCall(c); return <button key={k} className={'cw-w' + (ok ? '' : ' cw-dim') + (call ? ' cw-call k-' + L.spotKind({ call: c, band: bandAt(i), mode: modeAt(i) }) : '')} title={ok ? undefined : 'Not sure of this one'} onClick={() => grab(i, w)}>{w}</button> })}</>, [words, i, rev])
}

export function CwRead() {
  const { on, text, now, tone, wpm, learning, hold, others, silent } = useCw(), a = useS(s => s.set.audio), act = useS(s => s.act)
  const [all, setAll] = useView('cw.others', true), [big, setBig] = useView('cw.size', 16)
  const cv = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), stick = useRef(true), [ref, { w }] = useSize<HTMLDivElement>()
  useEffect(() => { cwOthers(all) }, [all])
  useEffect(() => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight }, [text, now])
  useEffect(() => {
    if (!on) return
    const iv = setInterval(() => {
      const c = cv.current?.getContext('2d'), t = an()
      if (!c || !t) return
      const d = new Uint8Array(t.an.frequencyBinCount), W = c.canvas.width, H = c.canvas.height, hz = t.sr / 2 / d.length, x = (f: number) => ((f - LO) / (HI - LO)) * W
      t.an.getByteFrequencyData(d)
      c.fillStyle = css('--well'); c.fillRect(0, 0, W, H)
      c.fillStyle = '#2f7f8c'
      const at = (i: number) => d[Math.round((LO + (i / W) * (HI - LO)) / hz)], s = Array.from({ length: W }, (_, i) => at(i)).sort((a, b) => a - b), floor = Math.max(0, s[W >> 1] - 12)
      for (let i = 0; i < W; i++) { const h = Math.max(0, (at(i) - floor) / (Math.max(s[W - 1], floor + 70) - floor)) * (H - 5); c.fillRect(i, H - h, 1, h) }
      c.fillStyle = css('--dim'); for (const p of cwPeaks()) c.fillRect(x(p.hz) - 3, 0, 6, 3)
      const f = useCw.getState().tone
      if (f) { c.fillStyle = '#cf2f20'; c.fillRect(x(f) - 1, 0, 2, H) }
    }, 80)
    return () => clearInterval(iv)
  }, [on])
  const more = (e: React.MouseEvent) => menu(e, [{ l: tick(all, 'Show other stations'), run: () => setAll(!all) }, null, ...([[14, 'Small text'], [16, 'Medium text'], [22, 'Large text']] as const).map(([n, l]) => ({ l: tick(big === n, l), run: () => setBig(n) })), null, { l: 'Copy the text', run: () => copy(cwText()) }, { l: 'Save the text', run: () => save('cw.txt', cwText()) }, { l: 'Pick the input', run: () => dlg('settings', 'audio/CW reader') }])
  const note = silent ? 'No sound from this input' : !tone ? 'Looking for a signal' : `${Math.round(tone)} Hz` + (learning ? '' : `, ${wpm} wpm`)
  return <div className="p"><div className="bar cw-bar"><button className={'b sm' + (on ? ' on' : ' main')} onClick={() => (on ? cwStop() : cwStart())}>{on ? 'Stop' : 'Listen'}</button>
    {on && <Seg label="Which station" v={hold === null ? 'auto' : 'hold'} o={[['auto', 'Strongest'], ['hold', 'Hold']]} set={v => cwHold(v === 'auto' ? null : tone ?? a.cwPitch)} />}
    <span className="grow" /><button className="b sm" onClick={cwClear}>Clear</button><button className="b sm" onClick={more}>More</button></div>
    <div ref={ref} className="cw-top">{on && <span className={'cw-note' + (silent ? ' bad' : '')} role="status">{note}</span>}{on && <canvas ref={cv} className="cw-strip" width={Math.max(100, w)} height={34} title="Click a signal to hold it" onClick={e => { const r = e.currentTarget.getBoundingClientRect(); cwHold(LO + ((e.clientX - r.left) / r.width) * (HI - LO)) }} />}</div>
    {text.length || now ? <div className="term cw-text" ref={box} style={{ fontSize: big }} onScroll={e => { const x = e.currentTarget; stick.current = x.scrollTop + x.clientHeight > x.scrollHeight - 40 }}><Copy t={text} i={act} />{now && <span className="cw-dim">{now}</span>}</div> : <Void>{on ? 'Nothing copied yet. The first words show a few seconds after a station starts.' : 'Press Listen to read CW from the radio. Click a word to put it in the entry line.'}</Void>}
    {on && all && others.length > 0 && <div className="cw-others">{others.map(o => <button key={o.id} title="Hold this station" onClick={() => cwHold(o.tone)}><span>{Math.round(o.tone)} Hz</span><bdi>{o.text}</bdi></button>)}</div>}</div>
}
