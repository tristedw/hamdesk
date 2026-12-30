/** Times are ms since the program was launched. */
export interface StartTimes {
  /** clock time of the launch */
  at: number; version: string
  /** seconds the computer had been on */
  on: number
  /** our first line ran, all before it is Windows and the virus scanner */
  code: number
  /** window on screen */
  win?: number
  /** logs open and ports asked for */
  logs?: number
  /** everything on the screen */
  ready?: number
}
const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`
/** One line for the settings page. Empty until the start is over. */
export function startLine(t: StartTimes | null | undefined) {
  if (!t?.ready) return ''
  const logs = t.logs ?? t.code
  return `Last start took ${s(t.ready)}: ${s(t.code)} before HamDesk could run, ${s(logs - t.code)} for logs and radio, ${s(t.ready - logs)} for the screen${t.on < 300 ? `. The computer had been on for ${Math.round(t.on)} s` : ''}`
}
