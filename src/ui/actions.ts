import { power } from './power.tsx'
import { get, dlg, put, two, setCfg, toast, fail, radioNr, bandAt, freq, modeAt, setEn, radio, vfoOf } from './store.ts'
import * as pile from './pileup.ts'
import * as L from './logic.ts'
import * as au from './audio.ts'
import { rpc } from './rpc.ts'
import { SCREENS, panels } from './layout.ts'
import { whereAmI } from './say.ts'
import { seek } from './seek.ts'
import * as noise from './noise.ts'
import { PaddleKeys } from '../core/station.ts'

export interface Action { id: string; label: string; group: string; keys?: string[]; entry?: boolean; run: () => void; words?: string }
const i = () => get().act, o = () => (two() ? 1 - get().act : get().act), nr = () => radioNr(i())
const A: Action[] = []
const add = (group: string, id: string, label: string, keys: string, run: () => void, x: Partial<Action> = {}) => A.push({ group, id, label, keys: keys ? keys.split(' ') : [], run, ...x })

// sending
for (let n = 1; n <= 12; n++) {
  add('Send', `f${n}`, `Send F${n}`, `F${n} F${n + 12}`, () => L.fkey(i(), n))
  add('Send', `sf${n}`, `Send F${n} from the other set (Run or S&P)`, `Shift+F${n}`, () => L.fkey(i(), n, true))
  add('Send', `cf${n}`, `Send F${n} on the other radio`, `Ctrl+F${n}`, () => L.fkey(o(), n))
  add('Voice', `rec${n}`, `Record the F${n} voice message`, `Ctrl+Shift+F${n}`, () => record(n))
}
add('Send', 'enter', 'Enter: log, or do the next step', 'Enter', () => L.enter(i()), { entry: true })
add('Send', 'stop', 'Stop sending', 'Escape', () => { const s = get(); if (s.dlg) return dlg(null); if (s.qe) return L.quickEnd(s.qe.i); if (!s.sending && !s.cqRepeat && !s.dueling && !s.tx.nr) setEn(i(), { exchSent: false, mySent: false }); L.stop() })
add('Send', 'semi', 'Send his call and the exchange', '; Insert', () => L.semi(i()), { entry: true })
add('Send', 'quote', 'Send TU and log', "' NumpadAdd", () => L.quote(i()), { entry: true })
add('Send', 'resend', 'Send his call again', '=', () => L.fkey(i(), 5), { entry: true })
add('Send', 'repeat', 'Repeat CQ on and off', 'Alt+R', () => { const on = !get().cqRepeat; put({ cqRepeat: on, dueling: false }); if (on && !get().sending) L.fkey(i(), 1) })
add('Send', 'repeattime', 'Set the time between CQs', 'Ctrl+R', () => dlg('repeat'))
add('Send', 'duel', 'Dueling CQs on both radios', 'Ctrl+B', () => { if (!two()) return toast('Dueling CQs need two radios or two VFOs'); const on = !get().dueling; put({ dueling: on, cqRepeat: false }); if (on) { L.setRun(0, true); L.setRun(1, true); L.sendKeys(i(), [1]) } })
add('Send', 'keyboard', 'Send from the keyboard', 'Ctrl+K', () => panels.open('keyboard'))
add('Send', 'tune', 'Tune carrier on and off', 'Ctrl+T', () => { const on = !get().tuneOn; put({ tuneOn: on }); rpc.tuneCw(nr(), on).catch(e => { put({ tuneOn: false }); fail(e) }) })
add('Send', 'faster', 'CW speed up', 'PageUp', () => L.setWpm(nr(), get().wpm[nr() - 1] + get().set.cw.step))
add('Send', 'slower', 'CW speed down', 'PageDown', () => L.setWpm(nr(), get().wpm[nr() - 1] - get().set.cw.step))
add('Send', 'faster2', 'CW speed up, small step', 'Shift+PageUp', () => L.setWpm(nr(), get().wpm[nr() - 1] + get().set.cw.step2))
add('Send', 'slower2', 'CW speed down, small step', 'Shift+PageDown', () => L.setWpm(nr(), get().wpm[nr() - 1] - get().set.cw.step2))
add('Send', 'fastero', 'CW speed up on the other radio', 'Alt+PageUp', () => L.setWpm(radioNr(o()), get().wpm[radioNr(o()) - 1] + get().set.cw.step))
add('Send', 'slowero', 'CW speed down on the other radio', 'Alt+PageDown', () => L.setWpm(radioNr(o()), get().wpm[radioNr(o()) - 1] - get().set.cw.step))
add('Send', 'esm', 'Enter sends messages (ESM) on and off', 'Ctrl+M', () => { const on = !get().set.esm.on; setCfg(s => { s.esm.on = on }); toast(on ? 'Enter now sends the next message' : 'Enter only logs') })
add('Send', 'messages', 'Edit messages', 'Alt+K', () => dlg('messages'))
add('Send', 'cut', 'Cut numbers on and off', 'Ctrl+G', () => { const c = get().set.cw.cut; const n = c === 'none' ? (cutWas || 'TN') as typeof c : 'none'; if (c !== 'none') cutWas = c; setCfg(s => { s.cw.cut = n }); toast(n === 'none' ? 'Numbers go out in full' : 'Numbers go out short') })
add('Send', 'txrx', 'Transmit on and off', 'Alt+T', () => { const s = get(); if (s.tx.nr) L.stop(); else rpc.ptt(nr(), true, modeAt(i())).catch(fail) })
// logging
add('Log', 'space', 'Next box', 'Space', () => L.space(i()), { entry: true })
add('Log', 'tab', 'Next box, all of them', 'Tab', () => L.tab(i(), false), { entry: true })
add('Log', 'tabback', 'Previous box', 'Shift+Tab', () => L.tab(i(), true), { entry: true })
add('Log', 'logonly', 'Log without sending', 'Alt+Enter', () => L.log(i()), { entry: true })
add('Log', 'force', 'Log it even if something is missing', 'Ctrl+Alt+Enter', () => { if (L.log(i(), { force: true })) dlg('note', get().eng?.qsos.at(-1)?.id) }, { entry: true })
add('Log', 'splitenter', 'Set the transmit frequency typed', 'Ctrl+Enter', () => { L.command(i(), true) }, { entry: true })
add('Log', 'wipe', 'Clear the entry line', 'Ctrl+W Alt+W', () => { const e = get().en[i()]; if (e.call || Object.keys(e.x).length) L.wipe(i()); else L.unwipe(i()) })
add('Log', 'editlast', 'Edit the last contact', 'Ctrl+Y', () => { const q = get().eng?.qsos.at(-1); if (q) dlg('edit', q.id) })
add('Log', 'dellast', 'Delete the last contact', 'Ctrl+D', () => { const q = get().eng?.qsos.at(-1); if (q) dlg('delete', q.id) })
add('Log', 'note', 'Add a note to this or the last contact', 'Ctrl+N', () => dlg('note', get().en[i()].call ? undefined : get().eng?.qsos.at(-1)?.id))
add('Log', 'find', 'Find in the log', 'Ctrl+F', () => { panels.open('log'); setTimeout(() => window.dispatchEvent(new Event('find-log')), 60) })
add('Log', 'nrup', 'Add one to the received number', 'Ctrl+U', () => { const e = get().en[i()]; if (/^\d+$/.test(e.x.nr ?? '')) L.typeField(i(), 'nr', String(+e.x.nr + 1)) })
add('Log', 'quick', 'Quick edit: step back through contacts in the entry line', 'Ctrl+Q', () => L.quickEdit(get().qe?.i ?? i(), -1))
add('Log', 'quickf', 'Quick edit: step forward', 'Ctrl+A', () => L.quickEdit(get().qe?.i ?? i(), 1), { entry: true })
add('Log', 'yankcall', 'Take the closest call from the check lists', 'Alt+Y', () => L.yank(i()))
add('Log', 'part', 'Select the next part of the call', 'Shift+Space', () => { const c = get().en[i()].call, p = [...c.matchAll(/\d+|[^\d]+/g)].map(m => [m.index, m.index + m[0].length] as const); if (!p.length) return; const [a, z] = L.foc.at(i()), k = p.findIndex(x => x[0] === a && x[1] === z); const n = p[(k + 1) % p.length]; L.foc.sel(i(), n[0], n[1]) }, { entry: true })
add('Log', 'grid2', 'Next known grid for this call', 'Alt+-', () => L.nextGrid(i()))
add('Log', 'histfind', 'Search call history and earlier contacts', 'Alt+=', () => dlg('find'))
add('Log', 'times', 'Change the time of the whole log', '', () => dlg('shift'))
add('Log', 'offtimes', 'Time off and notes', '', () => dlg('gaps'))
add('Log', 'yank', 'Copy the exchange from an earlier contact', 'Alt+Shift+Y', () => { const e = get().en[i()], q = get().eng?.byCall.get(e.call)?.at(-1); if (q) setEn(i(), { x: { ...q.x, ...(q.x.nr ? { nr: '' } : {}) } }) })
add('Log', 'op', 'Change operator', 'Ctrl+O', () => dlg('operator'))
add('Log', 'rover', 'Change my rover location or county line', 'Ctrl+H', () => dlg('rover'))
add('Log', 'qtc', 'Send or receive QTCs', 'Ctrl+Z', () => dlg('qtc'))
add('Log', 'newlog', 'Start a new log', 'Ctrl+Shift+N', () => dlg('newlog'))
add('Log', 'logs', 'Open another log', 'Ctrl+Shift+O', () => dlg('logs'))
add('Log', 'contest', 'Edit this contest entry (category, exchange, soapbox)', '', () => dlg('newlog', 'edit'))
add('Log', 'export', 'Export the log (Cabrillo, ADIF and more)', 'Ctrl+Shift+E', () => dlg('export'), { words: 'cabrillo adif edi generate' })
add('Log', 'import', 'Import (another logger, ADIF, call history, contest files)', '', () => dlg('import'), { words: 'database s3db udc sec mc' })
add('Log', 'rescore', 'Rescore the log', '', () => { get().eng?.rescore(); put(s => ({ rev: s.rev + 1 })); toast('Rescored') })
add('Log', 'backup', 'Back up now', '', () => { rpc.backup().then(f => toast(`Backed up to ${f}`)).catch(fail) })
add('Log', 'recover', 'Bring back missing contacts from the journal', '', () => { rpc.recover(0).then(n => toast(n ? `${n} contacts brought back` : 'Nothing was missing')).catch(fail) })
add('Log', 'goals', 'Set hourly goals', '', () => dlg('goals'))
// tuning
add('Tune', 'runsp', 'Switch between Run and S&P', 'Alt+U', () => L.setRun(i(), !get().en[i()].run))
add('Tune', 'cqfreq', 'Back to my CQ frequency', 'Alt+Q', () => L.backToCq(i()))
add('Tune', 'cqfreqo', 'Other radio back to its CQ frequency', 'Alt+Shift+Q', () => L.backToCq(o()))
add('Tune', 'lastfreq', 'Back to the frequency before', 'Alt+F8', () => L.lastFreq(i()))
add('Tune', 'beacon', 'Tune to the beacon for this band', '', () => L.toBeacon(i()), { words: 'ncdxf' })
add('Tune', 'autorun', 'Automatic change between Run and S&P on and off', 'Alt+F11', () => { const on = !get().set.tune.autoRun; setCfg(s => { s.tune.autoRun = on }); toast(on ? 'Tuning off your frequency goes to S&P' : 'Run and S&P stay as you set them') })
add('Tune', 'nextspot', 'Next spot up the band', 'Ctrl+ArrowUp', () => L.nextSpot(i(), 1))
add('Tune', 'prevspot', 'Next spot down the band', 'Ctrl+ArrowDown', () => L.nextSpot(i(), -1))
add('Tune', 'nextmult', 'Next new mult up the band', 'Ctrl+Alt+ArrowUp', () => L.nextSpot(i(), 1, true))
add('Tune', 'prevmult', 'Next new mult down the band', 'Ctrl+Alt+ArrowDown', () => L.nextSpot(i(), -1, true))
add('Tune', 'nextspoto', 'Next spot up on the other radio', 'Ctrl+Shift+ArrowUp', () => L.nextSpot(o(), 1))
add('Tune', 'prevspoto', 'Next spot down on the other radio', 'Ctrl+Shift+ArrowDown', () => L.nextSpot(o(), -1))
add('Tune', 'nextmulto', 'Next new mult up on the other radio', 'Ctrl+Alt+Shift+ArrowUp', () => L.nextSpot(o(), 1, true))
add('Tune', 'prevmulto', 'Next new mult down on the other radio', 'Ctrl+Alt+Shift+ArrowDown', () => L.nextSpot(o(), -1, true))
add('Tune', 'needdn', 'Next in the Needed panel', 'Alt+A', () => L.stepNeeded(i(), 1))
add('Tune', 'needup', 'Previous in the Needed panel', 'Alt+Shift+A', () => L.stepNeeded(i(), -1))
add('Tune', 'needtop', 'Top of the Needed panel', 'Ctrl+Alt+A', () => L.stepNeeded(i(), 0))
add('Tune', 'needdno', 'Next in the Needed panel, other radio', 'Alt+B', () => L.stepNeeded(o(), 1))
add('Tune', 'needupo', 'Previous in the Needed panel, other radio', 'Alt+Shift+B', () => L.stepNeeded(o(), -1))
add('Tune', 'anymult', 'Next new mult on any band', 'Alt+Shift+ArrowUp', () => L.nextSpot(i(), 1, true, true))
add('Tune', 'seekup', 'Seek the next signal up', 'Alt+ArrowUp', () => seek(i(), 1), { words: 'scan find' })
add('Tune', 'seekdn', 'Seek the next signal down', 'Alt+ArrowDown', () => seek(i(), -1), { words: 'scan find' })
add('Tune', 'power', 'Turn the radio on or off', '', () => { if (get().panels[nr() - 1]?.menu) power(nr()); else toast('This radio can not be switched from a computer') }, { words: 'power' })
add('Tune', 'sweep', 'Sweep the band and mark every signal', '', () => { panels.open('control'); seek(i(), 1, true) }, { words: 'scan scope' })
add('Tune', 'up', 'Tune up', 'ArrowUp', () => L.step(i(), 1), { entry: true })
add('Tune', 'down', 'Tune down', 'ArrowDown', () => L.step(i(), -1), { entry: true })
add('Tune', 'bandup', 'Next band up', 'Ctrl+PageUp', () => L.stepBand(i(), 1))
add('Tune', 'banddn', 'Next band down', 'Ctrl+PageDown', () => L.stepBand(i(), -1))
add('Tune', 'split', 'Split: type the transmit frequency', 'Ctrl+S Alt+F7', () => dlg('split'))
add('Tune', 'splittog', 'Split on and off', 'Ctrl+Alt+S', () => { rpc.split(nr(), !radio(i()).split).catch(fail) })
add('Tune', 'vfoswap', 'Swap VFO A and B', 'Alt+F10', () => { rpc.swapVfo(nr()).catch(fail) })
add('Tune', 'vfocopy', 'Copy this VFO to the other', 'Alt+F12', () => { rpc.freq(nr(), vfoOf(i()) === 'A' ? 'B' : 'A', freq(i())).catch(fail) })
add('Tune', 'ritclear', 'Clear RIT', 'Alt+C', () => { rpc.rit(nr(), 0, false).catch(fail) })
add('Tune', 'ritup', 'RIT up 10 Hz', 'Shift+ArrowUp', () => { const r = radio(i()); rpc.rit(nr(), r.rit + 10, true).catch(fail) }, { entry: true })
add('Tune', 'ritdn', 'RIT down 10 Hz', 'Shift+ArrowDown', () => { const r = radio(i()); rpc.rit(nr(), r.rit - 10, true).catch(fail) }, { entry: true })
add('Tune', 'automode', 'Auto mode and filter by band', '', () => L.autoMode(i()))
add('Tune', 'filter', 'Wide or narrow filter', "Alt+'", () => { rpc.filter(nr(), !radio(i()).narrow).catch(fail) })
add('Tune', 'antenna', 'Next antenna', 'Alt+F9', () => { const l = get().set.antennas.filter(a => a.bands.includes(bandAt(i()))); if (!l.length) return toast('No antennas are set up for this band', 'info', { label: 'Set up', run: () => dlg('settings', 'rotors') }); antIx = (antIx + 1) % l.length; rpc.antenna(nr(), l[antIx].code).catch(fail); toast(`Antenna: ${l[antIx].name}`) })
let antIx = 0, cutWas = ''
// two radios
add('Two radios', 'swap', 'Move focus to the other radio', 'Pause \\', () => { if (two()) L.focus(1 - i(), get().en[1 - i()].focus) })
add('Two radios', 'left', 'Move focus to the left radio', 'Ctrl+ArrowLeft', () => { if (two()) L.focus(0) })
add('Two radios', 'right', 'Move focus to the right radio', 'Ctrl+ArrowRight', () => { if (two()) L.focus(1) })
add('Two radios', 'swapall', 'Swap what the two radios are doing', 'Alt+F5', () => { L.swapAll(i()); if (two()) L.focus(1 - i()) })
add('Two radios', 'swapkeep', 'Swap the two radios, keep focus', 'Alt+F6', () => L.swapAll(i()))
add('Two radios', 'other', 'Move to the other radio after each contact, on and off', 'Ctrl+Shift+K', () => { const on = !get().set.so2r.focusOther; setCfg(s => { s.so2r.focusOther = on }); toast(on ? 'Focus moves over after you log' : 'Focus stays after you log') })
add('Two radios', 'esmo', 'Enter on the other radio', 'Ctrl+Shift+Enter', () => { if (two()) L.enter(1 - i()) }, { entry: true })
add('Two radios', 'hush', 'Mute this radio', '', () => { rpc.hush(nr()).then(q => { put(s => ({ hush: { ...s.hush, [nr()]: q } })); toast(q ? 'Speaker is off' : 'Speaker is on') }).catch(fail) })
add('Two radios', 'stereo', 'Listen to both radios', '`', () => put(s => ({ stereo: !s.stereo })))
// spots
add('Spots', 'spot', 'Spot this station', 'Alt+P', () => L.spotIt(i()))
add('Spots', 'spotc', 'Spot this station with a comment', 'Ctrl+P', () => dlg('spot'))
add('Spots', 'store', 'Put this call on the bandmap only', 'Alt+O', () => { const e = get().en[i()]; if (e.call) { rpc.spot({ call: e.call, freq: freq(i()), mode: modeAt(i()), comment: '', send: false }); L.wipe(i()) } })
add('Spots', 'mark', 'Mark this frequency in use', 'Alt+M', () => { rpc.markBusy(freq(i()), modeAt(i())).catch(fail) })
add('Spots', 'dropspot', 'Remove the spot here', 'Alt+D', () => { const p = L.nearSpot(i()); if (p) rpc.dropSpots({ ids: [p.id] }) })
add('Spots', 'black', 'Never show this call again', 'Alt+Shift+D', () => { const p = L.nearSpot(i()); if (p) { setCfg(s => { s.filter.blackCalls.push(p.call) }); toast(`${p.call} is hidden. Undo in Settings, Spots.`) } })
add('Spots', 'clearspots', 'Clear spots on this band', '', () => { rpc.dropSpots({ band: bandAt(i()) }) })
add('Spots', 'filterspots', 'Filter spots', '', () => dlg('settings', 'spots'))
// stack
add('Stack', 'grab', 'Take the next stacked call', 'Alt+G', () => { if (!L.popStack(i())) toast('No calls are stacked') })
add('Stack', 'push', 'Stack this call for later', 'Ctrl+Alt+G', () => L.pushStack(i()))
// web
for (const [n, f] of L.LOOK) add('Look up', 'web' + n, `Look up this call on ${n}`, '', () => { const c = get().en[i()].call || get().eng?.qsos.at(-1)?.call; if (c) L.web(f(c)) })
for (const [n, f] of L.ASK) add('Look up', 'ask' + n, `Ask the cluster: ${n.toLowerCase()}`, '', () => { const c = get().en[i()].call || get().eng?.qsos.at(-1)?.call; if (c) L.askNode(f(c)) })
add('Look up', 'rules', 'Rules for this contest', '', () => { const d = get().eng?.def; if (d) L.web(d.rules || `https://www.google.com/search?q=${encodeURIComponent(d.name + ' contest rules')}`) })
add('Look up', 'calendar', 'Contest calendar', '', () => L.web('https://www.contestcalendar.com/'))
add('Look up', '3830', 'Report this score to 3830', '', () => L.web('https://www.3830scores.com/'))
for (let k = 0; k < 36; k++) add('Spots', 'bm' + k, `Bandmap button ${k + 1}`, 'Ctrl+Alt+Shift+' + k.toString(36).toUpperCase(), () => { const b = get().set.bandmapButtons.filter(x => x.label)[k]; if (b) L.sendText(i(), b.text) })
// rotor
add('Rotor', 'turn', 'Turn the antenna to this call', 'Alt+J', () => L.turn(i()))
add('Rotor', 'turnlong', 'Turn long path', 'Alt+L', () => L.turn(i(), true))
add('Rotor', 'rotstop', 'Stop the rotor', 'Ctrl+Alt+J', () => { rpc.stopRotor() })
// team
add('Team', 'role', 'Change between Run and Mult station', 'Ctrl+Alt+M', () => { const r = get().set.net.role === 'mult' ? 'run' : 'mult'; setCfg(s => { s.net.role = r }); toast(r === 'mult' ? 'This is the mult station' : 'This is the run station') })
add('Team', 'resetnr', 'Free all held serial numbers', '', () => { rpc.resetNrAll().then(() => toast('Serial numbers go on from the last contact')).catch(fail) })
add('Team', 'talk', 'Talk to other stations', 'Ctrl+E', () => { panels.open('team'); setTimeout(() => window.dispatchEvent(new Event('focus-talk')), 60) })
add('Team', 'passq', 'Pass this station to another position', 'Alt+Z', () => dlg('pass'))
add('Team', 'help', 'Call for help at the other positions', '', () => { rpc.netHelp(); toast('Asked for help') })
add('Team', 'sked', 'Add a sked', 'Alt+Shift+S', () => dlg('sked'))
// app
add('App', 'palette', 'Find anything', 'Ctrl+Space Ctrl+Shift+P', () => dlg('palette'))
add('App', 'settings', 'Settings', 'Ctrl+,', () => dlg('settings'))
add('App', 'keys', 'Change keyboard shortcuts', '', () => dlg('settings', 'keys'))
add('App', 'wizard', 'Run setup again', '', () => dlg('setup'))
add('App', 'theme', 'Light or dark', '', () => { const d = document.documentElement.dataset.theme === 'dark'; setCfg(s => { s.look.theme = d ? 'light' : 'dark' }) })
add('App', 'bigger', 'Bigger text', 'Ctrl+=', () => zoom(1), { words: 'zoom size' })
add('App', 'smaller', 'Smaller text', 'Ctrl+-', () => zoom(-1), { words: 'zoom size' })
add('App', 'speak', 'Speak what happens, on and off', '', () => { const on = !get().set.access.speak; setCfg(s => { s.access.speak = on }); toast(on ? 'HamDesk speaks now' : 'HamDesk is quiet') }, { words: 'voice screen reader blind' })
add('App', 'where', 'Say where I am: frequency, mode, call, score', 'Ctrl+Alt+W', () => whereAmI(), { words: 'speak voice' })
add('App', 'access', 'Accessibility settings', '', () => dlg('settings', 'access'), { words: 'vision color blind contrast big text speak' })
add('App', 'update', 'Check for a new version', '', () => { dlg('settings', 'updates'); rpc.checkUpdate().catch(fail) })
add('App', 'cty', 'Update the country file', '', () => { toast('Getting the country file'); rpc.updateCty().then(v => toast(`Country file ${v} is in`)).catch(e => toast(`Could not get it: ${e.message}`, 'error')) })
add('App', 'scp', 'Update the check partial calls', '', () => { toast('Getting the call list'); rpc.updateScp().then(() => toast('Call list updated')).catch(e => toast(`Could not get it: ${e.message}`, 'error')) })
add('App', 'noise', 'Noise canceller: start or stop listening', '', () => noise.toggle(), { words: 'nr denoise audio' })
add('App', 'noiseclean', 'Noise canceller: cleaned or original sound', 'Alt+N', () => noise.clean(), { words: 'nr denoise filter bypass' })
add('App', 'pileup', 'Practice pileup on or off', '', () => pile.toggle())
add('App', 'restart', 'Reconnect the radios', '', () => { rpc.restartRadios(); toast('Reconnecting') })
add('App', 'folder', 'Open the HamDesk folder', '', () => { rpc.openFolder() })
add('App', 'help', 'Keyboard shortcuts', 'Ctrl+/', () => dlg('shortcuts'))

