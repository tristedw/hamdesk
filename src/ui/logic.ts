// Everything the entry line can do. No drawing in here.
import { rpc } from './rpc.ts'
import { applyQso, logIx, scpIx, bandAt, cty, dlg, fail, freq, get, grpAt, histMap, hooks, modeAt, put, radio, radioNr, settle, setCfg, setEn, toast, two, txFreq, useS, vfoOf, blank, type Entry, type S } from './store.ts'
import * as pile from './pileup.ts'
import { checkField, fieldsFor, side, type Field } from '../core/contest.ts'
import { expand, esm, phonetic, splitNr, type Msg, type MsgCtx, type MsgSet, type Step } from '../core/messages.ts'
import { band as bandInfo, bandOf, fmtKhz, group, modeFor, parseFreq } from '../core/bands.ts'
import { modeSpot, partOf } from '../core/autoband.ts'
import { cut, isCall, uncut } from '../core/call.ts'
import { gridToLL, bearing, distance, isGrid } from '../core/geo.ts'
import { normState } from '../core/sections.ts'
import { reverseLookup } from '../core/history.ts'
import type { ModeGroup, Qso } from '../core/types.ts'
import type { StoredSpot } from '../server/cluster.ts'
import * as au from './audio.ts'
import { digiSend } from './digi.ts'

const uid = () => crypto.randomUUID()
export const fields = (s = get()): Field[] => (s.eng ? fieldsFor(s.eng.def, s.eng.me) : [])
export const opName = (s = get()) => s.set.op || s.set.station.call
const usesNr = (s = get()) => /#|\b001\b/.test(s.info?.exS ?? '')
export const RSTS: Record<ModeGroup, string> = { CW: '599', PH: '59', DG: '599' }

export function clean(f: Field, v: string) {
  let s = v.trim().toUpperCase()
  if ((f.t === 'nr' || f.t === 'num' || f.t === 'cqz' || f.t === 'ck') && /^[0-9TOAUVEGDN]+$/.test(s) && /[A-Z]/.test(s)) s = uncut(s)
  if (f.t === 'nr' || f.t === 'cqz') s = s.replace(/^0+(?=\d)/, '')
  if (f.list && !f.list.includes(s)) { const n = normState(s); if (f.list.includes(n)) s = n }
  return s
}
export const problems = (i: number, s = get()) => fields(s).map(f => ({ f, bad: checkField(f, clean(f, s.en[i].x[f.k] ?? '')) })).filter(p => p.bad)
export const checkNow = (i: number, s = get()) => { const e = s.en[i]; return s.eng && e.call.length > 1 ? s.eng.check(e.call, bandAt(i, s), modeAt(i, s), e.x) : null }

// ---- typing
let calm: ReturnType<typeof setTimeout> | undefined
export function typeCall(i: number, raw: string) {
  const s = get(), e = s.en[i], v = raw.toUpperCase().replace(/\s/g, '')
  if (v === e.call) return
  if (v && s.set.cw.stopOnType && s.sending?.i === i && s.sending.key === 1 && grpAt(i) !== 'PH') stop(false)
  const x: Record<string, string> = {}
  for (const k of e.man) x[k] = e.x[k]
  const g = s.eng && isCall(v) && s.set.log.historyOn ? s.eng.guess(v, histMap.get(v)) : {}
  setEn(i, { call: v, x: { ...g, ...x }, f0: e.call ? e.f0 : freq(i), exchSent: v ? e.exchSent : false, mySent: v ? e.mySent : false })
  if (v && !e.claimed) claim(i)
  if (s.set.autoAntenna && isCall(v)) { const d = ctx(i).bearing; if (d) rpc.autoAnt(radioNr(i), bandAt(i), +d).catch(() => {}) }
  clearTimeout(calm)
  const n = s.set.esm.autosend
  if (n > 0 && s.set.esm.on && e.run && !e.exchSent && v.length >= n && isCall(v)) calm = setTimeout(() => { const c = get().en[i]; if (c.call === v && !c.exchSent) enter(i) }, 350)
}
export function typeField(i: number, k: string, raw: string) {
  const e = get().en[i]
  if (k === '#s') return setEn(i, { rstS: raw.replace(/\D/g, '') })
  if (k === '#r') return setEn(i, { rstR: raw.replace(/\D/g, '') })
  if (k === '#n') return setEn(i, { note: raw })
  const f = fields().find(x => x.k === k), v = f?.t === 'name' || f?.t === 'any' ? raw.toUpperCase().trimStart() : raw.toUpperCase().replace(/\s/g, '')
  // "123A" typed in the number box: the letter belongs to the next one
  const fs = fields(), nx = fs[fs.findIndex(x => x.k === k) + 1], m = f?.t === 'nr' && nx?.t === 'prec' ? v.match(/^(\d+)([A-Z])$/) : null
  if (m) { setEn(i, { x: { ...e.x, [k]: m[1], [nx.k]: m[2] }, man: [...new Set([...e.man, k, nx.k])] }); focus(i, fs[fs.indexOf(nx) + 1]?.k ?? nx.k); return }
  setEn(i, { x: { ...e.x, [k]: v }, man: v ? [...new Set([...e.man, k])] : e.man.filter(a => a !== k) })
}
async function claim(i: number) {
  const s = get()
  if (!s.eng || !usesNr(s)) return
  setEn(i, { claimed: true })
  const b = bandAt(i, s)
  const nr = await rpc.claimNr(b).catch(() => 0)
  if (nr) setEn(i, { nr, nrBand: b }); else setEn(i, { claimed: false })
}
const release = (e: Entry) => { if (e.claimed && e.nr) rpc.freeNr(e.nrBand, e.nr).catch(() => {}) }

export function focus(i: number, k = get().en[i].focus) { if (get().act !== i) put({ act: i as 0 | 1 }); setEn(i, { focus: k }); foc.f(i, k) }
export const foc = { f: (_i: number, _k: string) => {}, now: (_i: number) => {}, sel: (_i: number, _a: number, _z: number) => {}, at: (_i: number): [number, number] => [0, 0] }

export function wipe(i: number, keep = false) {
  const e = get().en[i]
  if (!keep) undo[i] = e
  const hold = e.claimed && get().set.log.keepSerial
  if (!hold) release(e)
  setEn(i, { ...blank(e.run), cqFreq: e.cqFreq, stack: e.stack, claimed: hold, nr: hold ? e.nr : 0, nrBand: hold ? e.nrBand : '' })
  focus(i, 'call')
}
const undo: (Entry | undefined)[] = []
export const unwipe = (i: number) => { const u = undo[i]; if (u) { setEn(i, { ...u, claimed: get().en[i].claimed, nr: get().en[i].nr || u.nr }); focus(i, 'call') } }

