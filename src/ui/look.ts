import type { Look, Settings } from '../core/settings.ts'
import { lookNow } from '../core/settings.ts'

const dark = () => matchMedia('(prefers-color-scheme: dark)').matches

/** Black or white, whichever reads better on this color. */
export const inkOn = (hex: string) => { const [r, g, b] = [1, 3, 5].map(i => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18 ? '#14201f' : '#ffffff' }

/** Puts the chosen looks on a window. Popped out ones get the same. */
export function dress(doc: Document, l: Look, main = true) {
  const h = doc.documentElement, d = h.dataset, set = (k: string, on: boolean) => { if (on) d[k] = ''; else delete d[k] }
  d.theme = l.theme === 'auto' ? (dark() ? 'dark' : 'light') : l.theme
  d.density = l.density; d.contrast = l.contrast; d.vision = l.vision
  set('big', l.big); set('bold', l.bold); set('still', l.still); set('plain', l.plain)
  for (const k of ['qso', 'mult', 'dbl', 'dupe']) h.style.setProperty('--' + k, l.colors[k] || null)
  const own = l.accent && l.theme !== 'night' && l.contrast === 'normal' ? l.accent : ''
  h.style.setProperty('--accent', own || null); h.style.setProperty('--on-accent', own ? inkOn(own) : null)
  h.style.setProperty('--zoom', String(l.scale))
  doc.body.style.zoom = String(l.scale)
  if (!main) { doc.body.style.background = 'var(--bg)'; doc.body.classList.add('dv-pop') }
}

/** Whole sets of looks for a place or a need. Anything not named goes back to usual. */
export const SETUPS: { name: string; text: string; look: Partial<Look>; sw: [string, string, string] }[] = [
  { name: 'Shack', text: 'The usual look.', look: {}, sw: ['#e6eae1', '#1f5560', '#f3e3b3'] },
  { name: 'Long contest', text: 'Dark and tight, more rows on screen.', look: { theme: 'dark', density: 'compact', dial: 'slim' }, sw: ['#20393f', '#f0c25a', '#13252a'] },
  { name: 'Field day', text: 'Hard contrast and bigger text, for sun on the screen.', look: { theme: 'light', contrast: 'high', scale: 1.15, bold: true }, sw: ['#ffffff', '#003b46', '#000000'] },
  { name: 'Dark site', text: 'Red on black, keeps your night vision.', look: { theme: 'night', still: true, plain: true }, sw: ['#160606', '#ff8a70', '#000000'] },
  { name: 'Remote desktop', text: 'No shading or motion, so the picture keeps up.', look: { plain: true, still: true, density: 'compact' }, sw: ['#e6eae1', '#1f5560', '#e6eae1'] },
  { name: 'Easy to see', text: 'Large bold text, hard contrast, big buttons.', look: { contrast: 'high', scale: 1.2, bold: true, big: true, density: 'roomy', dial: 'slim' }, sw: ['#000000', '#ffd400', '#ffffff'] },
  { name: 'Touch screen', text: 'Buttons and rows sized for fingers.', look: { big: true, density: 'roomy', scale: 1.1 }, sw: ['#e6eae1', '#a85d00', '#d6ddd3'] },
]
/** These belong to how the app is laid out, so a set of looks leaves them alone. */
const KEEP = ['top', 'side', 'screens', 'own', 'clock', 'colors', 'vision', 'accent'] as const
export function wear(s: Settings, look: Partial<Look>) { const was = s.look, now: Look = { ...lookNow(), ...look }; for (const k of KEEP) (now[k] as unknown) = was[k]; s.look = now }
export const wearing = (l: Look) => SETUPS.find(x => { const w: Look = { ...lookNow(), ...x.look }; return (Object.keys(w) as (keyof Look)[]).every(k => (KEEP as readonly string[]).includes(k) || w[k] === l[k]) })?.name
