import type { DockviewApi, SerializedDockview } from 'dockview-react'
import { get, setCfg, two, toast } from './store.ts'
import { PANELS } from './actions.ts'

let api: DockviewApi | undefined
const title = (id: string) => PANELS.find(p => p[0] === id)?.[1] ?? id
type Pos = { ref?: string; dir?: 'left' | 'right' | 'above' | 'below' | 'within' }

export const panels = {
  bind(a: DockviewApi) {
    api = a
    const saved = get().set.layouts.current as SerializedDockview | undefined
    try { if (!saved) throw 0; a.fromJSON(saved) } catch { this.preset('Contester') }
    let t: ReturnType<typeof setTimeout>
    a.onDidLayoutChange(() => { clearTimeout(t); t = setTimeout(() => { if (api) this.keep('current') }, 1500) })
  },
  keep(name: string) { const j = api?.toJSON(); if (j) setCfg(s => { s.layouts = { ...s.layouts, [name]: j } }) },
  load(name: string) { const j = get().set.layouts[name] as SerializedDockview | undefined; if (j && api) try { api.fromJSON(j) } catch { toast('That layout could not be opened', 'warn') } },
  remove(name: string) { setCfg(s => { delete s.layouts[name] }) },
  saved: () => Object.keys(get().set.layouts).filter(k => k !== 'current'),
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
    const wide = (id: string, width: number) => api!.getPanel(id)?.api.setSize({ width }), side = Math.min(350, W * 0.25)
    // columns first, then split them, so the side columns run the full height
    if (name === 'Simple') { a('entry'); a('check', 'entry', 'right'); wide('check', side); a('score', 'check', 'below'); a('log', 'entry', 'below') }
    else if (name === 'Two radios') { a('bandmap'); a('entry', 'bandmap', 'right'); a('bandmap2', 'entry', 'right'); wide('bandmap', 226); wide('bandmap2', 226); a('log', 'entry', 'below'); a('entry2', 'entry', 'right'); a('check', 'log', 'right'); tabs('check', 'needed', 'rate', 'score'); tabs('log', 'mults', 'cluster', 'map', 'stats'); wide('check', side) }
    else if (name === 'Team') { a('bandmap'); a('entry', 'bandmap', 'right'); a('team', 'entry', 'right'); wide('bandmap', 236); wide('team', 390); a('check', 'team', 'below'); tabs('check', 'needed', 'rate', 'score'); a('log', 'entry', 'below'); tabs('log', 'mults', 'cluster', 'skeds', 'stats', 'map') }
    else if (name === 'Digital') { a('bandmap'); a('entry', 'bandmap', 'right'); a('wsjt', 'entry', 'right'); wide('bandmap', 226); wide('wsjt', 400); a('check', 'wsjt', 'below'); tabs('check', 'needed', 'score', 'rate'); a('digi', 'entry', 'below'); tabs('digi', 'log', 'mults') }
    else if (name === 'Radio') { a('bandmap'); a('control', 'bandmap', 'right'); wide('bandmap', 226); a('entry', 'control', 'below'); a('log', 'entry', 'below'); tabs('log', 'cluster', 'check'); if (get().set.rotors.some(r => r.kind !== 'none')) tabs('control', 'rotor') }
    else { a('bandmap'); a('entry', 'bandmap', 'right'); a('check', 'entry', 'right'); wide('bandmap', 236); wide('check', side); a('rate', 'check', 'below'); tabs('rate', 'score'); tabs('check', 'needed'); a('log', 'entry', 'below'); tabs('log', 'mults', 'cluster', 'stats', 'map') }
    api.getPanel('entry')?.api.setSize({ height: name === 'Two radios' ? 330 : name === 'Radio' ? 190 : 282 })
    if (name === 'Radio') { const h = window.innerHeight - 172; api.getPanel('control')?.api.setSize({ height: Math.max(230, h * 0.66) }); api.getPanel('log')?.api.setSize({ height: Math.max(70, h * 0.12) }) }
    setTimeout(() => window.dispatchEvent(new Event('fit-entry')), 80)
    if (two() && !api.getPanel('entry2')) this.open('entry2')
  },
}