function zoom(by: number) { const n = Math.round(Math.min(1.8, Math.max(0.8, get().set.look.scale + by * 0.05)) * 100) / 100; setCfg(s => { s.look.scale = n }) }

async function record(n: number) {
  const s = get()
  if (s.recording) { try { const t = await au.recStop(); put({ recording: '' }); toast(`Saved, ${t.toFixed(1)} seconds`) } catch (e) { put({ recording: '' }); fail(e) } return }
  const t = L.msgSet('PH')[s.en[i()].run ? 'run' : 'sp'][n - 1]?.text ?? '', f = t.match(/[^\s,]+\.wav/i)?.[0]
  if (!f) return toast(`F${n} has no recording in it. Edit the message first.`, 'warn', { label: 'Edit messages', run: () => dlg('messages', 'PH') })
  const name = f.replace(/\{OPERATOR\}/gi, L.opName()).replace(/\{WAVDIR\}/gi, s.set.audio.wavDir || L.opName())
  try { await au.recStart(name); put({ recording: `F${n}` }); toast(`Recording F${n}. Press the same keys to stop.`) } catch (e) { fail(e) }
}

export const actions = A
export const PANELS: [string, string][] = [['entry', 'Entry'], ['entry2', 'Entry 2'], ['bandmap', 'Bandmap'], ['bandmap2', 'Bandmap 2'], ['log', 'Log'], ['control', 'Radio control'], ['check', 'Check'], ['needed', 'Needed now'], ['prop', 'Band conditions'], ['mults', 'Multipliers'], ['move', 'Move mults'], ['map', 'Map'], ['rate', 'Rate'], ['score', 'Score'], ['stats', 'Statistics'], ['dupes', 'Dupe sheet'], ['cluster', 'Cluster'], ['team', 'Team'], ['skeds', 'Skeds'], ['spectrum', 'Spectrum'], ['cwread', 'CW reader'], ['noise', 'Noise canceller'], ['keyboard', 'Keyboard'], ['digi', 'Digital'], ['wsjt', 'WSJT-X'], ['rotor', 'Rotor']]
for (const [id, label] of PANELS) add('Panels', 'p:' + id, `Show ${label}`, id === 'log' ? 'Ctrl+L' : '', () => panels.open(id))
add('Panels', 'aprs', 'Show the APRS map', '', () => { setCfg(s => { s.view['map.v'] = 'aprs' }); panels.open('map') }, { words: 'position telemetry weather stations nearby' })
for (const [n, l] of SCREENS) add('Screens', 'l:' + n, `Go to the ${l} screen`, '', () => panels.go(n), { words: 'layout ' + n })
for (let k = 0; k < 9; k++) add('Screens', 'scr' + k, `Screen ${k + 1} in the side bar`, `Alt+${k + 1}`, () => { const n = get().set.look.screens[k]; if (n) panels.go(n) })
add('Screens', 'resetscreen', 'Put this screen back how it came', '', () => panels.go((get().set.view.screen as string) ?? 'Contester', true), { words: 'layout reset' })
add('Screens', 'savelayout', 'Save as a new screen', '', () => dlg('savelayout'), { words: 'layout panels own' })

