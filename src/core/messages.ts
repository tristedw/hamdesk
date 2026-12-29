import type { ModeGroup } from './types.ts'

export interface Msg { label: string; text: string }
export interface MsgSet { run: Msg[]; sp: Msg[] }
export type Step = { t: 'text'; s: string } | { t: 'wav'; f: string } | { t: 'do'; c: string; a: string } | { t: 'end' }

const m = (s: string): Msg => { const i = s.indexOf(','); return { label: s.slice(0, i), text: s.slice(i + 1) } }
const set = (run: string[], sp: string[]): MsgSet => ({ run: run.map(m), sp: sp.map(m) })

export const DEFAULTS: Record<ModeGroup, MsgSet> = {
  CW: set(
    ['CQ,cq test * * test', 'Exch,5nn {EXCH}', 'TU,tu *', 'My call,*', 'His call,!', 'Repeat,{EXCH} {EXCH}', 'Spare,', 'Agn?,agn?', 'Nr?,nr?', 'Call?,call?', 'QRL?,qrl? de *', 'Wipe,{WIPE}'],
    ['CQ,cq test * * test', 'Exch,5nn {EXCH}', 'TU,tu', 'My call,*', 'His call,!', 'Repeat,{EXCH} {EXCH}', 'Spare,', 'Agn?,agn?', 'Nr?,nr?', 'Call?,call?', 'QRL?,qrl? de *', 'Wipe,{WIPE}'],
  ),
  PH: set(
    ['CQ,{OPERATOR}/cq.wav', 'Exch,{OPERATOR}/exchange.wav', 'TU,{OPERATOR}/thanks.wav', 'My call,{OPERATOR}/mycall.wav', 'His call,!', 'QSO B4,{OPERATOR}/b4.wav', 'Spare,', 'Again,{OPERATOR}/again.wav', 'Number?,{OPERATOR}/number.wav', 'Call?,{OPERATOR}/call.wav', 'Clear?,{OPERATOR}/clear.wav', 'Wipe,{WIPE}'],
    ['CQ,{OPERATOR}/cq.wav', 'Exch,{OPERATOR}/exchange_sp.wav', 'TU,{OPERATOR}/thanks_sp.wav', 'My call,{OPERATOR}/mycall.wav', 'His call,!', 'Repeat,{OPERATOR}/exchange_sp.wav', 'Spare,', 'Again,{OPERATOR}/again.wav', 'Number?,{OPERATOR}/number.wav', 'Call?,{OPERATOR}/call.wav', 'Clear?,{OPERATOR}/clear.wav', 'Wipe,{WIPE}'],
  ),
  DG: set(
    ['CQ,{TX}{ENTER}CQ TEST * * CQ {RX}', 'Exch,{TX}{ENTER}! 599 {EXCH} {EXCH} ! {RX}', 'TU,{TX}{ENTER}! TU DE * CQ {RX}', 'My call,{TX}{ENTER}* {RX}', 'His call,{TX}! {RX}', 'Repeat,{TX}{ENTER}{EXCH} {EXCH} {RX}', 'Spare,', 'Agn?,{TX}{ENTER}AGN AGN ? {RX}', 'Nr?,{TX}{ENTER}NR NR ? {RX}', 'Call?,{TX}{ENTER}CALL ? {RX}', 'QRL?,{TX}{ENTER}QRL? DE * {RX}', 'Wipe,{WIPE}'],
    ['CQ,{TX}{ENTER}CQ TEST * * CQ {RX}', 'Exch,{TX}{ENTER}! TU 599 {EXCH} {EXCH} * {RX}', 'TU,{TX}{ENTER}TU * {RX}', 'My call,{TX}{ENTER}* * {RX}', 'His call,{TX}! {RX}', 'Repeat,{TX}{ENTER}{EXCH} {EXCH} {RX}', 'Spare,', 'Agn?,{TX}{ENTER}AGN AGN ? {RX}', 'Nr?,{TX}{ENTER}NR NR ? {RX}', 'Call?,{TX}{ENTER}CALL ? {RX}', 'QRL?,{TX}{ENTER}QRL? DE * {RX}', 'Wipe,{WIPE}'],
  ),
}

