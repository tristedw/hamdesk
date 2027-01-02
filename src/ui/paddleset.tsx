import { useEffect, useRef, useState } from 'react'
import { dlg, fail, put, toast, useS } from './store.ts'
import { Chk, Fld, Seg } from './bits.tsx'
import { Part } from './part.tsx'
import type { Set2 } from './settings.tsx'
import { rpc } from './rpc.ts'
import { beep, marks, read } from './paddle.ts'
import { BOX, SCRIPT_RANGE, type BoxKey, type ScriptSet } from '../core/station.ts'
import type { Settings } from '../core/settings.ts'
import './paddleset.css'

const push = (k: BoxKey, v: number) => { rpc.boxSet(k, v).catch(fail) }
/** Follows the hand right away and is sent when it stops. */
function Slide({ l, v, lo, hi, step = 1, unit, set, off }: { l: string; v: number; lo: number; hi: number; step?: number; unit: string; set: (v: number) => void; off?: boolean }) {
  const [t, setT] = useState(v), w = useRef<ReturnType<typeof setTimeout>>(undefined), live = useRef(set)
  live.current = set
  useEffect(() => setT(v), [v])
  return <label className="rc-row pd-row"><span>{l}</span><input type="range" min={lo} max={hi} step={step} value={t} disabled={off} onChange={e => { const n = +e.target.value; setT(n); clearTimeout(w.current); w.current = setTimeout(() => live.current(n), 150) }} /><output>{t}{unit}</output></label>
}

/** What the key did in the last seconds, newest on the right. */
function Tape() {
  const r = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let f = 0
    const draw = () => {
      f = requestAnimationFrame(draw)
      const c = r.current!, now = performance.now(), last = marks.at(-1), l = read.at(-1), w = c.clientWidth, h = c.clientHeight, z = devicePixelRatio
      if (c.width === Math.round(w * z) && (!last || (last.b && now - last.b > 7000)) && (!l || now - l.t > 7000)) return
      c.width = Math.round(w * z); c.height = Math.round(h * z)
      const g = c.getContext('2d')!; g.scale(z, z); g.fillStyle = getComputedStyle(c).color
      for (const m of marks) { const x = w - (now - m.a) * 0.1, e = w - (now - (m.b || now)) * 0.1; if (e > 0) g.fillRect(x, 18, Math.max(1, e - x), h - 22) }
      g.font = '500 13px Poppins, sans-serif'; g.textAlign = 'right'
      for (const m of read) { const x = w - (now - m.t) * 0.1; if (x > 0) g.fillText(m.c, x, 12) }
    }
    draw()
    return () => cancelAnimationFrame(f)
  }, [])
  return <canvas ref={r} className="pd-tape" aria-hidden="true" />
}

/** Speed, what the key does and what it reads. */
function Live({ wpm, set, off }: { wpm: number; set: (n: number) => void; off?: boolean }) {
  const text = useS(x => x.padText).trim()
  return <div className="pd-live"><div className="pd-wpm"><button className="b" aria-label="Slower" disabled={off || wpm <= 5} onClick={() => set(wpm - 1)}>-</button><b>{wpm}</b><span>wpm</span><button className="b" aria-label="Faster" disabled={off || wpm >= 50} onClick={() => set(wpm + 1)}>+</button></div><Tape /><div className="pd-read"><p className="pd-text">{text.slice(-34) || 'Send something'}</p>{text && <button className="plain pd-link" onClick={() => put({ padText: '' })}>Clear</button>}</div></div>
}