/** Space: next box that still needs something. */
export function space(i: number): void {
  const s = get(), e = s.en[i], fs = fields(s), order = ['call', ...fs.map(f => f.k)]
  if (e.focus === 'call') {
    if (!e.call) { const n = nearSpot(i); if (n) { typeCall(i, n.call); return } return }
    if (command(i)) return
    if (s.set.esm.on && s.set.esm.spaceSends && e.run && !e.exchSent) return enter(i)
    const need = fs.find(f => !e.x[f.k]) ?? fs.find(f => checkField(f, clean(f, e.x[f.k] ?? ''))) ?? fs[0]
    if (need) focus(i, need.k)
    rpc.lookup(mk(i, 0)).catch(() => {})
    return
  }
  const f = fs.find(x => x.k === e.focus)
  // a call typed in the exchange replaces the call
  if (f && ['nr', 'prec', 'ck', 'sect', 'cqz', 'ituz', 'num', 'state'].includes(f.t) && isCall(e.x[f.k] ?? '') && !f.list?.includes(e.x[f.k]) && f.also?.test(e.x[f.k]) !== true && /[A-Z].*\d.*[A-Z]/.test(e.x[f.k])) { const c = e.x[f.k]; setEn(i, { x: { ...e.x, [f.k]: '' }, man: e.man.filter(k => k !== f.k) }); typeCall(i, c); return }
  const at = order.indexOf(e.focus)
  focus(i, order[(at + 1) % order.length] ?? 'call')
}
export function tab(i: number, back: boolean) {
  const s = get(), o = ['call', ...(s.eng?.def.noRst ? [] : ['#s', '#r']), ...fields(s).map(f => f.k)], at = Math.max(0, o.indexOf(s.en[i].focus))
  focus(i, o[(at + (back ? -1 : 1) + o.length) % o.length])
}

// ---- logging
function mk(i: number, ts: number, nr = 0): Qso {
  const s = get(), e = s.en[i], g = grpAt(i), x: Record<string, string> = {}
  for (const f of fields(s)) { const v = clean(f, e.x[f.k] ?? ''); if (v) x[f.k] = v }
  const nrS = nr || e.nr || s.eng?.nextSerial(bandAt(i, s)) || 1
  return { id: uid(), log: s.info?.id ?? '', ts, call: e.call, band: bandAt(i, s), mode: modeAt(i, s), rx: freq(i, s), tx: txFreq(i, s), rstS: e.rstS || RSTS[g], rstR: e.rstR || RSTS[g], nrS, exS: s.eng?.sent(nrS) ?? '', x, op: opName(s), run: e.run, radio: radioNr(i, s), station: '', note: e.note || undefined, myQth: s.info?.rover || undefined, upd: ts }
}
export function log(i: number, o: { force?: boolean; quiet?: boolean } = {}): boolean {
  const s = get(), e = s.en[i]
  if (s.qe?.i === i) return quickSave(i)
  if (!s.eng || !s.info) { toast('Start a log first'); dlg('newlog'); return false }
  if (!e.call) return false
  if (!o.force) {
    if (!isCall(e.call)) { warn('error'); toast(`${e.call} does not look like a call. Ctrl+Alt+Enter logs it anyway.`, 'warn'); focus(i, 'call'); return false }
    const p = problems(i, s)[0]
    if (p) { warn('error'); toast(`${p.bad}. Ctrl+Alt+Enter logs it anyway.`, 'warn'); focus(i, p.f.k); return false }
  }
  const now = Date.now(), base = mk(i, now), chk = s.eng.check(base.call, base.band, base.mode, base.x)
  // county lines: one contact for each county on either side
  const theirs = Object.entries(base.x).map(([k, v]) => [k, v.split('/')] as const).find(([k, p]) => p.length > 1 && s.eng!.def.kind === 'qp' && fields(s).find(f => f.k === k)?.t === 'sect')
  const mine = s.info.countyLine?.length ? s.info.countyLine : [base.myQth]
  let n = 0
  const all: Qso[] = []
  for (const m of mine) for (const t of theirs ? theirs[1] : [null]) { const nrS = base.nrS + (usesNr(s) ? n : 0); all.push({ ...base, id: n ? uid() : base.id, ts: now + n, upd: now + n, nrS, exS: s.eng.sent(nrS), myQth: m, x: t && theirs ? { ...base.x, [theirs[0]]: t } : base.x }); n++ }
  for (const q of all) { applyQso(q); rpc.putQso(q).catch(e2 => toast(`${q.call} was not saved: ${(e2 as Error).message}`, 'error')) }
  if (!o.quiet) { if (chk.dupe) warn('dupe'); else if (chk.newMults.length > 1) warn('mult2'); else if (chk.newMults.length) warn('mult') }
  if (grpAt(i) === 'CW') pile.logged(radioNr(i), base.call, base.x)
  if (s.set.audio.recordQsos) au.saveQsoRec(base.id, Math.min(45, 12 + (e.f0 ? 15 : 0))).catch(() => {})
  if (!e.run && bandOf(base.rx)) rpc.spot({ call: base.call, freq: base.rx, mode: base.mode, comment: spotNote(s.set.spotComment, base.mode, base.x), send: s.set.autoSpotSp }).catch(() => {})
  setEn(i, { ...blank(e.run), cqFreq: e.run ? { ...e.cqFreq, [base.band]: base.rx } : e.cqFreq, stack: e.stack })
  focus(i, 'call')
  if (!e.run && s.set.tune.topAfterLog) setTimeout(() => { const n = needed().sort((a, b) => b.ts - a.ts)[0]; if (n && !get().en[i].call) jump(i, n) }, 400)
  return true
}
export function saveEdit(q: Qso) { const n = { ...q, upd: Math.max(Date.now(), q.upd + 1) }; applyQso(n); return rpc.putQso(n).catch(fail) }
export function warn(k: 'dupe' | 'error' | 'mult' | 'mult2' | 'split') { const a = get().set.audio.announce[k]; if (a?.on && a.text) au.tone(a.text, 32, 750) }

// ---- quick edit: an old contact goes back into the entry line
let kept: Entry | null = null
export function quickEdit(i: number, d: 1 | -1) {
  const s = get(), l = s.eng?.qsos ?? [], at = s.qe ? l.findIndex(q => q.id === s.qe!.id) : l.length, n = at + d
  if (!s.qe && d > 0) return
  if (n >= l.length) return quickEnd(i)
  const q = l[n]
  if (!q) return toast(l.length ? 'That is the first contact' : 'Nothing is logged yet')
  if (!s.qe) kept = s.en[i]
  put({ qe: { id: q.id, i } })
  setEn(i, { call: q.call, x: { ...q.x }, man: Object.keys(q.x), rstS: q.rstS, rstR: q.rstR, note: q.note ?? '' })
  focus(i, 'call')
}
export function quickEnd(i: number) { put({ qe: null }); if (kept) setEn(i, kept); kept = null; focus(i, 'call') }
function quickSave(i: number) {
  const s = get(), q = s.eng?.byId.get(s.qe!.id), e = s.en[i], x: Record<string, string> = {}
  if (!q) { quickEnd(i); return false }
  for (const f of fields(s)) { const v = clean(f, e.x[f.k] ?? ''); if (v) x[f.k] = v }
  saveEdit({ ...q, call: e.call, x, rstS: e.rstS || q.rstS, rstR: e.rstR || q.rstR, note: e.note || undefined })
  quickEnd(i); toast(`Saved ${e.call}`)
  return true
}

// ---- messages
export function msgSet(g: ModeGroup, s = get()): MsgSet { return (s.set.perOpMessages && s.set.opMessages[opName(s)]?.[g]) || s.set.messages[g] }
export const msgsFor = (i: number, s = get(), flip = false): Msg[] => { const m = msgSet(grpAt(i, s), s); return s.en[i].run !== flip ? m.run : m.sp }