/** Message files (.mc): 24 lines by position, "label,message". */
export function parseMc(txt: string): MsgSet {
  const L = txt.replace(/\r/g, '').split('\n').filter(l => !l.startsWith('#'))
  while (L.length && !L.at(-1)!.trim()) L.pop()
  const all = L.slice(0, 24).map(l => { const i = l.indexOf(','); return { label: (i < 0 ? l : l.slice(0, i)).trim().replace(/&&/g, '\u0001').replace(/&/g, '').replace(/\u0001/g, '&').replace(/^F\d+\s*/i, ''), text: i < 0 ? '' : l.slice(i + 1).trim() } })
  while (all.length < 12) all.push({ label: '', text: '' })
  const run = all.slice(0, 12)
  const sp = Array.from({ length: 12 }, (_, i) => all[12 + i] ?? { ...run[i] })
  return { run, sp }
}
export function writeMc(s: MsgSet) {
  const line = (x: Msg, i: number) => `F${i + 1} ${x.label.replace(/&/g, '&&')},${x.text}`
  return ['# Hamdesk messages', '# Run', ...s.run.map(line), '# Search and pounce', ...s.sp.map(line)].join('\r\n') + '\r\n'
}

export interface MsgCtx {
  mycall: string; call: string; lastCall: string; serial: number; prevNr: number; exch: string; mode: ModeGroup
  rstS: string; name: string; grid: string; hisGrid: string; bearing: string; km: string; freq: number; otherFreq: number; leftFreq: number; rightFreq: number; otherBand: string
  op: string; cluster: string; rover: string; countyLine: string; lastExch: string; passFreq: string; wavDir: string; prevTime: number; ts: number
  leadingZeros: number; cut: (s: string) => string; vary: (n: 1 | 2) => string; fkey: (n: number) => string
}

const p2 = (n: number) => String(n).padStart(2, '0')
const ACTIONS = new Set(['LOG', 'FORCELOG', 'FORCELOGNOTE', 'WIPE', 'RUN', 'S&P', 'CTRLHOME', 'SPACE', 'SPOTME', 'STEREOON', 'STEREOOFF', 'TURNROTOR', 'LONGPATH', 'STOPROTOR', 'CLEARRIT', 'FREQUP', 'FREQDN', 'PGUP', 'PGDN', 'SOCALLSTACK', 'STACKANOTHER', 'CLRSTACK', 'LOGTHENPOP', 'LOGTHENNEXT', 'JUMPRX', 'JUMPRXTX', 'CONDJUMP', 'QSYCQ', 'STOPTX', 'GRAB', 'DELALL', 'DELTOP', 'DELSEL', 'ALIGN', 'CLRRX', 'CLRTX', 'SCQ', 'DIGQTCR', 'DIGQTCS', 'POPPREVNEEDEDQ', 'POPNEXTNEEDEDQ', 'EXCHSENT', 'TX', 'RX', 'ACTIVEAUDIOTOGGLE', 'ACTIVEAUDIOON', 'ACTIVEAUDIOOFF', 'INACTIVEAUDIOTOGGLE', 'INACTIVEAUDIOON', 'INACTIVEAUDIOOFF', 'ANTRX1TOGGLE', 'ANTRX2TOGGLE', 'ANTRX3TOGGLE', 'ANTRX4TOGGLE', 'ICAO', 'ALTICAO', 'SPACECALL', 'SPACENR', 'SPLITNR', 'QTC'])
const WITHARG = /^(OTRSP|OTRSPOTHER|CAT\w*(?:HEX|ASC)|CATDELAY|MESSAGE|WAIT|PASS|PASSMSG|AUXANTSEL|CTRLF|SWAPCONTESTS\d?|SETWAVDIR|TTS|TTSPARMS|TTSTRIM|COMMENT|FILE|PROFILE\d|H[0-9A-F]+)(?:[\s:]+(.*))?$/i

