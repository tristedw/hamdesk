import { bandAt, freq, get, modeAt, useS, type S } from './store.ts'
import * as L from './logic.ts'

const ABC: Record<string, string> = { A: 'alpha', B: 'bravo', C: 'charlie', D: 'delta', E: 'echo', F: 'foxtrot', G: 'golf', H: 'hotel', I: 'india', J: 'juliett', K: 'kilo', L: 'lima', M: 'mike', N: 'november', O: 'oscar', P: 'papa', Q: 'quebec', R: 'romeo', S: 'sierra', T: 'tango', U: 'uniform', V: 'victor', W: 'whiskey', X: 'x-ray', Y: 'yankee', Z: 'zulu', '/': 'stroke' }
export const spell = (call: string, phonetic: boolean) => [...call.toUpperCase()].map(c => (phonetic || c === '/' ? ABC[c] ?? c : c)).join(' ')
/** 14025.5 kHz as "14 0 25 point 5", the way it is read out on the air. */
export function sayFreq(hz: number) { const k = Math.floor(hz / 1000), t = Math.round((hz % 1000) / 100) % 10, r = String(k % 1000).padStart(3, '0'), low = r[0] === '0' ? `0 ${r[1] === '0' ? `0 ${r[2]}` : r.slice(1)}` : r; return `${k >= 1000 ? Math.floor(k / 1000) + ' ' : ''}${k >= 1000 ? low : k}${t ? ` point ${t}` : ''}` }

export const voices = () => (typeof speechSynthesis === 'undefined' ? [] : speechSynthesis.getVoices())
export function speak(text: string, now = false) {
  if (typeof speechSynthesis === 'undefined' || !text) return
  const a = get().set.access, u = new SpeechSynthesisUtterance(text), v = voices().find(x => x.voiceURI === a.voice)
  if (v) u.voice = v
  u.rate = a.rate; u.volume = a.vol
  if (now) speechSynthesis.cancel()
  speechSynthesis.speak(u)
}
function flash(kind: string) { const d = document.body; d.dataset.flash = kind; clearTimeout(off); off = setTimeout(() => { delete d.dataset.flash }, 900) }
let off: ReturnType<typeof setTimeout> | undefined

const one = (n: string) => n.toLowerCase().replace(/ies$/, 'y').replace(/(x|ss)es$|s$/, '$1')
function verdict(s: S) {
  const i = s.act, e = s.en[i], c = L.checkNow(i, s)
  if (!c || e.call.length < 3) return null
  return c.dupe ? { k: 'dupe', t: 'dupe' } : c.newMults.length ? { k: c.newMults.length > 1 ? 'dbl' : 'mult', t: 'new ' + c.newMults.map(m => `${one(m.name)} ${m.value}`).join(' and ') } : { k: '', t: '' }
}
/** Speaks and flashes what the screen shows. Runs for as long as the app does. */
export function listenIn() {
  let tc: ReturnType<typeof setTimeout> | undefined, tf: typeof tc, said = '', f0 = freq(get().act), count = get().eng?.qsos.length ?? 0, log = get().info?.id
  return useS.subscribe((s, p) => {
    const a = s.set.access
    if (!a.speak && !a.flash) return
    if (s.en !== p.en || s.act !== p.act) {
      clearTimeout(tc)
      tc = setTimeout(() => { const n = get(), v = verdict(n), k = v?.k ? n.en[n.act].call + v.k : ''; if (k && k !== said && v) { if (n.set.access.flash) flash(v.k); if (n.set.access.speak && n.set.access.check) speak(v.t, true) } said = k }, 350)
    }
    const n = s.eng?.qsos.length ?? 0
    if (s.info?.id !== log) { log = s.info?.id; count = n } else if (n !== count) { if (n === count + 1 && a.speak && a.logged) { const q = s.eng!.qsos.at(-1)!; speak(`logged ${spell(q.call, a.phonetic)}`) } count = n }
    if (a.speak && a.freq && s.radios !== p.radios) { const f = freq(s.act, s); if (f !== f0) { f0 = f; clearTimeout(tf); tf = setTimeout(() => { const x = get(); speak(`${sayFreq(freq(x.act, x))} ${modeAt(x.act, x)}`, true) }, 900) } }
    if (a.speak && a.notes && s.toasts !== p.toasts) { const t = s.toasts.at(-1); if (t && !p.toasts.some(x => x.id === t.id)) speak(t.text) }
  })
}
/** Everything about where you are, on one key. */
export function whereAmI() { const s = get(), i = s.act, e = s.eng, v = verdict(s); speak([sayFreq(freq(i, s)), modeAt(i, s), bandAt(i, s).replace('cm', ' centimeters').replace(/m$/, ' meters'), s.en[i].run ? 'run' : 'search and pounce', s.en[i].call && spell(s.en[i].call, s.set.access.phonetic), v?.t, e && `${e.qsos.length} contacts, ${Math.round(e.score_())} points`].filter(Boolean).join(', '), true) }