function ctx(i: number, flip = false): MsgCtx {
  const s = get(), e = s.en[i], st = s.set.station, h = histMap.get(e.call), last = s.eng?.qsos.at(-1), g = grpAt(i)
  const his = e.x.grid || h?.Loc1 || '', a = gridToLL(st.grid), en = cty.c.lookup(e.call), b = isGrid(his) ? gridToLL(his) : en ? ([en.lat, en.lon] as [number, number]) : null
  const o = two(s) ? freq(1 - i, s) : freq(i, s)
  const cutS = (t: string) => (g === 'CW' ? cut(t, s.set.cw.cut) : t)
  return {
    mycall: st.call, call: e.call, lastCall: last?.call ?? '', serial: e.nr || s.eng?.nextSerial(bandAt(i, s)) || 1, prevNr: last?.nrS ?? 0, exch: cutNum(s.info?.exS ?? '', cutS), mode: g, rstS: e.rstS || RSTS[g], name: e.x.name || h?.Name || '',
    grid: st.grid, hisGrid: his, bearing: a && b ? String(Math.round(bearing(a, b))) : '', km: a && b ? String(Math.round(distance(a, b))) : '', freq: freq(i, s), otherFreq: o, leftFreq: freq(0, s), rightFreq: two(s) ? freq(1, s) : freq(0, s), otherBand: bandOf(o),
    op: opName(s), cluster: '', rover: s.info?.rover ?? '', countyLine: s.info?.countyLine?.join('/') ?? '', lastExch: last ? Object.values(last.x).join(' ') : '', passFreq: s.pass.freq ? fmtKhz(s.pass.freq) : '', wavDir: s.set.audio.wavDir, prevTime: last?.ts ?? Date.now(), ts: Date.now(),
    leadingZeros: s.set.cw.leadingZeros, cut: cutS, vary: n => { const v = s.set.varied[n - 1]; return v[Math.floor(Math.random() * v.length)] ?? '' }, fkey: n => msgsFor(i, s, flip)[n - 1]?.text ?? '',
  }
}
const cutNum = (t: string, f: (s: string) => string) => t.split(' ').map(w => (/^\d+$/.test(w) && w !== '001' ? f(w) : w)).join(' ')

interface Job { i: number; g: ModeGroup; key: number; pre: Step[]; body: Step[]; post: Step[] }
function compile(i: number, texts: string[], key = 0, flip = false): Job {
  const c = ctx(i, flip), st: Step[] = []
  texts.forEach((t, k) => { const x = expand(t, c); if (k && x.length && st.length && c.mode !== 'PH') st.push({ t: 'text', s: ' ' }); st.push(...x) })
  const e = st.findIndex(s => s.t === 'end'), a = e < 0 ? st : st.slice(0, e), z = e < 0 ? [] : st.slice(e + 1)
  return { i, g: c.mode, key, pre: a.filter(s => s.t === 'do'), body: a.filter(s => s.t !== 'do'), post: z }
}
let epoch = 0, busy = false, rep: ReturnType<typeof setTimeout> | undefined
const queue: Job[] = []

