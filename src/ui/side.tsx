import { Activity, Antenna, AudioLines, Compass, Ear, Gauge, Globe, Headphones, LayoutPanelLeft, List, Map as MapIcon, Mic, Moon, PanelsTopLeft, PenLine, Plus, Radio, RadioTower, Settings, SquareSplitHorizontal, Star, Sun, Tent, Timer, Trophy, Users, Zap, type LucideIcon } from 'lucide-react'
import { dlg, toast, useS } from './store.ts'
import { PANELS } from './actions.ts'
import { SCREENS, panels, screenName } from './layout.ts'
import { menu, tick } from './bits.tsx'

const ICON: Record<string, LucideIcon> = { Contester: Gauge, Simple: PenLine, Radio, Listen: Ear, Digital: AudioLines, Rotor: Compass, 'Two radios': SquareSplitHorizontal, Team: Users }
/** Pictures to pick from for an own screen. */
export const PICS: [string, string, LucideIcon][] = [
  ['', 'Panels', LayoutPanelLeft], ['star', 'Star', Star], ['trophy', 'Trophy', Trophy], ['radio', 'Radio', Radio], ['tower', 'Tower', RadioTower], ['antenna', 'Antenna', Antenna],
  ['mic', 'Microphone', Mic], ['phones', 'Headphones', Headphones], ['wave', 'Signal', Activity], ['zap', 'Lightning', Zap], ['globe', 'Globe', Globe], ['map', 'Map', MapIcon],
  ['list', 'List', List], ['timer', 'Timer', Timer], ['tent', 'Tent', Tent], ['sun', 'Sun', Sun], ['moon', 'Moon', Moon], ['users', 'People', Users],
]
const saveChanges = (n: string) => ({ l: `Save changes to ${n}`, run: () => { panels.update(n); toast(`Saved ${n}`) } })
const saveNew = { l: 'Save as a new screen', run: () => dlg('savelayout') }
const screenMenu = (n: string, now?: string) => panels.own(n)
  ? [saveChanges(n), { l: 'Name and icon', run: () => dlg('screen', n) }, { l: 'Put it back how I saved it', run: () => panels.go(n, true) }, null, { l: 'Delete', run: () => panels.remove(n) }, { l: 'Choose screens', run: () => dlg('settings', 'look/Screens') }]
  : [...(n === now ? [saveNew] : []), { l: 'Put it back how it came', run: () => panels.go(n, true) }, { l: 'Choose screens', run: () => dlg('settings', 'look/Screens') }]

const under = (e: React.MouseEvent) => { const b = e.currentTarget.getBoundingClientRect(); return { clientX: b.left < 200 ? b.right + 4 : b.left - 234, clientY: b.top, preventDefault: () => {} } }
export const panelMenu = (at: Parameters<typeof menu>[0]) => menu(at, PANELS.map(([id, l]) => ({ l: tick(panels.has(id), l), run: () => panels.toggle(id) })))
/** One button for each job. Each screen comes back the way it was left. */
export function Side() {
  const list = useS(s => s.set.look.screens), now = useS(s => s.set.view.screen as string | undefined), own = useS(s => s.set.look.own)
  return <nav className="side" aria-label="Screens">
    {list.map((n, k) => { const I = ICON[n] ?? PICS.find(x => x[0] === own[n]?.icon)?.[2] ?? LayoutPanelLeft; return <button key={n} className={'sk' + (n === now ? ' on' : '')} aria-current={n === now ? 'page' : undefined} title={`${SCREENS.find(x => x[0] === n)?.[2] ?? 'Your own screen, right click to save or change it'}${k < 9 ? ` (Alt ${k + 1})` : ''}`} onClick={() => panels.go(n)}
      onContextMenu={e => menu(e, screenMenu(n, now))}><I size={19} strokeWidth={1.8} aria-hidden="true" /><span>{screenName(n)}</span></button> })}
    <button className="sk" title="Save these panels, the way they are now, as your own screen" onClick={e => (now && panels.own(now) ? menu(under(e), [saveChanges(now), saveNew]) : dlg('savelayout'))}><Plus size={19} strokeWidth={1.8} aria-hidden="true" /><span>Save screen</span></button>
    <span className="grow" />
    <button className="sk" title="Add or take away panels on this screen" onClick={e => panelMenu(under(e))}><PanelsTopLeft size={19} strokeWidth={1.8} aria-hidden="true" /><span>Panels</span></button>
    <button className="sk" title="Settings (Ctrl ,)" onClick={() => dlg('settings')}><Settings size={19} strokeWidth={1.8} aria-hidden="true" /><span>Settings</span></button>
  </nav>
}
