import { MORSE } from './morse.ts'

/** Test tone and sidetone: key envelope as on and off lengths in ms. */
export function keying(text: string, wpm: number): { on: number; off: number }[] {
  const d = 1200 / wpm, out: { on: number; off: number }[] = []
  for (const c of text.toUpperCase()) {
    if (c === ' ') { if (out.length) out.at(-1)!.off += 4 * d; continue }
    for (const e of MORSE[c] ?? '') out.push({ on: e === '-' ? 3 * d : d, off: d })
    if (MORSE[c] && out.length) out.at(-1)!.off += 2 * d
  }
  return out
}