export function PaddleSet({ s, set }: { s: Settings; set: Set2 }) {
  const p = s.paddle, st = useS(x => x.paddle), ours = useS(x => x.wpm[x.act]), a = p.arrows, v = st.v, off = st.s !== 'on', [ports, setPorts] = useState<Awaited<ReturnType<typeof rpc.ports>>>([]), [sure, setSure] = useState(false)
  const look = () => { rpc.ports().then(setPorts).catch(fail) }
  useEffect(look, [])
  const [ending, setEnding] = useState(false)
  const endOld = () => { setEnding(true); rpc.boxOldOff().then(ok => toast(ok ? 'The old keyer page is off and will not start again' : 'It still runs. Close the window it was started in.', ok ? 'info' : 'warn')).catch(fail).finally(() => setEnding(false)) }
  const has = (...k: BoxKey[]) => k.some(x => v[x] !== undefined)
  const does = p.practice ? 'tone' : p.use ? 'radio' : 'type', plugged = ports.some(x => x.pad)
  const S = ({ k, l, unit, step }: { k: BoxKey; l: string; unit: string; step?: number }) => !has(k) ? null : <Slide l={l} unit={unit} step={step} v={v[k] ?? BOX[k][0]} lo={BOX[k][0]} hi={BOX[k][1]} off={off} set={n => push(k, n)} />
  const C = (k: BoxKey, l: string) => !has(k) ? null : <Chk l={l} v={v[k] === 1} set={on => push(k, on ? 1 : 0)} />
  const script = (k: keyof ScriptSet, n: string | number) => { rpc.boxScript(k, n).then(() => set(x => { Object.assign(x.paddle.script, { [k]: n }) })).catch(fail) }
  const T = (k: keyof typeof SCRIPT_RANGE, l: string, unit: string, step: number) => <Slide l={l} unit={unit} step={step} v={p.script[k]} lo={SCRIPT_RANGE[k][0]} hi={SCRIPT_RANGE[k][1]} off={off} set={n => script(k, n)} />
  const wpm = v.W ?? 0, arrow = (x: Partial<typeof a>) => set(y => { Object.assign(y.paddle.arrows, x) })
  const delay = s.far.on && <><div className="pd-rows"><Slide l="Paddle delay" v={s.far.buffer} lo={50} hi={1000} step={10} unit=" ms" set={n => set(x => { x.far.buffer = n })} /></div><p className="dim">Raise the delay if your CW breaks up on the way to the station.</p></>
  const none = <p className="dim">Connect the keyer first, on the Keyer tab.</p>
  return <>
    <Part t="Keyer" bare>
      <Chk l="Use my remote CW keyer" v={p.on} set={on => set(x => { x.paddle.on = on })} />
      {!p.on && <p className="dim">{plugged ? 'A board like it is plugged in. Tick this and HamDesk connects to it.' : 'Plug it into this computer by USB. HamDesk finds it, plays its sidetone and has all its settings. The old bridge and its web page are not needed.'}</p>}
      {p.on && <>
        <div className="form"><Fld l="Port"><select value={p.path} onChange={e => { const x = e.target.value; set(y => { y.paddle.path = x }) }}><option value="">Find it by itself</option>{p.path && !ports.some(x => x.path === p.path) && <option value={p.path}>{p.path}, not plugged in</option>}{[...ports].sort((a, b) => +!!b.pad - +!!a.pad).map(x => <option key={x.path} value={x.path}>{x.path}{x.pad ? ', looks like the keyer' : x.name ? `, ${x.name}` : ''}</option>)}</select></Fld><button className="b" onClick={look}>Look for ports again</button></div>
        <span className={'lamp' + (st.s === 'on' ? ' on' : ' bad')} role="status"><i />{st.s === 'on' ? does === 'tone' ? st.takes ? 'Connected, practice only' : 'Connected, but its firmware is too old for practice: it still types' : st.takes ? 'Connected, the paddle keys the radio' : v.K ? 'Connected, the paddle types over USB' : 'Connected, the paddle keys nothing' : st.why ?? 'Looking for the keyer'}</span>
        {st.old && <div className="row"><button className="b" disabled={ending} onClick={endOld}>Turn the old page off</button></div>}
        {!off && st.fw < 5 && <p>{st.fw === 0 ? 'This keyer has the first firmware. It only sends letters, so it can not key the radio.' : `This keyer has older firmware${st.fw > 1 ? `, version ${st.fw}` : ''}. It works, settings it does not have are left out.`} Load the current one from github.com/tristedw/remote-cw-keyer to get everything.</p>}
        {!off && <>
          <Live wpm={wpm} set={n => push('W', n)} />
          {st.fw > 0 && <Fld l="The paddle"><Seg v={does} o={[['radio', 'Keys the radio'], ['tone', 'Practice, nothing goes out'], ...(has('K') || does === 'type' ? [['type', has('K') ? 'Types over USB' : 'Does nothing'] as const] : [])]} set={x => set(y => { y.paddle.practice = x === 'tone'; y.paddle.use = x === 'radio' })} /></Fld>}
          {does === 'radio' && delay}
          {st.fw > 0 && does === 'radio' && !st.takes && <p className="dim">{s.far.on ? `${v.K ? 'It types over USB' : 'It keys nothing'} until the station is connected and lets you transmit.` : 'It needs a radio: connect to a station, or set CW to a DTR or RTS line.'} <button className="plain pd-link" onClick={() => dlg('settings', s.far.on ? 'remote' : 'cw')}>{s.far.on ? 'Station link' : 'CW settings'}</button></p>}
          <Chk l="Follow the CW speed in HamDesk" v={p.sync} set={on => set(x => { x.paddle.sync = on })} /></>}</>}
    </Part>
    <Part t="Arrow keys"><Chk l="Use the left and right arrow keys as a paddle" v={a.on} set={on => arrow({ on })} />
      {!a.on ? <p className="dim">{a.swap ? 'Left sends dahs, right sends dits.' : 'Left sends dits, right sends dahs.'} Hold both and they alternate. It works without the USB keyer.</p> : <>
        <Live wpm={a.sync ? ours : a.wpm} off={a.sync} set={wpm => arrow({ wpm })} />
        <Fld l="The arrow keys"><Seg v={a.practice ? 'tone' : 'radio'} o={[['radio', 'Key the radio'], ['tone', 'Practice, nothing goes out']]} set={x => arrow({ practice: x === 'tone' })} /></Fld>
        {!a.practice && delay}
        <Fld l="Iambic"><Seg v={a.b ? 'b' : 'a'} o={[['a', 'A'], ['b', 'B']]} set={x => arrow({ b: x === 'b' })} /></Fld>
        <div className="chks"><Chk l="Dah on the left" v={a.swap} set={swap => arrow({ swap })} /><Chk l="Follow the CW speed in HamDesk" v={a.sync} set={sync => arrow({ sync })} /></div>
        <p className="dim">They send from anywhere in HamDesk, also while you are in the log entry. In other text boxes and on sliders they move as usual.</p></>}</Part>
    <Part t="Paddle">{off ? none : <>{has('I') && <Fld l="Iambic"><Seg v={v.I ? 'b' : 'a'} o={[['a', 'A'], ['b', 'B']]} set={x => push('I', x === 'b' ? 1 : 0)} /></Fld>}
      <div className="pd-rows">{S({ k: 'M', l: 'Memory point', unit: '%', step: 5 })}{S({ k: 'D', l: 'Debounce', unit: ' ms' })}</div>
      {!has('M') && <p>This firmware has no paddle settings, only the speed.</p>}
      {has('M') && <p className="dim">Memory point is how far into a dit or dah the other paddle starts to count.</p>}
      {C('X', 'Swap paddles')}</>}</Part>
    <Part t="Sidetone">{off && !a.on ? none : <><Chk l="Play it on this computer" v={p.tone} set={on => set(x => { x.paddle.tone = on })} />{C('B', 'Play it on the piezo in the keyer')}
      <div className="pd-rows"><Slide l="Volume" v={p.vol} lo={0} hi={100} unit="%" off={!p.tone} set={n => set(x => { x.paddle.vol = n })} />
        {off ? <Slide l="Pitch" v={p.pitch || 600} lo={300} hi={1200} step={10} unit=" Hz" off={!p.tone} set={n => set(x => { x.paddle.pitch = n })} /> : !!p.pitch && <Slide l="Pitch here" v={p.pitch} lo={300} hi={1200} step={10} unit=" Hz" off={!p.tone} set={n => set(x => { x.paddle.pitch = n })} />}{S({ k: 'P', l: p.pitch ? 'Pitch in the keyer' : 'Pitch', unit: ' Hz', step: 10 })}</div>
      {!off && <Chk l="Another pitch on this computer than in the keyer" v={!!p.pitch} set={on => set(x => { x.paddle.pitch = on ? v.P ?? 600 : 0 })} />}
      <div className="row"><button className="b" disabled={!p.tone || !p.vol} onClick={beep}>Play a test tone</button></div>
      {!off && st.fw === 0 && <p>This firmware does not say when the key goes down, so only the keyer itself makes the tone.</p>}
      <p className="dim">Volume is for this computer. It plays where headphone alerts play. <button className="plain pd-link" onClick={() => dlg('settings', 'audio')}>Pick that in Sound</button></p></>}</Part>
    <Part t="While I send"><p>Your own CW comes back late from the radio, so HamDesk turns the radio down while you send and you only hear your sidetone.</p>
      <Fld l="Radio sound"><Seg v={p.quiet} o={[['mute', 'Off'], ['down', 'Turned down'], ['no', 'As it is']]} set={x => set(y => { y.paddle.quiet = x })} /></Fld>
      {p.quiet !== 'no' && <><div className="pd-rows">{p.quiet === 'down' && <Slide l="Down to" v={p.low} lo={5} hi={80} step={5} unit="%" set={n => set(x => { x.paddle.low = n })} />}<Slide l="Radio back after" v={p.back} lo={0} hi={2000} step={50} unit=" ms" set={n => set(x => { x.paddle.back = n })} /></div>
        <p className="dim">Counted from when the last of your own CW has come back. HamDesk works out the delay of the link by itself.</p>
        <h3>Also do this over the station link for</h3>
        <div className="chks"><Chk l="CW from keys and messages, with a sidetone here" v={p.msgs && s.cw.sidetone} set={on => set(x => { x.paddle.msgs = on; if (on) x.cw.sidetone = true })} /><Chk l="My voice" v={p.voice} set={on => set(x => { x.paddle.voice = on })} /></div></>}</Part>
    <Part t="Without HamDesk">{off ? none : !has('K') ? <p>This firmware can not type over USB, so the keyer needs HamDesk to key anything.</p> : <>
      <p>When HamDesk is closed or has no station, the keyer types into the window in front. With a remote desktop there, the script on the radio computer keys the radio.</p>
      {C('K', 'Type over USB')}
      {v.K === 1 && has('Y') && <Fld l="It types"><Seg v={v.Y ? 'raw' : 'abc'} o={[['raw', 'Dits and dahs with their timing'], ['abc', 'Letters']]} set={x => push('Y', x === 'raw' ? 1 : 0)} /></Fld>}
      {v.K === 1 && v.Y === 1 && <><h3>Script on the radio computer</h3>
        <Fld l="It sends"><Seg v={p.script.mode} o={[['r', 'As keyed'], ['w', 'Whole words'], ['l', 'Letters']]} set={x => script('mode', x)} /></Fld>
        <div className="pd-rows">{T('buffer', 'Buffer', ' ms', 50)}{T('delay', 'Letter buffer', ' dits', 1)}{T('lead', 'PTT lead', ' ms', 5)}{T('hang', 'PTT hang', ' ms', 50)}</div>
        <p className="dim" role="status">{st.wait ? 'Goes out with the next dit you send with the remote desktop in front.' : 'These are the last ones sent from here. The script does not answer back.'}</p></>}
      {v.K === 1 && !v.Y && <>{C('A', 'Press a key to open the sending box first')}
        {v.A === 1 && <>{has('O') && <div className="row wrap"><Fld l="Key"><input value={String.fromCharCode(v.O ?? 107)} style={{ width: 60 }} onChange={e => { const c = e.target.value.slice(-1).toLowerCase().charCodeAt(0); if (c > 32 && c < 127) push('O', c) }} /></Fld>{(['Ctrl', 'Shift', 'Alt', 'Command or Windows'] as const).map((l, i) => <Chk key={l} l={l} v={!!((v.N ?? 0) & (1 << i))} set={() => push('N', (v.N ?? 0) ^ (1 << i))} />)}</div>}
          <div className="pd-rows"><Slide l="Close it after" v={(v.C ?? 15) / 10} lo={0.5} hi={10} step={0.5} unit=" s" set={n => push('C', n * 10)} /></div>{C('Z', 'Press Enter to close it')}</>}</>}
    </>}</Part>
    <Part t="Letters and reset">{off ? none : !has('L') ? <p>This firmware has no such settings.</p> : <><p>How long a pause ends a letter or a word, in dits. This only changes the text the keyer reads, not what goes on the air.</p>
      <div className="pd-rows"><Slide l="Letter" v={(v.L ?? 30) / 10} lo={1.2} hi={4} step={0.1} unit=" dits" set={n => push('L', n * 10)} /><Slide l="Word" v={(v.G ?? 65) / 10} lo={3} hi={10} step={0.5} unit=" dits" set={n => push('G', n * 10)} /></div>
      <h3>Start over</h3><p className="dim">Keyer firmware version {st.fw}{st.fw < 4 ? ', it can not reset itself' : ''}.</p>
      {st.fw > 3 && <div className="row">{sure ? <><button className="b bad" onClick={() => { rpc.boxReset().catch(fail); setSure(false) }}>Reset every keyer setting</button><button className="b" onClick={() => setSure(false)}>Keep them</button></> : <button className="b" onClick={() => setSure(true)}>Reset the keyer</button>}</div>}</>}</Part>
  </>
}