// ---- keys
export const keysOf = (a: Action, over = get().set.keys) => (over[a.id] !== undefined ? over[a.id].split(' ').filter(Boolean) : (a.keys ?? []))
let map = new Map<string, Action>(), mapSrc: unknown
function table() { const o2 = get().set.keys; if (mapSrc !== o2) { mapSrc = o2; map = new Map(); for (const a of A) for (const k of keysOf(a, o2)) if (!map.has(k) || o2[a.id] !== undefined) map.set(k, a) } return map }
const own = (c: string): Action | undefined => { const m = get().set.macros.find(x => x.keys === c && x.text); return m && { id: 'own', label: m.label, group: 'Mine', run: () => { L.sendText(i(), m.text) } } }
const CODE: Record<string, string> = { Semicolon: ';', Quote: "'", Equal: '=', Backslash: '\\', Backquote: '`', Comma: ',', Slash: '/', Period: '.', Minus: '-', BracketLeft: '[', BracketRight: ']', ...Object.fromEntries(Array.from({ length: 10 }, (_, n) => ['Digit' + n, String(n)])) }
export function combo(e: KeyboardEvent) {
  let k = e.key === ' ' ? 'Space' : e.key
  if ((e.ctrlKey || e.altKey) && /^Key[A-Z]$/.test(e.code)) k = /^[a-z]$/i.test(k) ? k.toUpperCase() : e.code.slice(3)
  else if (CODE[e.code] && (e.altKey || e.ctrlKey || e.key === 'Dead')) k = CODE[e.code]
  else if (e.code === 'NumpadAdd') k = 'NumpadAdd'
  else if (e.code === 'NumpadEnter') k = 'Enter'
  else if (k.length === 1) k = k.toUpperCase()
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return ''
  const sh = e.shiftKey && (k.length > 1 || /^[A-Z\d]$/.test(k) && (e.ctrlKey || e.altKey))
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', sh && 'Shift', k].filter(Boolean).join('+')
}
let held = false
/** The talk key. A hold ends when the key goes up or the window loses focus. */
const WPM = 'paddle.wpm', last = () => { try { const n = +(localStorage.getItem(WPM) ?? 0); return n >= 5 && n <= 60 ? n : undefined } catch { return undefined } }
const paddle = new PaddleKeys(e => { rpc.paddle(radioNr(get().act), e).catch(fail) }, last(), n => { try { localStorage.setItem(WPM, String(n)) } catch { /* next time it finds out again */ } })
/** The paddle keyer types its dits and dahs as keys. With a station connected they go there. */
export function onPaddle(e: KeyboardEvent) {
  const s = get()
  if (!s.set.far.on || e.repeat || (s.set.talk.key && e.code === s.set.talk.key)) return
  if (paddle.key(e.code, e.key, e.type === 'keydown')) { e.preventDefault(); e.stopImmediatePropagation() }
}
export const paddleOff = () => { paddle.clear(); arrowOff() }
/** Arrow keys that are down now, and which side they are. */
const arrows = new Map<string, 'dit' | 'dah'>()
let beat: ReturnType<typeof setInterval> | undefined
const drop = () => { clearInterval(beat); beat = undefined; arrows.clear() }
function arrowOff() { if (!arrows.size) return; drop(); rpc.arrowOff().catch(() => {}) }
/** The left and right arrow keys as a paddle. In text boxes and on sliders they keep their own job, the log entry sends. */
export function onArrow(e: KeyboardEvent) {
  const k = arrows.get(e.code), { set } = get(), a = set.paddle.arrows
  if (e.type === 'keyup') { if (k) { e.preventDefault(); e.stopImmediatePropagation(); arrows.delete(e.code); if (!arrows.size) drop(); rpc.arrow(k, false).catch(() => {}) } return }
  // a Mac never says that a key went up while Command is down
  if (e.key === 'Meta') return arrowOff()
  if (!a.on || (e.code !== 'ArrowLeft' && e.code !== 'ArrowRight') || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing || e.code === set.talk.key) return
  const t = e.target as HTMLElement | null
  if (!k && t?.closest?.('input:not([type=checkbox],[type=radio],[type=button]),textarea,select,[contenteditable]') && !t.closest('[data-entry]')) return
  e.preventDefault(); e.stopImmediatePropagation()
  if (k || e.repeat) return
  const side = (e.code === 'ArrowLeft') !== a.swap ? 'dit' : 'dah'
  arrows.set(e.code, side); beat ??= setInterval(() => { rpc.arrowStill().catch(() => {}) }, 250)
  rpc.arrow(side, true).catch(fail)
}
export function onTalk(e: KeyboardEvent) {
  const t = get().set.talk
  if (!t.key || e.code !== t.key) return
  e.preventDefault(); e.stopImmediatePropagation()
  const down = e.type === 'keydown'
  if (down === held) return
  held = down; rpc.talkKey(down).catch(fail)
}
export function talkOff() { if (!held) return; held = false; if (get().set.talk.way === 'hold') rpc.talkKey(false).catch(() => {}) }
export function onKey(e: KeyboardEvent) {
  if (e.isComposing) return
  const c = combo(e)
  if (!c) return
  const s = get(), t = e.target as HTMLElement | null, inEntry = !!t?.closest?.('[data-entry]'), typing = !!t?.closest?.('input,textarea,select,[contenteditable]') && !inEntry
  const a = own(c) ?? table().get(c)
  if (s.dlg) { if (c === 'Escape') { e.preventDefault(); if (s.dlg.k !== 'setup' || s.set.setupDone) dlg(null) } return }
  // the rotor panel has its own use for these, and Esc there stops the rotor as well as sending
  const inRotor = !!t?.closest?.('[data-own-keys]')
  if (inRotor && /^(Space|Enter|(Shift\+)?Arrow\w+)$/.test(c)) return
  if (inRotor && c === 'Escape') { e.preventDefault(); if (a && !e.repeat) a.run(); return }
  // letters typed with nothing focused go to the call box
  if (!a && /^[a-z0-9/?]$/i.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey && !inEntry && !typing && !inRotor && !t?.closest?.('[role=menu],.menu')) L.foc.now(s.act)
  if (!a) return
  if (a.entry && !inEntry) return
  if (typing && /^(Ctrl\+[ACVXZY]|[^+]|Space|Insert|Arrow\w+|Page\w+|Shift\+\w+)$/.test(c) && !/^F\d+$/.test(c)) return
  if (inEntry && window.getSelection()?.toString() && /^Ctrl\+[CX]$/.test(c)) return
  // arrows and paging repeat, the rest should fire once per press
  if (e.repeat && !/Arrow|Page/.test(c)) { e.preventDefault(); return }
  e.preventDefault(); e.stopPropagation()
  a.run()
}
export const pretty = (k: string) => k.replace(/Arrow/g, '').replace('NumpadAdd', 'Num +').replace('PageUp', 'PgUp').replace('PageDown', 'PgDn').replace('Escape', 'Esc').replace(/\+/g, ' ')
