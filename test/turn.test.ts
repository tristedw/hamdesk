import { describe, expect, it } from 'vitest'
import { GAP, Turn } from '../src/ui/turn.ts'

function knob() {
  let t = 1000
  const sent: [number, number][] = [], seen: number[] = [], k = new Turn({ now: () => t, send: hz => { sent.push([t, hz]) }, show: hz => { seen.push(hz) }, done: () => {} })
  const run = (ms = 5000) => { for (const e = t + ms; t < e && k.live;) { t += 16; k.frame() } }
  return { k, sent, seen, run, wait: (ms: number) => { t += ms } }
}
describe('tuning knob', () => {
  it('goes fine when slow and far when fast, both ways', () => {
    const a = knob(); for (let n = 0; n < 40; n++) { a.k.drag(14025000, 1, 3); a.wait(16); a.k.frame() } a.run()
    expect(a.seen.at(-1)! - 14025000).toBeGreaterThan(100); expect(a.seen.at(-1)! - 14025000).toBeLessThan(400)
    const b = knob(); for (let n = 0; n < 20; n++) { b.k.drag(14025000, -20, 3); b.wait(16); b.k.frame() } b.run()
    expect(14025000 - b.seen.at(-1)!).toBeGreaterThan(5000)
  })
  it('sends a few of the steps and always the one it stops on', () => {
    const a = knob(); for (let n = 0; n < 120; n++) { a.k.drag(14025000, 6, 3); a.wait(8); a.k.frame() } a.run()
    for (let n = 1; n < a.sent.length; n++) expect(a.sent[n][0] - a.sent[n - 1][0]).toBeGreaterThanOrEqual(GAP)
    expect(a.sent.at(-1)![1]).toBe(a.seen.at(-1)); expect(a.sent.at(-1)![1]).toBe(a.k.end); expect(a.k.live).toBe(false); expect(a.sent.every(([, f]) => f % 10 === 0)).toBe(true)
  })
  it('never jumps or runs backwards on the way', () => {
    const a = knob(); for (let n = 0; n < 8; n++) { a.k.notch(14200000, 1, 100); a.wait(30); a.k.frame() } a.run()
    for (let n = 1; n < a.seen.length; n++) { const d = a.seen[n] - a.seen[n - 1]; expect(d).toBeGreaterThanOrEqual(0); expect(d).toBeLessThan(900) }
  })
  it('one click is one step', () => { const a = knob(); a.k.notch(14200000, -1, 100); a.run(); expect(a.sent.at(-1)![1]).toBe(14199900) })
})
