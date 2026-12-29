import type { DockviewApi, SerializedDockview } from 'dockview-react'
import { get, setCfg, two, toast } from './store.ts'
import { PANELS } from './actions.ts'

let api: DockviewApi | undefined
const title = (id: string) => PANELS.find(p => p[0] === id)?.[1] ?? id
/** The screens that come with the app. The first name is the preset. */
export const SCREENS: [string, string, string][] = [
  ['Contester', 'Contest', 'Entry, bandmap, log, rate and spots'], ['Simple', 'Simple', 'Entry, log, call check and score'], ['Radio', 'Radio', 'Every knob on the radio, seek and memories'], ['Listen', 'Listen', 'CW reader, spectrum and noise tools'],
  ['Digital', 'Digital', 'RTTY, PSK and WSJT-X'], ['Rotor', 'Rotor', 'Map, heading and presets'], ['Two radios', '2 radios', 'Two entry lines and two bandmaps'], ['Team', 'Team', 'Several operators on one log'],
]
export const screenName = (n: string) => SCREENS.find(x => x[0] === n)?.[1] ?? n
const now = () => get().set.view.screen as string | undefined
type Pos = { ref?: string; dir?: 'left' | 'right' | 'above' | 'below' | 'within' }

export const panels = {
  bind(a: DockviewApi) {
    api = a
    const saved = get().set.layouts.current as SerializedDockview | undefined
    try { if (!saved) throw 0; a.fromJSON(saved) } catch { this.preset(SCREENS.some(x => x[0] === now()) ? now()! : 'Contester'); if (!now()) setCfg(s => { s.view.screen = 'Contester' }) }
    // from before there were screens: hold on to what they had
    if (saved && !now()) setCfg(s => { s.layouts = { ...s.layouts, 'My screen': saved }; s.view.screen = 'My screen'; s.look.screens = ['My screen', ...s.look.screens.filter(x => x !== 'My screen')] })
    let t: ReturnType<typeof setTimeout>, f: ReturnType<typeof setTimeout>
    // the window or the bars above changed size, so check the entry line still fits
    const dock = document.querySelector('.dock')
    if (dock) new ResizeObserver(() => { clearTimeout(f); f = setTimeout(() => window.dispatchEvent(new Event('fit-entry')), 150) }).observe(dock)
    a.onDidLayoutChange(() => { clearTimeout(t); t = setTimeout(() => { if (api) this.keep('current') }, 1500) })
  },
  keep(name: string) { const j = api?.toJSON(); if (j) setCfg(s => { s.layouts = { ...s.layouts, [name]: j } }) },
  /** Swap to another screen. Each one stays the way it was left. */
  go(name: string, fresh = false) {
    if (!api) return
    const was = now(), j = api.toJSON(), l = get().set.layouts
    if (was === name && !fresh) return
    const kept = (fresh ? undefined : l['ws:' + name]) ?? l[name]
    setCfg(s => { if (was && was !== name) s.layouts = { ...s.layouts, ['ws:' + was]: j }; if (fresh) delete s.layouts['ws:' + name]; s.view.screen = name })
    try { if (!kept) throw 0; api.fromJSON(kept as SerializedDockview) } catch { this.preset(name) }
    window.dispatchEvent(new Event('screen'))
  },
  saveAs(name: string) { this.keep(name); setCfg(s => { s.view.screen = name; if (!s.look.screens.includes(name)) s.look.screens = [...s.look.screens, name] }) },
  toggle(id: string) { const p = api?.getPanel(id); if (p) p.api.close(); else this.open(id) },
  has: (id: string) => !!api?.getPanel(id),
  load(name: string) { const j = get().set.layouts[name] as SerializedDockview | undefined; if (j && api) try { api.fromJSON(j) } catch { toast('That layout could not be opened', 'warn') } },
  remove(name: string) { setCfg(s => { delete s.layouts[name]; delete s.layouts['ws:' + name]; s.look.screens = s.look.screens.filter(x => x !== name) }) },
  saved: () => Object.keys(get().set.layouts).filter(k => k !== 'current' && !k.startsWith('ws:')),
  add(id: string, p: Pos = {}) {
    if (!api || api.getPanel(id)) return
    const ref = p.ref && api.getPanel(p.ref) ? p.ref : undefined
    api.addPanel({ id, component: id, title: title(id), ...(ref ? { position: { referencePanel: ref, direction: p.dir ?? 'right' } } : {}) })
  },
  open(id: string) {
    if (!api) return
    const p = api.getPanel(id)
    if (p) { p.api.setActive(); return }
    const side = ['check', 'needed', 'rate', 'score', 'mults'].find(x => api!.getPanel(x)), low = api.getPanel('log')
    const small = ['check', 'needed', 'rate', 'score', 'cwread', 'skeds', 'move', 'keyboard'].includes(id)
    if (id === 'entry2' && api.getPanel('entry')) this.add(id, { ref: 'entry', dir: 'right' })
    else if (small && side) this.add(id, { ref: side, dir: 'within' })
    else if (low) this.add(id, { ref: 'log', dir: 'within' })
    else this.add(id)
    api.getPanel(id)?.api.setActive()
  },
  /** Make a panel tall enough for what is in it, up to a point. */
  grow(id: string, h: number) { const p = api?.getPanel(id); if (p && p.api.location.type === 'grid' && p.api.height < h) p.api.setSize({ height: Math.min(h, window.innerHeight * 0.6) }) },
  popout(id: string) { const p = api?.getPanel(id); if (p) api!.addPopoutGroup(p, { popoutUrl: '/popout.html' }).then(ok => { if (!ok) toast('The window was blocked', 'warn') }) },
  front(id: string) { api?.getPanel(id)?.api.setActive() },
  preset(name: string) {
    if (!api) return
    api.clear()
    const W = window.innerWidth, a = (id: string, ref?: string, dir?: Pos['dir']) => this.add(id, { ref, dir })
    const tabs = (ref: string, ...ids: string[]) => { for (const id of ids) a(id, ref, 'within'); this.front(ref) }
    const wide = (id: string, width: number) => api!.getPanel(id)?.api.setSize({ width }), z = get().set.look.scale, side = Math.min(350 * z, W * 0.25), bm = (W / z >= 1700 ? 262 : 236) * z
    const short = window.innerHeight / get().set.look.scale < 740
    const roomy = W >= 1700 && window.innerHeight / get().set.look.scale >= 960
    // columns first, then split them, so the side columns run the full height
    if (name === 'Simple') { a('entry'); a('check', 'entry', 'right'); wide('check', side); a('score', 'check', 'below'); a('log', 'entry', 'below') }
    else if (name === 'Two radios') { a('bandmap'); a('entry', 'bandmap', 'right'); a('bandmap2', 'entry', 'right'); wide('bandmap', bm); wide('bandmap2', bm); a('log', 'entry', 'below'); a('entry2', 'entry', 'right'); a('check', 'log', 'right'); tabs('check', 'needed', 'rate', 'score'); tabs('log', 'mults', 'cluster', 'map', 'stats'); wide('check', side) }
    else if (name === 'Team') { a('bandmap'); a('entry', 'bandmap', 'right'); a('team', 'entry', 'right'); wide('bandmap', bm); wide('team', 390); a('check', 'team', 'below'); tabs('check', 'needed', 'rate', 'score'); a('log', 'entry', 'below'); tabs('log', 'mults', 'cluster', 'skeds', 'stats', 'map') }
    // tiny window, or very large text: one column, the bandmap is a tab
    else if (W / z < 800 && ['Digital', 'Radio', 'Contester'].includes(name)) {
      if (name === 'Radio') { a('control'); tabs('control', 'entry', 'bandmap', 'log') }
      else { a('entry'); a(name === 'Digital' ? 'digi' : 'log', 'entry', 'below'); tabs(name === 'Digital' ? 'digi' : 'log', ...(name === 'Digital' ? ['wsjt', 'log'] : []), 'bandmap', 'check', 'rate', 'needed', 'score', 'mults') }
    }
    else if (name === 'Digital' && W / z < 1180) { a('bandmap'); a('entry', 'bandmap', 'right'); wide('bandmap', bm); a('digi', 'entry', 'below'); tabs('digi', 'wsjt', 'log', 'check', 'needed', 'score', 'rate', 'mults') }
    else if (name === 'Digital') { a('bandmap'); a('entry', 'bandmap', 'right'); a('wsjt', 'entry', 'right'); wide('bandmap', bm); wide('wsjt', 400); a('check', 'wsjt', 'below'); tabs('check', 'needed', 'score', 'rate'); a('digi', 'entry', 'below'); tabs('digi', 'log', 'mults') }
    else if (name === 'Radio') { a('bandmap'); a('control', 'bandmap', 'right'); wide('bandmap', bm); if (short) tabs('control', 'entry'); else a('entry', 'control', 'below'); if (roomy) a('log', 'entry', 'below') }
    else if (name === 'Listen') { a('cwread'); a('spectrum', 'cwread', 'right'); wide('cwread', W * 0.42); if (PANELS.some(p => p[0] === 'noise')) a('noise', 'cwread', 'above'); if (short) tabs('spectrum', 'entry'); else a('entry', 'spectrum', 'below') }
    else if (name === 'Rotor') { a('rotor'); tabs('rotor', 'entry', 'log') }
    else if (W / z < 1180) { a('bandmap'); a('entry', 'bandmap', 'right'); wide('bandmap', bm); a('log', 'entry', 'below'); tabs('log', 'check', 'rate', 'needed', 'score', 'mults', 'cluster', 'stats', 'map') }
    else { a('bandmap'); a('entry', 'bandmap', 'right'); a('check', 'entry', 'right'); wide('bandmap', bm); wide('check', side); a('rate', 'check', 'below'); tabs('rate', 'score'); tabs('check', 'needed'); a('log', 'entry', 'below'); tabs('log', 'mults', 'cluster', 'stats', 'map') }
    const flat = name === 'Radio' || name === 'Listen'
    if (!short || !flat) api.getPanel('entry')?.api.setSize({ height: name === 'Two radios' ? 330 : flat ? 206 : 282 })
    if (name === 'Radio' && roomy) api.getPanel('control')?.api.setSize({ height: 420 })
    if (name === 'Contester' && window.innerHeight >= 1000) api.getPanel('rate')?.api.setSize({ height: 510 })
    setTimeout(() => window.dispatchEvent(new Event('fit-entry')), 80)
    if (two() && !api.getPanel('entry2')) this.open('entry2')
  },
}