/** Send F-keys by number. The text is fixed now, even if the entry line changes while it waits. */
export function sendKeys(i: number, keys: number[], flip = false) { const m = msgsFor(i, get(), flip); return enqueue(compile(i, keys.map(k => m[k - 1]?.text ?? ''), keys.length === 1 ? keys[0] : 0, flip)) }
export const sendText = (i: number, t: string) => enqueue(compile(i, [t]))
export const sendRaw = (i: number, s: string) => enqueue({ i, g: grpAt(i), key: 0, pre: [], body: [{ t: 'text', s }], post: [] })
function enqueue(j: Job) {
  clearTimeout(rep)
  const s = get(), cur = s.sending
  if (cur && radioNr(cur.i) !== radioNr(j.i) && s.set.so === 'SO2R' && s.set.so2r.lockout === 'last') stop(false)
  queue.push(j)
  if (!busy) pump()
}
async function pump() {
  busy = true
  const ep = epoch
  while (queue.length && ep === epoch) {
    const j = queue.shift()!
    put({ sending: { i: j.i, key: j.key } })
    let ok = true
    try {
      for (const s of j.pre) if (s.t === 'do') await act(j.i, s.c, s.a)
      if (j.body.length) ok = await transmit(j)
      if (ok && ep === epoch) for (const s of j.post) { if (s.t === 'do') await act(j.i, s.c, s.a); else if (s.t !== 'end') ok = await transmit({ ...j, body: [s] }) }
    } catch (e) { fail(e); ok = false }
    if (ep === epoch) { put({ sending: null }); if (ok) sent(j) }
  }
  if (ep === epoch) busy = false
}
async function transmit(j: Job): Promise<boolean> {
  const s = get(), nr = radioNr(j.i)
  const text = j.body.map(b => (b.t === 'text' ? b.s : '')).join('')
  if (j.g === 'CW') {
    const t = text.replace(/\s+/g, ' ').trim()
    if (!t) return true
    if (s.set.cw.sidetone) au.tone(t, s.wpm[nr - 1], s.set.cw.sidetoneHz)
    pile.hush()
    const r = await rpc.cw(nr, t)
    if (r.ok && pile.ready(nr)) pile.heard(nr, t)
    if (r.why) toast(r.why, 'warn', /Settings/.test(r.why) ? { label: 'Open settings', run: () => dlg('settings', 'cw') } : undefined)
    return r.ok
  }
  if (j.g === 'DG') return digiSend(j.i, text)
  const bufs: AudioBuffer[] = [], op = opName(s)
  for (const b of j.body) {
    if (b.t === 'wav') { const a = (await au.wav(b.f)) ?? (await au.wav(b.f.replace(/^[^/]+\//, 'default/'))); if (a) bufs.push(a); else { toast(`No recording for ${b.f.split('/').at(-1)}. Hold on, record it first.`, 'warn', { label: 'Record it', run: () => dlg('messages', 'PH') }); return false } }
    else if (b.t === 'text') bufs.push(...(await letters(b.s, op)))
  }
  if (!bufs.length) return true
  const p = await rpc.ptt(nr, true, modeAt(j.i))
  if (!p.ok) { if (p.why) toast(p.why, 'warn'); return false }
  await new Promise(r => setTimeout(r, 40))
  const ok = await au.play(j.i, bufs, 'voice')
  await rpc.ptt(nr, false, '').catch(() => {})
  return ok
}
/** Spoken letters and numbers from recordings, or the Piper voice if one is set. */
async function letters(t: string, op: string) {
  const out: AudioBuffer[] = [], NAME: Record<string, string> = { '/': 'stroke', '?': 'query', '.': 'point' }
  for (const w of t.trim().split(/\s+/).filter(Boolean)) {
    const got: AudioBuffer[] = []
    for (const c of w.toUpperCase()) { const f = `letters/${NAME[c] ?? c.toLowerCase()}.wav`; const a = (await au.wav(`${op}/${f}`)) ?? (await au.wav(`default/${f}`)); if (a) got.push(a) }
    if (got.length === w.length) out.push(...got)
    else if (get().set.audio.piper) { const a = await au.wav(await rpc.tts(/\d/.test(w) && /[A-Z]/i.test(w) ? phonetic(w) : w)); if (a) out.push(a) }
    else toast('Record letters and numbers, or set up a Piper voice, to say calls', 'info', { label: 'Open voice settings', run: () => dlg('settings', 'audio/Computer voice') })
  }
  return out
}
function sent(j: Job) {
  const s = get(), e = s.en[j.i]
  if (j.key === 1 && e.run) {
    if (s.dueling && two(s)) { const o = 1 - j.i, x = get().en[o]; clearTimeout(rep); rep = setTimeout(() => { const n = get(); if (!n.dueling || n.sending) return; if (x.run && !n.en[o].call) sendKeys(o, [1]); else if (!n.en[j.i].call) sendKeys(j.i, [1]) }, s.set.so2r.dueling) }
    else if (s.cqRepeat) { clearTimeout(rep); rep = setTimeout(() => { const n = get(); if (n.cqRepeat && !n.sending && n.en[j.i].run && !n.en[j.i].call) sendKeys(j.i, [1]) }, s.set.cw.cqRepeat * 1000) }
  }
}
export function stop(all = true, radio = true) {
  epoch++; queue.length = 0; clearTimeout(rep); busy = false
  au.stopAudio(); pile.hush(); if (radio) rpc.stop().catch(() => {})
  put({ sending: null, ...(all ? { cqRepeat: false, dueling: false } : {}) })
}

/** F-key press from the keyboard or a click. */
export function fkey(i: number, n: number, flip = false) {
  const e = get().en[i], g = grpAt(i)
  if (!msgsFor(i, get(), flip)[n - 1]?.text) { toast(`F${n} is empty`, 'info', { label: 'Edit messages', run: () => dlg('messages', g) }); return }
  if (n === 1 && !flip && !e.run && !e.call) setRun(i, true)
  if (n === 1 && e.run) setEn(i, { cqFreq: { ...e.cqFreq, [bandAt(i)]: freq(i) }, exchSent: false })
  if (n === 2) setEn(i, { exchSent: true, sentCall: e.call })
  if (n === 5) setEn(i, { sentCall: e.call })
  if (n === 4 && !e.run) setEn(i, { mySent: true })
  sendKeys(i, [n], flip)
}

// ---- enter
export function nextEsm(i: number, s = get()) {
  const e = s.en[i], p = problems(i, s), c = checkNow(i, s)
  return esm({ run: e.run, call: e.call, exchOk: !p.length, exchEmpty: fields(s).every(f => !e.x[f.k] || !e.man.includes(f.k)), exchSent: e.exchSent, mySent: e.mySent, dupe: !!c?.dupe, workDupes: s.set.esm.workDupes, callChanged: !!e.sentCall && e.sentCall !== e.call, fixCall: s.set.esm.fixCall, stacked: e.stack.length > 0, spOnce: s.set.esm.spOnce })
}
export function enter(i: number): void {
  const s = get(), e = s.en[i]
  if (s.qe?.i === i) { quickSave(i); return }
  if (command(i)) return
  if (!s.set.esm.on) { if (!e.call) return; if (e.focus === 'call' && problems(i).length) return space(i); log(i); return }
  const o = nextEsm(i)
  if (o.log) {
    const j = compile(i, o.keys.map(k => msgsFor(i)[k - 1]?.text ?? ''))
    if (!log(i)) return
    enqueue(j)
    if (o.pop) popStack(i)
    else if (two() && s.set.so2r.focusOther && s.set.so === 'SO2R') focus(1 - i, 'call')
    return
  }
  if (o.keys[0] === 1) { fkey(i, 1); return }
  setEn(i, { exchSent: o.exchSent, mySent: o.mySent, ...(o.keys.includes(5) ? { sentCall: e.call } : {}) })
  if (o.keys.length) sendKeys(i, o.keys)
  if (o.focus === 'exch') { const f = fields().find(x => !e.x[x.k]) ?? problems(i)[0]?.f ?? fields()[0]; focus(i, f?.k ?? 'call') } else { focus(i, 'call'); if (e.call.includes('?')) foc.sel(i, e.call.indexOf('?'), e.call.lastIndexOf('?') + 1) }
}
/** `;` sends his call and the exchange, `'` sends TU and logs. */
export function semi(i: number) { setEn(i, { exchSent: true, sentCall: get().en[i].call }); sendKeys(i, get().en[i].run ? [5, 2] : [2]); const f = fields().find(x => !get().en[i].x[x.k]); if (f) focus(i, f.k) }
export function quote(i: number) { const j = compile(i, [msgsFor(i)[2]?.text ?? '']); if (log(i)) enqueue(j) }

export function setRun(i: number, run: boolean) { const e = get().en[i]; setEn(i, { run, exchSent: false, mySent: false, cqFreq: run ? { ...e.cqFreq, [bandAt(i)]: freq(i) } : e.cqFreq }) }

// ---- tuning
const jumped = [0, 0], before: ({ f: number; m: string } | undefined)[] = []
/** Back to where the radio was before the last jump. */
export function lastFreq(i: number) { const b = before[i]; if (!b) return toast('No earlier frequency yet'); wipe(i); qsy(i, b.f, b.m) }
export function qsy(i: number, hz: number, mode?: string) {
  if (!(hz > 0)) return
  jumped[i] = Date.now()
  if (Math.abs(freq(i) - hz) > 200) before[i] = { f: freq(i), m: radio(i).mode }
  const nr = radioNr(i), old = bandAt(i)
  settle(nr)
  rpc.freq(nr, vfoOf(i), hz).catch(fail)
  if (mode && mode !== radio(i).mode) rpc.mode(nr, mode).catch(fail)
  if (radio(i).split && get().set.tune.resetRx && bandOf(hz) !== old) rpc.split(nr, false).catch(() => {})
}
export function jump(i: number, sp: StoredSpot, split = true) {
  if (sp.busy) return qsy(i, sp.freq)
  wipe(i)
  setRun(i, false)
  qsy(i, sp.freq, !get().set.tune.spotMode && group(sp.mode) === grpAt(i) && bandOf(sp.freq) === bandAt(i) ? undefined : sp.mode)
  if (sp.qsx && split) { rpc.split(radioNr(i), true, sp.qsx).catch(() => {}); warn('split') } else if (radio(i).split) rpc.split(radioNr(i), false).catch(() => {})
  if (radio(i).ritOn) rpc.rit(radioNr(i), 0, false).catch(() => {})
  typeCall(i, sp.call)
  setEn(i, { f0: sp.freq })
  focus(i, 'call')
}
export const tol = (i: number, s = get()) => (grpAt(i, s) === 'PH' ? s.set.tune.ssbTol : s.set.tune.cwTol)
export function nearSpot(i: number, s = get()): StoredSpot | null {
  const f = freq(i, s), b = bandAt(i, s)
  let best: StoredSpot | null = null
  for (const x of s.spots.values()) if (x.band === b && !x.busy && Math.abs(x.freq - f) <= Math.min(tol(i, s), 400) && (!best || Math.abs(x.freq - f) < Math.abs(best.freq - f))) best = x
  return best
}
export function setBand(i: number, id: string) {
  const s = get(), b = bandInfo(id), g = grpAt(i)
  if (!b) return
  if (s.en[i].call) wipe(i)
  const f = lastF[radioNr(i) + vfoOf(i) + id + g] ?? (g === 'CW' ? b.lo + 25000 : g === 'DG' ? b.cw + 10000 : Math.min(b.dg + (b.hi - b.dg) / 3, b.hi))
  qsy(i, Math.round(f / 100) * 100, modeFor(g, f, modeAt(i)))
}
const lastF: Record<string, number> = {}
export function stepBand(i: number, d: 1 | -1) { const s = get(), l = (s.eng?.def.bands ?? ['160m', '80m', '40m', '20m', '15m', '10m']).filter(b => bandInfo(b)), k = l.indexOf(bandAt(i)); setBand(i, l[(k + d + l.length) % l.length]) }
/** Where each mode was last used inside its own part of a band. */
const lastIn: Record<string, number> = {}
const inKey = (i: number, b: string, m: string, s = get()) => radioNr(i, s) + vfoOf(i, s) + b + (m === 'CWR' ? 'CW' : m)
const partArgs = (s: S) => { const d = s.eng?.def; return [s.set.plan, d?.modes, d?.digi ?? (!d || d.kind === 'general' ? undefined : 'RTTY')] as const }
/** A mode picked by hand. It also goes to that mode's part of the band, unless we are there or sending. */
export function setMode(i: number, pick: string) {
  const s = get(), f = freq(i), r = radio(i), nr = radioNr(i), m = pick === 'SSB' ? modeFor('PH', f) : pick
  const to = !s.set.tune.modeGo || r.ptt || s.sending || s.tx.nr === nr ? null : modeSpot(f, m, lastIn[inKey(i, bandOf(f), m)], ...partArgs(s))
  if (to === null) return void rpc.mode(nr, m).catch(fail)
  if (s.en[i].call) wipe(i)
  setRun(i, false)
  jumped[i] = Date.now()
  before[i] = { f, m: r.mode }
  settle(nr)
  rpc.mode(nr, m, { vfo: vfoOf(i), hz: to }).catch(fail)
  if (r.split) rpc.split(nr, false).catch(() => {})
}
/** Turns it on or off, or picks it up again after a mode was set by hand. */
export function autoMode(i: number) { const on = get().set.auto.on; if (on && radio(i).auto === 'held') rpc.autoMode(radioNr(i)).catch(fail); else setCfg(s => { s.auto.on = !on }) }
export function step(i: number, d: 1 | -1, big = false) { const s = get(), t = s.set.tune, n = big ? t.pgStep : grpAt(i) === 'PH' ? t.ssbStep : t.cwStep; const base = pend[i] && Date.now() - pend[i]!.t < 600 ? pend[i]!.f : freq(i); const f = Math.round((base + d * n) / 10) * 10; pend[i] = { f, t: Date.now() }; settle(radioNr(i)); rpc.freq(radioNr(i), vfoOf(i), f).catch(fail) }
const pend: ({ f: number; t: number } | undefined)[] = []
export function setWpm(nr: number, w: number) { const v = Math.max(5, Math.min(99, Math.round(w))); put(s => { const wpm = [...s.wpm] as [number, number]; wpm[nr - 1] = v; if (s.set.so !== 'SO2R') wpm[0] = wpm[1] = v; return { wpm } }); rpc.speed(nr, v).catch(() => {}); if (nr === 1) { clearTimeout(ws); ws = setTimeout(() => setCfg(s => { s.cw.wpm = v }), 3000) } }
let ws: ReturnType<typeof setTimeout> | undefined

hooks.radio = (r, o) => {
  const s = get()
  for (let i = 0; i < (two(s) ? 2 : 1); i++) {
    if (radioNr(i, s) !== r.nr) continue
    const f = freq(i, s), e = s.en[i], b = bandOf(f), was = o ? (vfoOf(i, s) === 'A' ? o.freqA : o.freqB) : f
    if (b) lastF[r.nr + vfoOf(i, s) + b + grpAt(i, s)] = f
    if (b && partOf(f, ...partArgs(s))?.mode === (r.mode === 'CWR' ? 'CW' : r.mode)) lastIn[inKey(i, b, r.mode, s)] = f
    if (f === was) continue
    if (s.set.autoAntenna && b && bandOf(was) !== b) rpc.autoAnt(r.nr, b).catch(() => {})
    if (e.claimed && s.eng?.def.nrPerBand && e.nrBand !== b) { release(e); setEn(i, { claimed: false, nr: 0 }); if (e.call) claim(i) }
    if (Date.now() - jumped[i] < 1500) continue
    const t = Math.max(tol(i, s), 300)
    if (e.run && s.set.tune.autoRun && e.cqFreq[b] !== undefined && Math.abs(f - e.cqFreq[b]) > t) setRun(i, false)
    if (e.run && s.set.tune.autoRun && bandOf(was) !== b) setRun(i, false)
    const n = get().en[i]
    if (!n.run && n.call && n.f0 && Math.abs(f - n.f0) > t && s.set.tune.wipeOnQsy && !s.sending) { if (isCall(n.call) && s.eng && !s.eng.check(n.call, bandOf(n.f0), modeAt(i, s)).dupe && bandOf(n.f0)) rpc.spot({ call: n.call, freq: n.f0, mode: modeAt(i), comment: '', send: false }).catch(() => {}); wipe(i) }
  }
}
hooks.pass = p => toast(`${p.from} passed ${p.call || 'a station'} on ${fmtKhz(p.freq)}`, 'warn', { label: 'Go there', run: () => { const i = get().act; wipe(i); setRun(i, false); qsy(i, p.freq, p.mode); if (p.call) { typeCall(i, p.call); setEn(i, { f0: p.freq, x: { ...get().en[i].x, ...p.x } }) } } })
hooks.stack = p => { const i = get().act; setEn(i, { stack: [...get().en[i].stack.filter(c => c !== p.call), p.call] }); toast(`${p.from} stacked ${p.call}`) }
hooks.talk = t => toast(`${t.from}: ${t.text}`)
hooks.tune = t => { const i = get().set.so === 'SO2R' ? t.nr - 1 : get().act; qsy(i, t.freq) }

// ---- stack
export function pushStack(i: number, c = get().en[i].call) { if (!c) return; setEn(i, { stack: [...get().en[i].stack.filter(x => x !== c), c] }); if (get().en[i].call === c) wipe(i) }
export function popStack(i: number, at = 0) { const st = get().en[i].stack, c = st[at]; if (!c) return false; setEn(i, { stack: st.filter((_, k) => k !== at) }); typeCall(i, c); focus(i, 'call'); return true }

// ---- spots
const seen = new Map<string, { k: string; v: SpotKind }>()
export type SpotKind = 'qso' | 'mult' | 'dbl' | 'dupe' | 'no' | 'busy'
export function spotKind(p: { call: string; band: string; mode: string; busy?: boolean }, s: S = get()): SpotKind {
  if (p.busy) return 'busy'
  if (!s.eng) return 'qso'
  const id = p.call + p.band + p.mode, key = String(s.rev), h = seen.get(id)
  if (h?.k === key) return h.v
  const g = s.eng.guess(p.call, histMap.get(p.call)), c = s.eng.check(p.call, p.band, p.mode, g)
  const v: SpotKind = c.dupe ? 'dupe' : !c.ok ? 'no' : c.newMults.length > 1 ? 'dbl' : c.newMults.length ? 'mult' : 'qso'
  if (seen.size > 20000) seen.clear()
  seen.set(id, { k: key, v })
  return v
}
export function spotOk(p: StoredSpot, s = get(), now = Date.now()) {
  const f = s.set.filter, d = s.eng?.def
  if (p.busy) return true
  if (p.src === 'self') return now - p.ts < f.minutes * 60000 * 2
  if (now - p.ts > f.minutes * 60000) return false
  if (f.bands.length && !f.bands.includes(p.band)) return false
  if (f.modes.length && !f.modes.includes(group(p.mode))) return false
  if (f.contestOnly && d && !(d.bands.includes(p.band) && d.modes.includes(group(p.mode)))) return false
  if (f.hideBusted && p.bust) return false
  if (f.needTwo && p.src === 'rbn' && p.n < 2) return false
  if (!f.rbn && p.src === 'rbn') return false
  if (!f.human && p.src === 'cluster') return false
  if (f.blackCalls.includes(p.call) || f.blackSpotters.includes(p.by)) return false
  if (f.dxPrefixOut.length && f.dxPrefixOut.includes(cty.c.lookup(p.call)?.p ?? '-')) return false
  if (f.spotterPrefix.length && !f.spotterPrefix.some(x => p.by.startsWith(x))) return false
  if (f.spotterCont.length && !f.spotterCont.includes(cty.c.lookup(p.by.replace(/-.*$/, ''))?.cont ?? '')) return false
  if (f.onlyHistory && !histMap.has(p.call)) return false
  if (!f.showDupes && spotKind(p, s) === 'dupe') return false
  return true
}
export function nextSpot(i: number, d: 1 | -1, mult = false, any = false) {
  const s = get(), f = freq(i, s), b = bandAt(i, s), now = Date.now()
  const l = [...s.spots.values()].filter(p => (any || p.band === b) && !p.busy && spotOk(p, s, now) && (k => (mult ? k === 'mult' || k === 'dbl' : k !== 'dupe' && k !== 'no'))(spotKind(p, s))).sort((x, y) => x.freq - y.freq)
  const n = d > 0 ? l.find(p => p.freq > f + 30) : l.findLast(p => p.freq < f - 30)
  if (n) jump(i, n); else toast(mult ? `No more mults ${d > 0 ? 'above' : 'below'} on ${b}` : `No more spots ${d > 0 ? 'above' : 'below'} on ${b}`)
}
/** Needed spots, best first when asked for in list order. */
export const needed = (s = get()) => { const now = Date.now(); return [...s.spots.values()].filter(p => !p.busy && spotOk(p, s, now) && ['qso', 'mult', 'dbl'].includes(spotKind(p, s))) }
let shown: string[] = [], at = -1
/** The Needed panel tells us its order so the keys step through the same list. */
export const needList = (ids: string[]) => { shown = ids }
export function stepNeeded(i: number, d: 1 | -1 | 0) {
  const s = get(), l = shown.filter(x => s.spots.has(x)), cur = nearSpot(i), k = cur ? l.indexOf(cur.id) : -1
  if (!l.length) return toast('Nothing needed is spotted. Open the Needed panel.')
  at = d === 0 ? 0 : k >= 0 ? k + d : d > 0 ? 0 : l.length - 1
  const p = s.spots.get(l[(at + l.length) % l.length])
  if (p) jump(i, p)
}
/** Puts the best looking call from the check lists in the call box. */
export function yank(i: number) { const s = get(), c = s.en[i].call; if (c.length < 2) return; for (const x of [logIx, scpIx]) { const h = [...x.partial(c, 5), ...x.near(c, 5)].find(y => y !== c); if (h) { typeCall(i, h); focus(i, 'call'); return } } toast('No call looks close') }
/** Swaps what the two radios, or the two VFOs, are doing. */
export function swapAll(i: number) {
  if (get().set.so !== 'SO2R') { rpc.swapVfo(radioNr(i)).catch(fail); return }
  const a = { f: freq(0), m: radio(0).mode }, b = { f: freq(1), m: radio(1).mode }
  qsy(0, b.f, b.m); qsy(1, a.f, a.m)
}
export function toBeacon(i: number) { const b = beaconsNow().find(x => bandOf(x.khz * 1000) === bandAt(i)); if (!b) return toast('Beacons are on 20, 17, 15, 12 and 10 m'); wipe(i); qsy(i, b.khz * 1000, 'CW'); toast(`${b.call} is on now`) }
export function nextGrid(i: number) { const s = get(), e = s.en[i], h = histMap.get(e.call), l = [h?.Loc1, h?.Loc2, ...(s.eng?.byCall.get(e.call) ?? []).map(q => q.x.grid)].filter((g, k, a): g is string => !!g && a.indexOf(g) === k); if (!l.length) return toast('No other grid is known for this call'); typeField(i, 'grid', l[(l.indexOf(e.x.grid ?? '') + 1) % l.length]) }
export const web = (u: string) => window.open(u, '_blank', 'noopener')
export const LOOK: [string, (c: string) => string][] = [['QRZ.com', c => `https://www.qrz.com/db/${c}`], ['HamQTH', c => `https://www.hamqth.com/${c}`], ['Google', c => `https://www.google.com/search?q=${c}+amateur+radio`], ['Skimmer spots', c => `https://www.reversebeacon.net/main.php?rows=100&hours=24&spotted_call=${c}`]]
/** Cluster questions about one call. */
export const ASK: [string, (c: string) => string][] = [['Last 10 spots', c => `SH/DX 10 ${c}`], ['Station info', c => `SH/STA ${c}`], ['QSL info', c => `SH/QSL ${c}`], ['Sunrise there', c => `SH/SUN ${c}`]]
export const askNode = (t: string) => rpc.clusterSend(t).then(ok => { if (ok) toast('Asked, see the Cluster panel'); else toast('Not connected to a cluster', 'warn') }).catch(fail)

/** Fills {mode}, {exch} and exchange field names in a spot comment. */
export const spotNote = (t: string, mode: string, x: Record<string, string>) => t.replace(/\{(\w+)\}/g, (_, k: string) => (/^mode$/i.test(k) ? mode : /^exch$/i.test(k) ? Object.values(x).join(' ') : Object.entries(x).find(([a]) => a.toLowerCase() === k.toLowerCase())?.[1] ?? '')).replace(/\s+/g, ' ').trim()
export function spotIt(i: number, comment = get().set.spotComment) {
  const s = get(), e = s.en[i], q = s.eng?.qsos.at(-1), c = e.call || q?.call
  if (!c) return
  rpc.spot({ call: c, freq: e.call ? freq(i) : q!.rx, mode: e.call ? modeAt(i) : q!.mode, comment: spotNote(comment, e.call ? modeAt(i) : q!.mode, e.call ? e.x : q!.x), send: true }).then(ok => toast(ok ? `Spotted ${c}` : 'Not connected to a cluster, so the spot stayed here', ok ? 'info' : 'warn')).catch(fail)
}
export function turnTo(i: number, call: string) { const a = gridToLL(get().set.station.grid), e = cty.c.lookup(call), g = histMap.get(call)?.Loc1, b = g && isGrid(g) ? gridToLL(g) : e ? ([e.lat, e.lon] as [number, number]) : null; if (!a) return toast('Put your grid in Settings, Station first'); if (!b) return; const n = Math.round(bearing(a, b)); rpc.turn(n, bandAt(i)).then(ok => toast(ok ? `Turning to ${n}` : 'No rotor is set up for this band', ok ? 'info' : 'warn')).catch(fail) }
export function turn(i: number, long = false) {
  const e = get().en[i], c = ctx(i), n = /^\d{1,3}$/.test(e.call) ? +e.call : c.bearing ? (+c.bearing + (long ? 180 : 0)) % 360 : null
  if (n === null) return toast('Type a call or a heading first')
  if (/^\d{1,3}$/.test(e.call)) wipe(i)
  rpc.turn(n, bandAt(i)).then(ok => toast(ok ? `Turning to ${n}` : 'No rotor is set up for this band', ok ? 'info' : 'warn')).catch(fail)
}

// ---- words typed in the call box
const MODES = ['CW', 'CWR', 'USB', 'LSB', 'SSB', 'AM', 'FM', 'SSTV', 'RTTY', 'RTTYR', 'PSK31', 'PSK63', 'PSK125', 'PSK', 'DIGITAL', 'JTTY', 'FT8', 'FT4', 'MFSK16', 'JT65']
export function command(i: number, split = false): boolean {
  const s = get(), t = s.en[i].call
  if (!t || (isCall(t) && !MODES.includes(t))) return false
  const done = () => { wipe(i, true); return true }
  if (MODES.includes(t)) { const m = t === 'PSK' ? 'PSK31' : t; wipe(i, true); setMode(i, m); return true }
  const o = t.startsWith('/') && /^\/[+-]?[\d.,]+$/.test(t), f = parseFreq(o ? t.slice(1) : t, freq(i))
  if (f) { wipe(i, true); if (o) rpc.freq(radioNr(i), vfoOf(i) === 'A' ? 'B' : 'A', f).catch(fail); else if (split) rpc.split(radioNr(i), true, f).catch(fail); else { setRun(i, false); qsy(i, f) } return true }
  const [, w, a = ''] = t.match(/^([A-Z]+)[:=]?(.*)$/) ?? []
  switch (w) {
    case 'WIPELOG': done(); dlg('wipelog'); return true
    case 'OPON': case 'OP': done(); if (a) { setCfg(x => { x.op = a }); toast(`Operator is ${a}`) } else dlg('operator'); return true
    case 'VERSION': toast(`HamDesk ${s.version}, country file ${s.ctyVer}, ${s.scp} calls in the check list`); return done()
    case 'ROVERQTH': done(); if (a) rpc.updateLog({ rover: a, countyLine: [] }); else dlg('rover'); return true
    case 'COUNTYLINE': done(); if (a) rpc.updateLog({ countyLine: a.split('/').filter(Boolean) }); else dlg('rover'); return true
    case 'BONUS': done(); if (/^\d+$/.test(a)) { rpc.updateLog({ opts: { ...s.info?.opts, bonus: +a } }); toast(`Bonus points set to ${a}`) } return true
    case 'TOUR': done(); rpc.updateLog({ opts: { ...s.info?.opts, tour: +a || 0 } }); toast(+a ? `Dupes reset every ${a} minutes` : 'Tours are off'); return true
    case 'BEACONS': beacons(i); return done()
    case 'SH': case 'SHOW': case 'SET': case 'DX': if (/^(SH|SHOW|SET|DX)\//.test(t)) { askNode(t.replace(/^(SH\/\w+)\/(.+)$/, '$1 $2')); return done() } return false
  }
  return false
}
const BEAC = ['4U1UN', 'VE8AT', 'W6WX', 'KH6RS', 'ZL6B', 'VK6RBP', 'JA2IGY', 'RR9O', 'VR2B', '4S7B', 'ZS6DN', '5Z4B', '4X6TU', 'OH2B', 'CS3B', 'LU4AA', 'OA4B', 'YV5B']
/** NCDXF beacons: who is on right now for each band. */
export function beaconsNow(now = Date.now()) { const slotN = Math.floor((now / 1000 % 180) / 10); return [14100, 18110, 21150, 24930, 28200].map((k, b) => ({ khz: k, call: BEAC[(slotN - b + 18) % 18] })) }
function beacons(i: number) { const b = beaconsNow(); toast('Beacons now: ' + b.map(x => `${x.khz} ${x.call}`).join(', ')); void i }

// ---- macro actions
let ttsP: number[] = []
/** Goes round the last few logs, or to a contest by name. */
function swapLog(name: string, n: number) {
  const s = get(), l = s.logs, w = name.trim().toUpperCase()
  const to = w ? l.find(x => x.contest.toUpperCase() === w || x.name.toUpperCase().includes(w)) : (() => { const a = l.slice(0, n), k = a.findIndex(x => x.id === s.info?.id); return a[(k + 1) % a.length] })()
  if (!to) return toast(`No log for ${name}`, 'warn')
  rpc.openLog(to.id).then(() => toast(`Now in ${to.name}`)).catch(fail)
}
async function act(i: number, c: string, a: string): Promise<void> {
  const nr = radioNr(i), s = get()
  const cat = c.match(/^CAT([AB]?)([12]?)(HEX|ASC)$/)
  // CAT1 always, CATA1 only if that radio has focus, CATI1 only if it does not
  const own = c.match(/^CAT([AI])(CT|[12])(HEX|ASC)$/)
  if (own) { const to = own[2] === 'CT' ? nr : +own[2]; if ((to === nr) === (own[1] === 'A')) await rpc.cat(to, own[3] === 'HEX' ? 'hex' : 'asc', a); return }
  if (cat) { await rpc.cat(cat[2] ? +cat[2] : nr, cat[3] === 'HEX' ? 'hex' : 'asc', a); return }
  const af = c.match(/^(IN)?ACTIVEAUDIO(TOGGLE|ON|OFF)$/)
  if (af) { const to = af[1] ? (two() ? radioNr(1 - i) : nr) : nr, q = await rpc.hush(to, af[2] === 'TOGGLE' ? undefined : af[2] === 'OFF'); put(x => ({ hush: { ...x.hush, [to]: q } })); return }
  const sw = c.match(/^SWAPCONTESTS(\d?)$/)
  if (sw) { swapLog(a, +sw[1] || 2); return }
  if (/^H[0-9A-F]+$/.test(c)) return
  switch (c) {
    case 'LOG': case 'LOGTHENPOP': case 'LOGTHENNEXT': if (log(i)) { if (c === 'LOGTHENPOP') popStack(i); if (c === 'LOGTHENNEXT') nextSpot(i, 1) } break
    case 'FORCELOG': log(i, { force: true }); break
    case 'FORCELOGNOTE': log(i, { force: true }); dlg('note', get().eng?.qsos.at(-1)?.id); break
    case 'WIPE': if (s.en[i].call || Object.keys(s.en[i].x).length) wipe(i); else unwipe(i); break
    case 'RUN': setRun(i, true); break
    case 'S&P': setRun(i, false); break
    case 'CTRLHOME': focus(i, 'call'); break
    case 'SPACE': space(i); break
    case 'EXCHSENT': setEn(i, { exchSent: true, sentCall: s.en[i].call }); break
    case 'SPOTME': if (await rpc.spot({ call: s.set.station.call, freq: freq(i), mode: modeAt(i), comment: s.set.spotComment, send: true })) toast('Spotted yourself'); break
    case 'STEREOON': put({ stereo: true }); break
    case 'STEREOOFF': put({ stereo: false }); break
    case 'TURNROTOR': turn(i); break
    case 'LONGPATH': turn(i, true); break
    case 'STOPROTOR': await rpc.stopRotor(); break
    case 'CLEARRIT': await rpc.rit(nr, 0, false); break
    case 'FREQUP': step(i, 1); break
    case 'FREQDN': step(i, -1); break
    case 'PGUP': setWpm(nr, s.wpm[nr - 1] + s.set.cw.step); break
    case 'PGDN': setWpm(nr, s.wpm[nr - 1] - s.set.cw.step); break
    case 'STACKANOTHER': pushStack(i); break
    case 'SOCALLSTACK': popStack(i); break
    case 'CLRSTACK': case 'DELALL': setEn(i, { stack: [] }); break
    case 'DELTOP': case 'DELSEL': setEn(i, { stack: s.en[i].stack.slice(1) }); break
    case 'GRAB': popStack(i); break
    case 'JUMPRX': if (two()) focus(1 - i, 'call'); break
    case 'JUMPRXTX': if (two()) { focus(1 - i, 'call'); sendKeys(1 - i, [1]) } break
    case 'CONDJUMP': if (two() && !s.en[i].call) focus(1 - i, 'call'); break
    case 'QSYCQ': case 'SCQ': backToCq(i); break
    case 'STOPTX': stop(); break
    case 'POPNEXTNEEDEDQ': nextSpot(i, 1); break
    case 'POPPREVNEEDEDQ': nextSpot(i, -1); break
    case 'CLRRX': put(x => ({ digi: x.digi.map((d, k) => (k === i ? '' : d)) as [string, string] })); break
    case 'DIGQTCR': case 'DIGQTCS': dlg('qtc'); break
    case 'QTC': dlg('qtc'); break
    case 'WAIT': await new Promise(r => setTimeout(r, Math.min(10000, +a || 0))); break
    case 'FILE': { const t = await rpc.textFile(a); if (t) enqueue(compile(i, [t])); else toast(`There is no text file called ${a}`, 'warn'); break }
    case 'TTSPARMS': ttsP = a.split(/[,\s]+/).map(Number).filter(n => n > 0).slice(0, 3); break
    case 'ANTRX1TOGGLE': case 'ANTRX2TOGGLE': case 'ANTRX3TOGGLE': case 'ANTRX4TOGGLE': await rpc.antenna(nr, +c[5]); break
    case 'AUXANTSEL': await rpc.antenna(nr, +a || 1); break
    case 'OTRSP': case 'OTRSPOTHER': await rpc.otrsp(a); break
    case 'CATDELAY': await new Promise(r => setTimeout(r, Math.min(20, +a || 0) * 50)); break
    case 'MESSAGE': await rpc.talk(a); break
    case 'PASS': case 'PASSMSG': await rpc.passTo(a, freq(i), modeAt(i), s.en[i].call, s.en[i].x); break
    case 'CTRLF': sendKeys(1 - i, [+a || 1]); break
    case 'SETWAVDIR': await setCfg(x => { x.audio.wavDir = a }); break
    case 'COMMENT': if (s.en[i].call) setEn(i, { note: a }); else { const q = s.eng?.qsos.at(-1); if (q) saveEdit({ ...q, note: a }) } break
    case 'TELNET': if (!(await rpc.clusterSend(a))) toast('Not connected to a cluster', 'warn'); break
    case 'TTS': { const b = await au.wav(await rpc.tts(a, ...ttsP)); if (b) { await rpc.ptt(nr, true, modeAt(i)); await au.play(i, [b], 'voice'); await rpc.ptt(nr, false, '') } break }
    case 'SPLITNR': case 'SPACENR': { const b = await letters(splitNr(String(s.en[i].nr || 1)), opName()); if (b.length) { await rpc.ptt(nr, true, modeAt(i)); await au.play(i, b, 'voice'); await rpc.ptt(nr, false, '') } break }
    case 'ICAO': case 'ALTICAO': case 'SPACECALL': { const b = await letters(s.en[i].call, opName()); if (b.length) { await rpc.ptt(nr, true, modeAt(i)); await au.play(i, b, 'voice'); await rpc.ptt(nr, false, '') } break }
  }
}
export function backToCq(i: number) { const e = get().en[i], f = e.cqFreq[bandAt(i)] ?? Object.values(e.cqFreq).at(-1); if (!f) return toast('No CQ frequency yet. Press F1 to start one.'); if (e.call) wipe(i); qsy(i, f); setRun(i, true) }
export function lookupBy(text: string) { return reverseLookup([...histMap.entries()].map(([call, f]) => ({ call, f })), text) }
export const whereIs = (call: string) => side(call, cty.c, get().eng?.def.wae)

/** Tell the server who has focus so the audio box, UDP and other stations follow. */
export function follow() {
  let last = ''
  useS.subscribe(s => {
    const u = { focus: radioNr(s.act, s), active: s.sending ? radioNr(s.sending.i, s) : radioNr(s.act, s), run: [s.en[0].run, s.en[1].run], caption: s.sending?.key ? `F${s.sending.key}` : '', stereo: s.stereo, op: s.set.op, busy: s.recording ? 'A recording is running' : s.cqRepeat ? 'CQ repeats by itself' : s.en.some(e => e.call || e.note) ? 'There is a call in the entry line' : s.dlg && s.dlg.k !== 'settings' ? 'A window is open in HamDesk' : '' }
    const k = JSON.stringify(u)
    if (k !== last && s.up) { last = k; rpc.ui(u).catch(() => {}) }
  })
}
/** Tells the server that someone is at it, so it does not restart for an update right now. */
export function present() {
  let last = 0
  const here = (ms: number) => { const now = Date.now(); if (now - last < ms || !get().up) return; last = now; rpc.here().catch(() => {}) }
  for (const k of ['keydown', 'pointerdown', 'wheel']) addEventListener(k, () => here(get().update.soon ? 0 : 5000), { capture: true, passive: true })
  // moving over to the Not now button should not take the message away
  addEventListener('pointermove', () => { if (!get().update.soon) here(15000) }, { passive: true })
}
hooks.hush = () => stop(false, false)
hooks.foot = d => { const f = get().set.footswitch, i = get().set.so === 'SO2R' ? f.radio - 1 : get().act; if (f.action === 'ptt') { if (d) stop(false); rpc.ptt(radioNr(i), d, modeAt(i)); return } if (!d) return; if (f.action === 'enter') enter(i); else if (f.action === 'swap') { if (two()) focus(1 - get().act) } else if (f.action === 'typing') focus(i, 'call'); else if (f.action === 'esc') stop(); else if (/^f\d+$/.test(f.action)) fkey(i, +f.action[1]) }
