import { useEffect, useMemo, useRef, useState } from 'react'
import { bandAt, cty, dlg, fail, freq, get, grpAt, modeAt, put, radioNr, setCfg, setEn, toast, useS, type Decode } from '../store.ts'
import * as L from '../logic.ts'
import { Seg, Void, copy, tick, useView, khz, menu, save, spotIn, useSize, utc, css } from '../bits.tsx'
import { on, rpc } from '../rpc.ts'
import { parseSpot } from '../../core/spots.ts'
import { isCall } from '../../core/call.ts'
import { parseDecode } from '../../core/wsjt.ts'
import { bandOf } from '../../core/bands.ts'
import { line, openings, peak } from '../../core/fft.ts'
import { digiKind, digiRetune, digiStart, digiStop, pskF, rx } from '../digi.ts'
import { fields } from '../logic.ts'
import * as au from '../audio.ts'
import { NOISE } from '../../core/sdr.ts'
import { AVG, BIN, FPS, GAINS, PAINTS, SPANS, SdrAsk, paint, useSdr, useSdrState } from '../sdr.tsx'
import '../sdr.css'

export function Cluster() {
  const lines = useS(s => s.lines), nodes = useS(s => s.nodes), set = useS(s => s.set), [t, setT] = useState(''), [sel, setSel] = useState(''), box = useRef<HTMLDivElement>(null), stick = useRef(true), hist = useRef<string[]>([]), hi = useRef(-1)
  const l = sel ? lines.filter(x => x.id === sel) : lines
  useEffect(() => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight }, [l.length, lines])
  const send = (c: string) => { if (!c.trim()) return; hist.current.unshift(c); hi.current = -1; rpc.clusterSend(c, sel || undefined).then(ok => { if (!ok) toast('Not connected. Switch a cluster on first.', 'warn') }).catch(fail); setT('') }
  return <div className="p"><div className="bar">{set.clusters.map(c => { const n = nodes.find(x => x.id === c.id); return <button key={c.id} className={'b sm' + (sel === c.id ? ' on' : '')} title={c.on ? (n?.up ? 'Connected' : n?.error || 'Connecting') + '. Right click for more.' : 'Click to connect'} onClick={() => { if (!c.on) setCfg(s => { s.clusters.find(x => x.id === c.id)!.on = true }); else setSel(sel === c.id ? '' : c.id) }} onContextMenu={e => menu(e, [{ l: c.on ? 'Disconnect' : 'Connect', run: () => { setCfg(s => { const x = s.clusters.find(y => y.id === c.id)!; x.on = !x.on }) } }, { l: 'Edit clusters', run: () => dlg('settings', 'spots') }])}><span className={'lamp' + (c.on ? (n?.up ? ' on' : ' bad') : '')} style={{ color: 'inherit' }}><i />{c.name}</span></button> })}<span className="grow" /><button className="b sm" onClick={() => dlg('settings', 'spots')}>Edit</button></div>
    {!l.length ? <Void>{set.clusters.some(c => c.on) ? 'Waiting for the cluster to answer.' : 'Click a cluster above to connect. Spots then show on the dial, the bandmap and the map.'}</Void> : <div className="term" ref={box} onScroll={e => { const x = e.currentTarget; stick.current = x.scrollTop + x.clientHeight > x.scrollHeight - 40 }}>{l.slice(-300).map(x => <Line key={x.n} t={x.text} />)}</div>}
    <div className="bar"><input className="grow" aria-label="Cluster command" placeholder="Type a cluster command" value={t} onChange={e => setT(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') send(t); if (e.key === 'ArrowUp') { hi.current = Math.min(hist.current.length - 1, hi.current + 1); setT(hist.current[hi.current] ?? '') } }} />{set.clusterButtons.filter(b => b.label).map((b, i) => <button key={i} className="b sm" title={b.text} onClick={() => send(b.text)}>{b.label}</button>)}</div></div>
}
function Line({ t }: { t: string }) {
  const p = useMemo(() => parseSpot(t, Date.now()), [t])
  if (!p) return <div>{t}</div>
  const s = { ...p, n: 1 }, k = L.spotKind(s)
  return <div className={'k-' + k} style={{ cursor: 'pointer' }} title={`Go to ${p.call}`} onClick={() => { if (!window.getSelection()?.toString()) L.jump(get().act, s) }}>{t}</div>
}

/** Logs that other computers have and this one does not. */
export function Joins() {
  const [offers, setOffers] = useState<Record<string, { id: string; name: string }[]>>({}), info = useS(s => s.info), peers = useS(s => s.peers), on = useS(s => s.set.net.on)
  useEffect(() => {
    if (!on) return
    const f = () => { if (get().up) rpc.netOffers().then(o => setOffers(o as never)).catch(() => {}) }, t = setInterval(f, 2000)
    f(); return () => clearInterval(t)
  }, [on])
  if (!on) return null
  const all = Object.entries(offers).flatMap(([p, l]) => l.map(x => ({ p, ...x }))).filter((x, i, a) => x.id !== info?.id && a.findIndex(y => y.id === x.id) === i)
  return <>{all.map(x => <div className="bar" key={x.id}><span className="grow">{peers.find(p => p.id === x.p)?.name ?? 'A station'} has <b>{x.name}</b></span><button className="b sm main" onClick={() => { rpc.netJoin(x.p, x.id).then(ok => ok && toast(`Joined ${x.name}`)).catch(fail) }}>Join that log</button></div>)}</>
}
export function Team() {
  const peers = useS(s => s.peers), talk = useS(s => s.talk), set = useS(s => s.set), [t, setT] = useState(''), [to, setTo] = useState(''), inp = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null)
  const info = useS(s => s.info), act = useS(s => s.act), f = useS(s => freq(s.act, s)), m = useS(s => modeAt(s.act, s)), op = useS(s => L.opName(s)), pass = useS(s => s.pass)
  useEffect(() => { const g = () => inp.current?.focus(); window.addEventListener('focus-talk', g); return () => window.removeEventListener('focus-talk', g) }, [])
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight }, [talk.length])
  if (!set.net.on) return <div className="p"><Void act="Link computers" run={() => dlg('settings', 'team')}>Link the computers at your station. They share one log, spots, talk and serial numbers, and find each other on the local network.</Void></div>
  const say = () => { if (t.trim()) { rpc.talk(t.trim(), to || undefined).catch(fail); setT('') } }
  return <div className="p"><div style={{ maxHeight: '52%', overflow: 'auto', flexShrink: 0 }}><table><thead><tr><th>Station</th><th>Op</th><th className="num">kHz</th><th>Mode</th><th /><th className="num">Contacts</th></tr></thead><tbody>
    <tr><td><b style={{ fontWeight: 600 }}>{set.net.name || 'This computer'}</b></td><td>{op}</td><td className="num">{khz(f)}</td><td>{m}</td><td>{get().en[act].run ? 'Run' : 'S&P'}</td><td className="num">{get().eng?.qsos.length ?? 0}</td></tr>
    {peers.map(p => <tr key={p.id} className="click" onContextMenu={e => menu(e, [{ l: `Pass this station to ${p.name}`, run: () => { const s = get(); rpc.passTo(p.id, freq(s.act), modeAt(s.act), s.en[s.act].call, s.en[s.act].x).catch(fail) } }, { l: `Stack this call at ${p.name}`, run: () => { rpc.stackTo(p.id, get().en[get().act].call).catch(fail) } }, { l: 'Talk to them only', run: () => { setTo(p.id); inp.current?.focus() } }, null, { l: 'Disconnect', run: () => { rpc.netDrop(p.id, false) } }, { l: 'Disconnect and block', run: () => { rpc.netDrop(p.id, true) } }])}><td><span className={'lamp' + (p.tx ? ' tx' : p.up ? ' on' : ' bad')} style={{ fontSize: 'inherit' }}><i />{p.name}</span></td><td>{p.op}</td><td className="num">{p.freq ? khz(p.freq) : ''}</td><td>{p.mode}</td><td>{p.run ? 'Run' : 'S&P'}{p.passFreq ? `, pass ${khz(p.passFreq)}` : ''}</td><td className="num" title={(p.log !== info?.id ? `In ${p.logName}. ` : '') + (Math.abs(p.offset) > 2000 ? `Clock is ${Math.round(p.offset / 1000)} s off` : '')}>{p.log === info?.id ? p.qsos : 'other log'}</td></tr>)}
  </tbody></table></div>
    <Joins />
    <div className="bar"><button className="b sm" onClick={() => { rpc.passFreq(f); put({ pass: { freq: f } }); toast(`Others now see ${khz(f)} as your pass frequency`) }}>{pass.freq ? `Pass ${khz(pass.freq)}` : 'Set pass frequency'}</button><button className="b sm" onClick={() => { rpc.netHelp(); toast('Asked for help') }}>Call for help</button><button className="b sm" onClick={() => { rpc.netResync(); toast('Comparing logs') }}>Compare logs</button><Seg v={set.net.role} o={[['run', 'Run'], ['mult', 'Mult'], ['run2', 'Run 2']]} set={v => { setCfg(s => { s.net.role = v }) }} /></div>
    <div className="term" ref={box}>{!peers.length && <p className="dim">No other stations yet. Give them the same team password in Settings.</p>}{talk.map((x, i) => <div key={i}><span className="dim">{utc(x.ts)} </span><b style={{ fontWeight: 600 }}>{x.from}</b> {x.text}</div>)}</div>
    <div className="bar"><select aria-label="Send to" value={to} onChange={e => setTo(e.target.value)}><option value="">Everyone</option>{peers.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select><input ref={inp} className="grow" aria-label="Message" placeholder="Say something" value={t} onChange={e => setT(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') say(); if (e.key === 'Escape') L.focus(get().act) }} /><button className="b sm" onClick={say}>Send</button><button className="b sm" onClick={e => menu(e, [{ l: 'Compare logs with everyone', run: () => { rpc.netResync() } }, { l: 'Free all serial numbers held by others', run: () => { rpc.resetNrAll(); toast('Serial numbers freed') } }, { l: 'Copy the talk', run: () => { copy(talk.map(x => `${utc(x.ts)} ${x.from}: ${x.text}`).join('\n')) } }, { l: 'Team settings', run: () => dlg('settings', 'team') }])}>More</button></div></div>
}

export function Skeds() {
  const all = useS(s => s.skeds), info = useS(s => s.info), t = useS(s => Math.floor(s.tick / 15)), act = useS(s => s.act)
  const l = all.filter(s => s.log === info?.id && !s.done).sort((a, b) => a.ts - b.ts), now = Date.now()
  return <div className="p"><div className="bar"><button className="b sm main" onClick={() => dlg('sked')}>Add a sked</button><span className="grow" />{all.some(s => s.done || s.ts < now - 3600000) && <button className="b sm" onClick={() => { rpc.purgeSkeds() }}>Clear old ones</button>}</div>
    {!l.length ? <Void>No skeds. Add one and you get a reminder with a button that tunes there.</Void> : <div className="scroll"><table><thead><tr><th>UTC</th><th>Call</th><th className="num">kHz</th><th>Mode</th><th>Note</th><th /></tr></thead><tbody>{l.map(s => <tr key={s.id} className={s.ts < now ? 'k-mult' : ''}><td>{utc(s.ts)}</td><td>{s.call}</td><td className="num">{khz(s.freq)}</td><td>{s.mode}</td><td className="cut" style={{ maxWidth: 160 }}>{s.comment}</td><td className="row"><button className="b sm" onClick={() => goSked(act, s)}>Go</button><button className="b sm" onClick={() => { rpc.putSked({ ...s, done: true, upd: Date.now() }) }}>Done</button></td></tr>)}</tbody></table></div>}</div>
}
export function goSked(i: number, s: { call: string; freq: number; mode: string }) { L.wipe(i); L.setRun(i, false); L.qsy(i, s.freq, s.mode); L.typeCall(i, s.call); setEn(i, { f0: s.freq }); L.focus(i, 'call') }

// ---- spectrum from the radio or its sound card
const heat = (() => { const a: string[] = []; for (let i = 0; i < 64; i++) { const t = i / 63; const c = t < 0.35 ? [18 + t * 60, 40 + t * 150, 52 + t * 190] : t < 0.7 ? [39 + (t - 0.35) * 420, 92 + (t - 0.35) * 260, 118 - (t - 0.35) * 160] : [186 + (t - 0.7) * 220, 183 + (t - 0.7) * 170, 62 + (t - 0.7) * 380]; a.push(`rgb(${c.map(x => Math.min(255, Math.round(x))).join()})`) } return a })()
const SCALE = 18
/** The strongest of the values one pixel stands for. */
const pick = (d: ArrayLike<number>, a: number, b: number) => { let m = d[Math.floor(a)]; for (let k = Math.floor(a) + 1; k < Math.floor(b); k++) if (d[k] > m) m = d[k]; return m }
type Src = 'radio' | 'sdr' | 'audio' | 'iq'
interface Line { nr: number; lo: number; hi: number; data: ArrayLike<number> }
const SPAN: [number, string][] = [[2500, '5 kHz'], [5000, '10 kHz'], [10000, '20 kHz'], [25000, '50 kHz'], [50000, '100 kHz'], [100000, '200 kHz'], [250000, '500 kHz'], [500000, '1 MHz']]
/** Round numbers under the picture. */
function scale(c: CanvasRenderingContext2D, lo: number, hi: number, W: number, y: number) {
  const step = [1e3, 2e3, 5e3, 1e4, 2e4, 5e4, 1e5, 2e5, 5e5, 1e6].find(s => (s / (hi - lo)) * W > 64) ?? 2e6
  c.fillStyle = css('--dim')
  for (let f = Math.ceil(lo / step) * step; f < hi; f += step) { const x = ((f - lo) / (hi - lo)) * W, t = step >= 1e5 ? (f / 1e6).toFixed(1) : String(Math.round(f / 1e3)), n = c.measureText(t).width; c.fillRect(x, y, 1, 4); if (x > n / 2 && x < W - n / 2) c.fillText(t, x - n / 2, y + 14) }
}
export function Spectrum() {
  const act = useS(s => s.act), so = useS(s => s.set.so), nr = useS(s => radioNr(s.act, s)), kind = useS(s => s.set.rigs[radioNr(s.act, s) - 1].kind), b = useS(s => bandAt(s.act, s))
  const cv = useRef<HTMLCanvasElement>(null), wf = useRef<HTMLCanvasElement>(null), [ref, { w, h }] = useSize<HTMLDivElement>(), rng = useRef<{ lo: number; hi: number } | null>(null), [have, setHave] = useState(false), [gain, setGain] = useView('sp.gain', 1), [src, setSrc] = useView<Src>('sp.src', 'radio'), [dev, setDev] = useView('sp.dev', ''), [zoom, setZoom] = useView('sp.zoom', 1), [show, setShow] = useView<string[]>('sp.show', ['spots', 'open']), [slow, setSlow] = useView('sp.slow', 1), snap = useS(s => s.set.tune.snap), last = useRef<Line | null>(null), n0 = useRef(0), fell = useRef<{ lo: number; hi: number } | null>(null), [span, setSpan] = useView('sp.span', 0), [rf, setRf] = useView('sp.rf', -1), sdr = useSdrState()
  const [bin, setBin] = useView('sp.bin', 0), [avg, setAvg] = useView('sp.avg', 0.4), [flat, setFlat] = useView('sp.flat', true), [fps, setFps] = useView('sp.fps', 0), [range, setRange] = useView('sp.range', 30), [bright, setBright] = useView('sp.bright', 0), [tint, setTint] = useView('sp.tint', 'sea'), [hold, setHold] = useView('sp.hold', false), [more, setMore] = useView('sp.more', false), isSdr = src === 'sdr', top1 = useRef(new Float32Array(0)), cols = isSdr ? paint(tint) : heat
  useSdr(isSdr, nr, span, rf, { bin, avg, flat, fps })
  const flip = (k: string) => setShow(show.includes(k) ? show.filter(x => x !== k) : [...show, k])
  const st = useRef({ avg: new Float32Array(0), g: 1, zoom, show, slow, full: 160, sdr: false, range, bright, cols, hold }); Object.assign(st.current, { g: isSdr ? 1 : gain, zoom: src === 'sdr' ? 1 : zoom, show, slow, full: isSdr ? 115 : 160, sdr: isSdr, range, bright, cols, hold })
  const put1 = useRef((s0: Line) => {
    if (s0.nr !== radioNr(get().act)) return
    let s = s0
    if (st.current.zoom > 1) { const f = freq(get().act), n = s0.data.length, hz = (s0.hi - s0.lo) / n, w = Math.floor(n / st.current.zoom), a = Math.max(0, Math.min(n - w, Math.round((f - s0.lo) / hz - w / 2))); s = { nr: s0.nr, lo: s0.lo + a * hz, hi: s0.lo + (a + w) * hz, data: Array.prototype.slice.call(s0.data, a, a + w) } }
    last.current = s
    if (!rng.current) setHave(true)
    const moved = !rng.current || Math.abs(rng.current.lo - s.lo) > (s.hi - s.lo) * 0.02; rng.current = { lo: s.lo, hi: s.hi }
    const c = cv.current?.getContext('2d'), f = wf.current?.getContext('2d')
    if (!c || !f || !cv.current || !wf.current) return
    const W = cv.current.width, H = cv.current.height - SCALE, WH = wf.current.height, n = s.data.length, x = st.current
    if (x.avg.length !== n || moved) x.avg = Float32Array.from(s.data); else for (let i = 0; i < n; i++) x.avg[i] += (s.data[i] - x.avg[i]) * (0.4 / x.slow)
    const srt = Array.from(s.data).sort((a, d) => a - d), flo = srt[n >> 2], top = Math.max(flo + 20, st.current.full)
    // an SDR line comes with its noise at one height, so colors can start right there. The bend brings weak ones out
    const lit = (d: number) => (x.sdr ? Math.max(0, Math.min(1, ((d - NOISE) / 2 + x.bright) / x.range)) ** 0.7 : v(d))
    if (x.sdr) { if (top1.current.length !== n || moved) top1.current = Float32Array.from(x.avg); else for (let i = 0; i < n; i++) top1.current[i] = Math.max(x.avg[i], top1.current[i] - 0.08) }
    const tall = x.sdr ? Math.max(NOISE + 3 * x.range, x.avg.reduce((a, d) => Math.max(a, d), 0) + 6) : 0, busy = flo + (x.sdr ? 14 : (top - flo) * 0.22)
    const v = (d: number) => Math.max(0, Math.min(1, x.sdr ? (d - NOISE + 6 + 2 * x.bright) / (tall - NOISE + 6) : ((d - flo) / (top - flo)) * x.g))
    c.fillStyle = css('--well'); c.fillRect(0, 0, W, H + SCALE); c.beginPath(); c.moveTo(0, H)
    for (let i = 0; i < n; i++) c.lineTo((i / (n - 1)) * W, H - v(x.avg[i]) * (H - 24) - 1)
    c.lineTo(W, H); c.fillStyle = '#2f7f8c'; c.fill()
    if (x.sdr && x.hold) { c.beginPath(); for (let i = 0; i < n; i++) c.lineTo((i / (n - 1)) * W, H - v(top1.current[i]) * (H - 24) - 1); c.strokeStyle = css('--lamp'); c.lineWidth = 1; c.stroke() }
    const S = get(), X = (z: number) => ((z - s.lo) / (s.hi - s.lo)) * W
    c.font = '11px Poppins'; let end = -9
    scale(c, s.lo, s.hi, W, H)
    if (x.show.includes('floor')) { c.strokeStyle = css('--dim'); c.setLineDash([3, 3]); c.beginPath(); c.moveTo(0, H - v(busy) * (H - 24)); c.lineTo(W, H - v(busy) * (H - 24)); c.stroke(); c.setLineDash([]) }
    if (x.show.includes('open')) { const ph = grpAt(S.act, S) === 'PH'; for (const o of openings(x.avg, s.lo, s.hi, ph ? 2600 : 500, busy)) { c.fillStyle = css('--lamp'); const a = X(o.at); c.fillRect(a - 9, H - 4, 18, 4) } }
    for (const p of [...S.spots.values()].filter(p => p.busy && p.freq >= s.lo && p.freq <= s.hi)) { c.fillStyle = css('--dim'); c.fillRect(X(p.freq), 14, 1, H - 14); c.fillText(p.call, X(p.freq) + 2, 24) }
    if (x.show.includes('spots')) for (const p of [...S.spots.values()].filter(p => p.freq >= s.lo && p.freq <= s.hi && L.spotOk(p, S)).sort((a, d) => a.freq - d.freq)) { const k = L.spotKind(p, S), at = X(p.freq); c.fillStyle = css(k === 'mult' ? '--mult' : k === 'dbl' ? '--dbl' : k === 'qso' ? '--qso' : '--dupe'); c.fillRect(at, 14, 1, H - 14); if (at > end) { c.fillText(p.call, at + 2, 12); end = at + c.measureText(p.call).width + 6 } }
    c.fillStyle = '#cf2f20'; c.fillRect(X(freq(S.act, S)) - 1, 0, 2, H)
    // the window moved along the band, so what fell before moves with it
    const o = fell.current, dx = o ? Math.round(((o.lo - s.lo) / (s.hi - s.lo)) * W) : 0
    if (!o || Math.abs(o.hi - o.lo - s.hi + s.lo) > (s.hi - s.lo) * 0.01 || Math.abs(dx) >= W) { f.fillStyle = x.cols[0]; f.fillRect(0, 0, W, WH); fell.current = { lo: s.lo, hi: s.hi } }
    else if (dx) { f.drawImage(wf.current, dx, 0); f.fillStyle = x.cols[0]; f.fillRect(dx > 0 ? 0 : W + dx, 0, Math.abs(dx), WH); fell.current = { lo: s.lo, hi: s.hi } }
    if (n0.current++ % x.slow) return
    f.drawImage(wf.current, 0, 0, W, WH - 1, 0, 1, W, WH - 1)
    for (let px = 0; px < W; px++) { f.fillStyle = x.cols[Math.floor(lit(pick(s.data, (px / W) * n, ((px + 1) / W) * n)) * 63)]; f.fillRect(px, 0, 1, 1) }
  })
  useEffect(() => {
    if (src === 'radio') return on('scope', s => put1.current(s))
    if (src === 'sdr') return on('sdr', l => { const t = atob(l.d), d = new Uint8Array(t.length); for (let k = 0; k < d.length; k++) d[k] = t.charCodeAt(k); put1.current({ nr: l.nr, lo: l.lo, hi: l.hi, data: d }) })
    let dead = false, t: au.Tap | null = null, fill = 0
    const iq = src === 'iq', N = iq ? 4096 : 2048, a = new Float32Array(N), q = new Float32Array(N)
    au.tap(dev, iq ? 0 : 12000, iq ? 3 : 0, b => {
      const m = iq ? b.length / 2 : b.length
      for (let k = 0; k < m; k++) { a[fill] = b[k]; if (iq) q[fill] = b[m + k]; if (++fill === N) {
        fill = 0; if (!t) return
        const f = freq(get().act), sr = t.sr, low = modeAt(get().act) === 'LSB', d = line(a, iq ? q : null)
        const cut = iq ? d : d.slice(0, Math.floor((3200 / (sr / 2)) * d.length)), cw = grpAt(get().act) === 'CW' ? get().set.audio.cwPitch : 0
        put1.current({ nr: radioNr(get().act), lo: iq ? f - sr / 2 : low ? f - 3200 : f - cw, hi: iq ? f + sr / 2 : low ? f : f + 3200 - cw, data: low && !iq ? cut.reverse() : cut })
      } }
    }).then(x => { if (dead) x.close(); else t = x }).catch(e => toast(`Could not listen: ${(e as Error).message}`, 'error'))
    return () => { dead = true; t?.close() }
  }, [src, dev])
  const [ins, setIns] = useState<MediaDeviceInfo[]>([])
  useEffect(() => { if (src === 'audio' || src === 'iq') au.devices().then(l => setIns(l.in)) }, [src, have])
  useEffect(() => { rng.current = null; setHave(false) }, [nr, b, src, zoom])
  const top = Math.max(60, Math.floor((h - 4) * 0.42)), at = (e: React.MouseEvent) => { const r = rng.current; if (!r) return 0; const [x] = spotIn(e, ref.current!); return r.lo + (x / w) * (r.hi - r.lo) }
  const tuned = (f: number) => { const ph = grpAt(act) === 'PH', g = ph ? 500 : 10, l = last.current; return Math.round((snap && !ph && l ? peak(st.current.avg.length ? st.current.avg : l.data, l.lo, l.hi, f, Math.max(150, ((l.hi - l.lo) / Math.max(1, w)) * 6)) : f) / g) * g }
  const peakAt = (f: number) => { const l = last.current; return l ? Math.round(peak(st.current.avg.length ? st.current.avg : l.data, l.lo, l.hi, f, Math.max(150, ((l.hi - l.lo) / Math.max(1, w)) * 6))) : f }
  const opts = [{ l: tick(show.includes('spots'), 'Spots'), run: () => flip('spots') }, { l: tick(show.includes('open'), 'Clear spots to call CQ'), run: () => flip('open') }, { l: tick(show.includes('floor'), 'Noise line'), run: () => flip('floor') }, { l: tick(snap, 'Click tunes to the strongest signal nearby'), run: () => { setCfg(s => { s.tune.snap = !s.tune.snap }) } }, null, ...[[1, 'Fast'], [2, 'Medium'], [4, 'Slow']].map(([k, l]) => ({ l: tick(slow === k, `${l} waterfall`), run: () => setSlow(k as number) }))]
  const ctx = (e: React.MouseEvent) => { const f = at(e); if (!f) return; const fx = tuned(f); menu(e, [{ l: `Tune to ${khz(fx)}`, run: () => L.qsy(act, fx) }, ...(src === 'sdr' && sdr.tap ? [{ l: 'I hear this one', run: () => { rpc.sdrLine(peakAt(f)).then(() => toast('Lined up')).catch(fail) } }] : []), { l: 'Mark this signal', run: () => { rpc.markBusy(fx, modeAt(act), 'Signal') } }, { l: 'Mark as in use', run: () => { rpc.markBusy(fx, modeAt(act)) } }, { l: 'Find me a clear spot', run: () => { const l = last.current; if (!l) return; const lim = [...st.current.avg].sort((a, b) => a - b), q = lim[lim.length >> 2], o = openings(st.current.avg, l.lo, l.hi, grpAt(act) === 'PH' ? 2600 : 500, q + (Math.max(q + 20, st.current.full) - q) * 0.22)[0]; if (o) { L.qsy(act, Math.round(o.at / 10) * 10); L.setRun(act, true) } else toast('No clear spot in view') } }, null, ...opts]) }
  return <div className="p"><div className="bar"><span className="dim">{so === 'SO2R' ? `Radio ${nr}, ` : ''}{b}</span><select aria-label="Source" value={src} onChange={e => setSrc(e.target.value as Src)}><option value="radio">Radio scope</option><option value="sdr">SDR</option><option value="audio">Receiver audio</option><option value="iq">IQ on a sound card</option></select>{(src === 'audio' || src === 'iq') && <select aria-label="Input" style={{ maxWidth: 130 }} value={dev} onChange={e => setDev(e.target.value)}><option value="">Default input</option>{ins.map(d => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Input'}</option>)}</select>}{kind === 'icom' && src === 'radio' && <select aria-label="Span" value="" onChange={e => { const v = e.target.value; rpc.scopeSet(nr, v === 'fix' ? { fixed: true } : v === 'cen' ? { fixed: false } : { fixed: false, span: +v }).catch(fail) }}><option value="">Span</option>{SPAN.map(([v, l]) => <option key={v} value={v}>{l}</option>)}<option value="fix">Fixed edges</option><option value="cen">Centered</option></select>}{src === 'sdr' ? <><select aria-label="Span" value={span} onChange={e => setSpan(+e.target.value)}>{SPANS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select><select aria-label="SDR gain" value={rf} onChange={e => setRf(+e.target.value)}>{GAINS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>{sdr.over && <span className="lamp bad" role="status" title="Strong signals nearby. Pick a lower gain"><i />Too strong</span>}</> : <select aria-label="Zoom" value={zoom} onChange={e => setZoom(+e.target.value)}>{[1, 2, 4, 8].map(z => <option key={z} value={z}>{z}x</option>)}</select>}<span className="grow" /><button className="b sm" onClick={e => menu(e, opts)}>Show</button>{isSdr && <button className={'b sm' + (more ? ' on' : '')} aria-expanded={more} onClick={() => setMore(!more)}>Adjust</button>}{isSdr ? <label className="row dim" title="To the right, weaker signals show">Brightness<input type="range" min={-10} max={15} step={1} value={bright} onChange={e => setBright(+e.target.value)} /></label> : <label className="row dim">Gain<input type="range" min={0.4} max={4} step={0.1} value={gain} onChange={e => setGain(+e.target.value)} /></label>}</div>
    {isSdr && more && <div className="sp-adj">
      <label>Sharpness<select value={bin} title="Finer tells close signals apart and brings out weak CW" onChange={e => setBin(+e.target.value)}>{BIN.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label>Averaging<select value={avg} title="More makes weak steady signals stand out, and blurs fast CW" onChange={e => setAvg(+e.target.value)}>{AVG.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label>Speed<select value={fps} onChange={e => setFps(+e.target.value)}>{FPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label>Range<select value={range} title="From noise to the brightest color. Smaller shows weak signals brighter" onChange={e => setRange(+e.target.value)}>{[15, 20, 30, 40, 60, 80].map(v => <option key={v} value={v}>{v} dB</option>)}</select></label>
      <label>Colors<select value={tint} onChange={e => setTint(e.target.value)}>{PAINTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label className="chk"><input type="checkbox" checked={hold} onChange={e => setHold(e.target.checked)} />Hold peaks</label>
      <label className="chk"><input type="checkbox" checked={flat} onChange={e => setFlat(e.target.checked)} />Level the noise</label>
      <span className="grow" /><button className="b sm" onClick={() => { setBin(0); setAvg(0.4); setFps(0); setRange(30); setBright(0); setHold(false); setFlat(true); setRf(-1) }}>Back to auto</button><button className="b sm" onClick={() => dlg('settings', 'radio/SDR')}>More</button></div>}
    {src === 'sdr' && <SdrAsk more={() => dlg('settings', 'radio/SDR')} />}
    <div className="scroll" style={{ overflow: 'hidden', position: 'relative', cursor: 'crosshair' }} ref={ref} onContextMenu={ctx} onClick={e => { const f = at(e); if (f) { const near = [...get().spots.values()].find(p => Math.abs(p.freq - f) < ((rng.current!.hi - rng.current!.lo) / w) * 5); if (near) L.jump(act, near); else L.qsy(act, tuned(f)) } }} onWheel={e => { if (isSdr && (e.ctrlKey || e.metaKey)) { const l = SPANS.map(x => x[0]).filter(Boolean), k = l.findIndex(x => x >= (span || (rng.current ? rng.current.hi - rng.current.lo : 5e5))), to = l[(k < 0 ? l.length : k) + (e.deltaY > 0 ? 1 : -1)]; if (to) setSpan(to); return } L.step(act, e.deltaY > 0 ? -1 : 1) }}>
      <canvas ref={cv} width={Math.max(1, w)} height={top} /><canvas ref={wf} width={Math.max(1, w)} height={Math.max(1, h - top)} style={{ height: h - top, background: cols[0] }} />
      {!have && src === 'radio' && <div className="sp-void"><Void act="Radio settings" run={() => dlg('settings', 'radio')}>{kind === 'icom' || kind === 'sim' || kind === 'tci' || kind === 'flex' ? 'Waiting for the scope from the radio. On an Icom, turn on scope output and use 115200 baud over USB.' : 'Radios with a built in scope over USB (IC-7300, 7610, 705, 9700 and so on) draw here. Other programs can send spectrum over UDP too.'}</Void>{!['icom', 'sim', 'tci', 'flex'].includes(kind) && <button className="b" onClick={() => setSrc('sdr')}>Use an SDR</button>}</div>}
      {src === 'sdr' && (!have || sdr.s !== 'on') && <div className="sp-void"><div className="void" role="status"><div>{sdr.s === 'no' ? sdr.why : sdr.s === 'on' ? `Starting ${sdr.name}.` : 'Looking for an SDR.'}</div>{sdr.s === 'no' && <div className="row"><button className="b main" onClick={() => { rpc.sdrLook().catch(fail) }}>Look again</button><button className="b" onClick={() => dlg('settings', 'radio/SDR')}>SDR settings</button></div>}</div></div>}
    </div></div>
}

/** Click a word: calls go to the call box, the rest fills the exchange. */
export function grab(i: number, w: string) {
  const c = w.toUpperCase().replace(/^[^A-Z0-9]+|[^A-Z0-9/]+$/g, '')
  if (!c) return
  const fs = fields(), e = get().en[i]
  if (isCall(c) && !fs.some(f => f.t === 'grid' && /^[A-R]{2}\d{2}/.test(c))) L.typeCall(i, c)
  else { const f = fs.find(f => !e.x[f.k] && (f.t !== 'nr' || /^\d+$/.test(c))) ?? fs[0]; if (f) { L.typeField(i, f.k, c) } }
  L.focus(i, 'call')
}
const Words = ({ t, i }: { t: string; i: number }) => <>{t.split(/(\s+)/).map((w, k) => { if (!w.trim()) return w; const c = w.toUpperCase().replace(/^[^A-Z0-9]+|[^A-Z0-9/]+$/g, ''); const call = isCall(c); return <span key={k} className={call ? 'k-' + L.spotKind({ call: c, band: bandAt(i), mode: modeAt(i) }) : ''} style={{ cursor: 'pointer', fontWeight: call ? 600 : undefined }} onClick={() => grab(i, w)}>{w}</span> })}</>

export function Keys() {
  const act = useS(s => s.act), [t, setT] = useState(''), g = useS(s => grpAt(s.act, s)), q = useRef(''), tm = useRef<ReturnType<typeof setTimeout>>(undefined), sending = useS(s => s.sending), [live, setLive] = useState(true)
  const flush = () => { const s = q.current; q.current = ''; if (s.trim()) L.sendRaw(act, s) }
  // send word by word while typing, so corrections inside a word are free
  const type = (v: string) => { if (live && g === 'CW' && v.length > t.length && v.startsWith(t)) { q.current += v.slice(t.length); clearTimeout(tm.current); if (/\s$/.test(v)) flush(); else tm.current = setTimeout(flush, 700) } else if (live && t.startsWith(v)) q.current = q.current.slice(0, Math.max(0, q.current.length - (t.length - v.length))); setT(v) }
  return <div className="p"><div className="bar">{g === 'CW' && <label className="chk"><input type="checkbox" checked={live} onChange={e => setLive(e.target.checked)} />Send as I type</label>}<span className="dim">{sending ? 'Sending' : ''}</span><span className="grow" /><button className="b sm" onClick={() => L.stop()}>Stop</button><button className="b sm" onClick={() => { setT(''); q.current = '' }}>Clear</button></div>
    <div className="pad grow col"><textarea className="grow" style={{ fontSize: 17, resize: 'none' }} aria-label="Text to send" value={t} placeholder={g === 'PH' ? 'Text is sent on CW and digital modes' : 'Type here'} onChange={e => type(e.target.value.toUpperCase())} onKeyDown={e => { if (e.key === 'Enter' && !live) { e.preventDefault(); L.sendRaw(act, t); setT('') } }} />{!live && <button className="b main" onClick={() => { L.sendRaw(act, t); setT('') }}>Send</button>}</div></div>
}

export function Digi() {
  const i = useS(s => s.act), txt = useS(s => s.digi[s.act]), d = useS(s => s.set.digi), kind = useS(s => digiKind(s.act) && modeAt(s.act, s)), up = useS(s => s.digiUp), [on2, setOn] = useState(!!rx[i]), cv = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), stick = useRef(true), [t, setT] = useState(''), rev = useS(s => s.rev), [ref, { w }] = useSize<HTMLDivElement>()
  const fl = d.engine !== 'builtin', who = d.engine === 'mmtty' ? 'MMTTY' : 'fldigi', k = kind === 'PSK31' || kind === 'PSK63' ? kind : 'RTTY'
  useEffect(() => { digiRetune(i) }, [d, k, i])
  useEffect(() => { setOn(!!rx[i]) }, [i])
  useEffect(() => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight }, [txt])
  useEffect(() => { if (!on2) return; const iv = setInterval(() => { const c = cv.current?.getContext('2d'), r = rx[get().act]; if (!c || !r) return; const a = new Uint8Array(r.tap.an.frequencyBinCount); r.tap.an.getByteFrequencyData(a); const W = c.canvas.width, H = c.canvas.height, m = 3000 / (r.tap.sr / 2) * a.length; c.drawImage(c.canvas, 0, 12, W, H - 13, 0, 13, W, H - 13); for (let x = 0; x < W; x++) { c.fillStyle = heat[Math.min(63, a[Math.floor((x / W) * m)] >> 2)]; c.fillRect(x, 12, 1, 1) } c.fillStyle = css('--well'); c.fillRect(0, 0, W, 12); c.fillStyle = '#cf2f20'; const z = (f: number) => (f / 3000) * W, s = get().set.digi; if (r.kind === 'RTTY') { c.fillRect(z(s.mark) - 1, 0, 3, 12); c.fillRect(z(s.mark + s.shift) - 1, 0, 3, 12) } else c.fillRect(z(pskF[get().act]) - 3, 0, 7, 12) }, 70); return () => clearInterval(iv) }, [on2])
  const toggle = async () => { if (on2) { digiStop(i); setOn(false) } else try { await digiStart(i); setOn(true) } catch (e) { toast(`Could not open the sound input: ${(e as Error).message}`, 'error', { label: 'Pick input', run: () => dlg('settings', 'digi') }) } }
  const calls = useMemo(() => { const o: string[] = []; for (const x of txt.slice(-1500).toUpperCase().split(/[^A-Z0-9/]+/).reverse()) if (isCall(x) && x !== get().set.station.call && !o.includes(x) && cty.c.lookup(x) && !/^(5NN|599)/.test(x)) { o.push(x); if (o.length > 11) break } return o }, [txt, rev])
  const click = (e: React.MouseEvent) => { const r = e.currentTarget.getBoundingClientRect(), f = Math.round(((e.clientX - r.left) / r.width) * 3000); if (k === 'RTTY') setCfg(s => { s.digi.mark = Math.max(300, Math.round(f - s.digi.shift / 2)) }); else digiRetune(i, f) }
  return <div className="p"><div className="bar">{fl ? <span className={'lamp' + (up ? ' on' : ' bad')}><i />{who} {up ? 'is connected' : 'is not answering'}</span> : <button className={'b sm' + (on2 ? ' on' : ' main')} onClick={toggle}>{on2 ? 'Stop receiving' : 'Receive'}</button>}<Seg v={k} o={[['RTTY', 'RTTY'], ['PSK31', 'PSK31'], ['PSK63', 'PSK63']]} set={v => L.setMode(i, v)} />
    {!fl && k === 'RTTY' && <><button className={'b sm' + (d.reverse ? ' on' : '')} title="Swap mark and space" onClick={() => { setCfg(s => { s.digi.reverse = !s.digi.reverse }) }}>Reverse</button></>}{!fl && <label className="row dim">Squelch<input type="range" min={0} max={0.9} step={0.05} value={d.squelch} style={{ width: 80 }} onChange={e => { const v = +e.target.value; setCfg(s => { s.digi.squelch = v }) }} /></label>}<span className="grow" /><button className="b sm" onClick={() => { const c = calls[0]; if (c) grab(i, c); else toast('No call to grab yet') }}>Grab call</button><button className="b sm" onClick={() => put(s => ({ digi: s.digi.map((x, n) => (n === i ? '' : x)) as [string, string] }))}>Clear</button><button className="b sm" onClick={() => save('received.txt', txt)}>Save</button></div>
    <div ref={ref}>{!fl && on2 && <canvas ref={cv} width={Math.max(100, w)} height={92} style={{ width: '100%', height: 92, cursor: 'crosshair' }} title="Click a signal to tune it" onClick={click} />}</div>
    {calls.length > 0 && <div className="calls" style={{ padding: '4px 9px' }}>{calls.map(c => <button key={c} className={'k-' + L.spotKind({ call: c, band: bandAt(i), mode: modeAt(i) })} onClick={() => grab(i, c)}><i className="mark" />{c}</button>)}</div>}
    {txt ? <div className="term" ref={box} onScroll={e => { const x = e.currentTarget; stick.current = x.scrollTop + x.clientHeight > x.scrollHeight - 40 }}><Words t={txt} i={i} /></div> : <Void>{fl ? `Text from ${who} shows here.` : 'Press Receive and click a signal on the waterfall. Click any call or number in the text to use it.'}</Void>}
    <div className="bar"><input className="grow" aria-label="Text to send" placeholder="Type and press Enter to send" value={t} onChange={e => setT(e.target.value.toUpperCase())} onKeyDown={e => { if (e.key === 'Enter' && t.trim()) { L.sendRaw(i, `\r\n${t} `); setT('') } }} /><button className="b sm" onClick={() => L.stop()}>Stop</button></div></div>
}

export function Wsjt() {
  const dec = useS(s => s.decodes), ws = useS(s => s.ws), set = useS(s => s.set), eng = useS(s => s.eng), rev = useS(s => s.rev), [cq, setCq] = useView<'cq' | 'need' | 'all'>('ws.show', 'cq'), [fin, setFin] = useView('ws.fin', true), [dup, setDup] = useView('ws.dupe', true), [ft, setFt] = useState(''), [t0, setT0] = useState(0), done = useRef(new Set<string>())
  const rows = useMemo(() => dec.slice(-200).map(d => { const p = parseDecode(d.msg), w = ws[d.id], band = bandOf(w?.freq ?? 0) || '20m'; const k = p && eng ? (c => (c.dupe ? 'dupe' : !c.ok ? 'no' : c.newMults.length > 1 ? 'dbl' : c.newMults.length ? 'mult' : 'qso'))(eng.check(p.from, band, d.mode === '+' ? 'FT4' : 'FT8', { ...eng.guess(p.from), ...(p.grid ? { grid: p.grid } : {}) })) : 'no'; return { d, p, k } }).reverse(), [dec, rev, eng])
  useEffect(() => { if (!set.wsjt.highlight) return; for (const r of rows.slice(0, 60)) if (r.p && r.k !== 'no') { const key = r.p.from + r.k; if (done.current.has(key)) continue; done.current.add(key); rpc.wsColor(r.d.nr, r.d.id, r.p.from, r.k === 'mult' ? '#ab2318' : r.k === 'dbl' ? '#146233' : r.k === 'qso' ? '#1b4da3' : '#8a948f', '#ffffff').catch(() => {}) } if (done.current.size > 4000) done.current.clear() }, [rows, set.wsjt.highlight])
  if (!set.wsjt.on) return <div className="p"><Void act="Turn on the WSJT-X link" run={() => { setCfg(s => { s.wsjt.on = true }) }}>Contacts from WSJT-X or JTDX go straight into this log. In WSJT-X open Settings, Reporting, set the UDP server to 127.0.0.1 port {set.wsjt.port[0]} and tick Accept UDP requests.</Void></div>
  const l = rows.filter(r => r.d.time >= t0 && (!ft || r.d.msg.includes(ft)) && (dup || r.k !== 'dupe') && (fin || !r.p?.end || r.p.cq)).filter(r => cq === 'all' || (r.p && (cq === 'cq' ? r.p.cq || r.p.end : (r.p.cq || r.p.end) && (r.k === 'mult' || r.k === 'dbl' || r.k === 'qso')))), W = Object.values(ws)
  const call = (d: Decode) => rpc.wsReply(d.nr, d.id, d).catch(fail)
  return <div className="p"><div className="bar"><Seg v={cq} o={[['cq', 'Calling CQ'], ['need', 'Needed'], ['all', 'All']]} set={setCq} /><input aria-label="Only show" placeholder="Find" style={{ width: 80 }} value={ft} onChange={e => setFt(e.target.value.toUpperCase())} /><button className="b sm" onClick={() => setT0(rows[0]?.d.time + 1 || 0)}>Clear</button><button className="b sm" onClick={e => menu(e, [{ l: tick(fin, 'Show stations ending a contact'), run: () => setFin(!fin) }, { l: tick(dup, 'Show dupes'), run: () => setDup(!dup) }, { l: 'WSJT-X settings', run: () => dlg('settings', 'digi') }])}>Show</button><span className="grow" />{W.map(w => <span key={w.id} className={'lamp' + (w.tx ? ' tx' : ' on')}><i />{w.id.replace('WSJT-X', '').trim() || 'WSJT-X'} {khz(w.freq)} {w.mode}</span>)}{W.length > 0 ? <button className="b sm" onClick={() => W.forEach(w => rpc.wsHalt(w.nr, w.id))}>Halt</button> : <button className="b sm" onClick={() => rpc.wsLaunch().then(ok => { if (!ok) dlg('settings', 'digi') })}>Start WSJT-X</button>}</div>
    {!l.length ? <Void>{W.length ? 'No decodes to show yet.' : `Waiting for WSJT-X on port ${set.wsjt.port[0]}.`}</Void> : <div className="scroll"><table><thead><tr><th>UTC</th><th className="num">dB</th><th className="num">Hz</th><th>Message</th><th>Where</th></tr></thead><tbody>{l.map(r => <tr key={r.d.key} className="click" title="Double click to answer" onDoubleClick={() => call(r.d)}><td>{utc(r.d.time)}</td><td className="num">{r.d.snr}</td><td className="num">{r.d.df}</td><td className={'k-' + r.k}><i className="mark" />{r.d.msg}</td><td className="dim cut" style={{ maxWidth: 130 }}>{r.p ? cty.c.lookup(r.p.from)?.name : ''}</td></tr>)}</tbody></table></div>}</div>
}
