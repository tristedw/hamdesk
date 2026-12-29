import { AudioLines, Compass, Ear, Gauge, LayoutPanelLeft, PanelsTopLeft, PenLine, Radio, Settings, SquareSplitHorizontal, Users, type LucideIcon } from 'lucide-react'
import { dlg, useS } from './store.ts'
import { PANELS } from './actions.ts'
import { SCREENS, panels, screenName } from './layout.ts'
import { menu, tick } from './bits.tsx'

const ICON: Record<string, LucideIcon> = { Contester: Gauge, Simple: PenLine, Radio, Listen: Ear, Digital: AudioLines, Rotor: Compass, 'Two radios': SquareSplitHorizontal, Team: Users }

const under = (e: React.MouseEvent) => { const b = e.currentTarget.getBoundingClientRect(); return { clientX: b.left < 200 ? b.right + 4 : b.left - 234, clientY: b.top, preventDefault: () => {} } }
export const panelMenu = (at: Parameters<typeof menu>[0]) => menu(at, PANELS.map(([id, l]) => ({ l: tick(panels.has(id), l), run: () => panels.toggle(id) })))
/** One button for each job. Each screen comes back the way it was left. */
export function Side() {
  const list = useS(s => s.set.look.screens), now = useS(s => s.set.view.screen as string | undefined)
  return <nav className="side" aria-label="Screens">
    {list.map((n, k) => { const I = ICON[n] ?? LayoutPanelLeft; return <button key={n} className={'sk' + (n === now ? ' on' : '')} aria-current={n === now ? 'page' : undefined} title={`${SCREENS.find(x => x[0] === n)?.[2] ?? 'Your own screen'}${k < 9 ? ` (Alt ${k + 1})` : ''}`} onClick={() => panels.go(n)}
      onContextMenu={e => menu(e, [{ l: 'Put it back how it came', run: () => panels.go(n, true) }, { l: 'Choose screens', run: () => dlg('settings', 'look/Screens') }])}><I size={19} strokeWidth={1.8} aria-hidden="true" /><span>{screenName(n)}</span></button> })}
    <span className="grow" />
    <button className="sk" title="Add or take away panels on this screen" onClick={e => panelMenu(under(e))}><PanelsTopLeft size={19} strokeWidth={1.8} aria-hidden="true" /><span>Panels</span></button>
    <button className="sk" title="Settings (Ctrl ,)" onClick={() => dlg('settings')}><Settings size={19} strokeWidth={1.8} aria-hidden="true" /><span>Settings</span></button>
  </nav>
}