/** Turns a message with macros into text to send and things to do. */
export function expand(msg: string, c: MsgCtx, depth = 0): Step[] {
  const out: Step[] = []
  const txt = (s: string) => { const l = out.at(-1); if (l?.t === 'text') l.s += s; else if (s) out.push({ t: 'text', s }) }
  const nr = String(c.serial).padStart(c.leadingZeros, '0')
  const d = new Date(c.ts)
  const hhmm = p2(d.getUTCHours()) + p2(d.getUTCMinutes())
  if (c.mode === 'PH' && /\.wav\b/i.test(msg)) {
    // voice: comma or space separated files, letters and numbers from the letters folder
    for (const part of msg.match(/\{[^}]*\}(?:[^\s,{}]*)|[^\s,]+/g) ?? []) {
      if (/\.wav$/i.test(part)) out.push({ t: 'wav', f: part.replace(/\{OPERATOR\}/gi, c.op || 'default').replace(/\{WAVDIR\}/gi, c.wavDir || c.op || 'default').replace(/\\/g, '/') })
      else out.push(...expand(part, c, depth + 1))
    }
    return out
  }
  for (let i = 0; i < msg.length; i++) {
    const ch = msg[i]
    if (ch === '*') { txt(c.mycall); continue }
    if (ch === '!') { txt(c.call || c.lastCall); continue }
    if (ch === '#') { txt(c.cut(nr)); continue }
    if (ch === '@' && c.mode === 'PH') { txt((c.freq / 1000).toFixed(1)); continue }
    if (ch !== '{') { txt(ch); continue }
    const e = msg.indexOf('}', i)
    if (e < 0) { txt(ch); continue }
    const raw = msg.slice(i + 1, e)
    i = e
    const k = raw.trim().toUpperCase()
    const f = k.match(/^F(\d{1,2})$/)
    if (f) { if (depth < 5) for (const s of expand(c.fkey(+f[1]), c, depth + 1)) { if (s.t === 'text') txt(s.s); else out.push(s) } continue }
    switch (k) {
      case 'MYCALL': txt(c.mycall); break
      case 'CALL': txt(c.call || c.lastCall); break
      case 'EXCH': txt(c.exch.replace(/#|\b001\b/g, c.cut(nr))); break
      case 'NAME': txt(c.name); break
      case 'CHNAME': txt(c.name); break
      case 'NAMEANDSPACE': txt(c.name ? c.name + ' ' : ''); break
      case 'GRID': txt(c.grid); break
      case 'GRIDSQUARE': txt(c.hisGrid); break
      case 'GRIDBEARING': txt(c.bearing); break
      case 'REVGRIDBEARING': txt(c.bearing ? String((+c.bearing + 180) % 360) : ''); break
      case 'KMGRIDDISTANCE': txt(c.km); break
      case 'FREQ': txt((c.freq / 1000).toFixed(1)); break
      case 'FREQROUND': txt(String(Math.round(c.freq / 1000))); break
      case 'OTHERFREQ': txt((c.otherFreq / 1000).toFixed(1)); break
      case 'OTHERFREQROUND': txt(String(Math.round(c.otherFreq / 1000))); break
      case 'OTHERFREQCUT': txt(c.cut(String(Math.round(c.otherFreq / 1000)).slice(-2))); break
      case 'OTHERMHZ': txt(String(Math.floor(c.otherFreq / 1e6))); break
      case 'OTHERBAND': txt(c.otherBand); break
      case 'LRMHZ': txt((c.leftFreq / 1e6).toFixed(3)); break
      case 'RRMHZ': txt((c.rightFreq / 1e6).toFixed(3)); break
      case 'LASTCALL': txt(c.lastCall); break
      case 'LASTEXCH': txt(c.lastExch); break
      case 'LASTPASSEDFREQ': txt(c.passFreq.replace('.', 'R')); break
      case 'PREVNR': txt(c.cut(String(c.prevNr))); break
      case 'PREVTIME': { const p = new Date(c.prevTime); txt(p2(p.getUTCHours()) + p2(p.getUTCMinutes())); break }
      case 'SENTRST': txt(c.rstS); break
      case 'SENTRSTCUT': txt(c.rstS.replace(/9/g, 'n')); break
      case 'CLUSTER': txt(c.cluster); break
      case 'OPERATOR': txt(c.op); break
      case 'ROVERQTH': txt(c.rover); break
      case 'COUNTYLINE': txt(c.countyLine); break
      case 'TIME': case 'TIME1': case 'TIME2': case 'TIMEGMT': txt(hhmm); break
      case 'DATE': case 'DATE1': case 'DATEGMT': case 'DAYTIME': txt(d.toISOString().slice(0, 10)); break
      case 'TIMESTAMP': txt(d.toISOString().slice(0, 16).replace('T', ' ')); break
      case 'VARYMSG1': txt(c.vary(1)); break
      case 'VARYMSG2': txt(c.vary(2)); break
      case 'LDIGFQ': txt((c.leftFreq / 1000).toFixed(1)); break
      case 'RDIGFQ': txt((c.rightFreq / 1000).toFixed(1)); break
      case 'ENTER': case 'ENTERLF': txt('\r\n'); break
      case 'ESC': break
      case 'END': out.push({ t: 'end' }); break
      case 'CQ': for (const s of depth < 5 ? expand(c.fkey(1), c, depth + 1) : []) { if (s.t === 'text') txt(s.s); else out.push(s) } break
      default: {
        const a = raw.trim().match(WITHARG)
        if (ACTIONS.has(k)) out.push({ t: 'do', c: k, a: '' })
        else if (/^CTRLF\d+$/.test(k)) out.push({ t: 'do', c: 'CTRLF', a: k.slice(5) })
        else if (a) {
          let arg = a[2] ?? ''
          if (/^(MESSAGE|TTS|COMMENT)$/i.test(a[1])) arg = expand(arg.replace(/[<[]([A-Z0-9]+)[>\]]/gi, '{$1}'), c, depth + 1).map(s => (s.t === 'text' ? s.s : '')).join('')
          out.push({ t: 'do', c: a[1].toUpperCase(), a: arg })
        } else out.push({ t: 'do', c: 'TELNET', a: raw })
      }
    }
  }
  return out.filter(s => s.t !== 'text' || s.s.length)
}

const ICAO: Record<string, string> = { A: 'Alfa', B: 'Bravo', C: 'Charlie', D: 'Delta', E: 'Echo', F: 'Foxtrot', G: 'Golf', H: 'Hotel', I: 'India', J: 'Juliett', K: 'Kilo', L: 'Lima', M: 'Mike', N: 'November', O: 'Oscar', P: 'Papa', Q: 'Quebec', R: 'Romeo', S: 'Sierra', T: 'Tango', U: 'Uniform', V: 'Victor', W: 'Whiskey', X: 'X-ray', Y: 'Yankee', Z: 'Zulu', '/': 'stroke' }
export const phonetic = (s: string) => [...s.toUpperCase()].map(c => ICAO[c] ?? c).join(' ')
export const splitNr = (s: string) => s.replace(/^0+/, '').replace(/^(\d{1,2})(\d{2})$/, '$1 $2')

export interface EsmIn { run: boolean; call: string; exchOk: boolean; exchEmpty: boolean; exchSent: boolean; mySent: boolean; dupe: boolean; workDupes: boolean; callChanged: boolean; fixCall: boolean; stacked: boolean; spOnce: boolean }
export interface EsmOut { keys: number[]; log: boolean; focus: 'call' | 'exch'; exchSent: boolean; mySent: boolean; pop?: boolean }

/** What Enter does next. Keys are F-key numbers. */
export function esm(s: EsmIn): EsmOut {
  const r = (o: Partial<EsmOut>): EsmOut => ({ keys: [], log: false, focus: 'call', exchSent: false, mySent: false, ...o })
  if (s.run) {
    if (!s.call) return r({ keys: [1] })
    if (s.call.includes('?')) return r({ keys: [5] })
    if (!s.exchSent) return s.dupe && !s.workDupes ? r({ keys: [6] }) : r({ keys: [5, 2], focus: 'exch', exchSent: true })
    if (!s.exchOk) return r({ keys: [s.exchEmpty ? 8 : 9], focus: 'exch', exchSent: true })
    return r({ keys: s.callChanged && s.fixCall ? [5, 3] : [3], log: true, pop: s.stacked })
  }
  if (!s.call) return r({ keys: [4] })
  if (!s.mySent) return r({ keys: [4], focus: 'exch', mySent: true })
  if (!s.exchOk) return r({ keys: s.exchEmpty ? (s.spOnce ? [] : [4]) : [8], focus: 'exch', mySent: true })
  return r({ keys: [2], log: true })
}
