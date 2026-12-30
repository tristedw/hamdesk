import { EventEmitter } from 'node:events'
import type { Knob } from '../../core/sdr.ts'

export interface Info { name: string; rate: number; usable: number; lo: number; hi: number; antennas: string[] }
/** bad: a code word and more about it, the source is done after that. */
type Ev = { up: [Info]; iq: [number, number, Float32Array]; over: [boolean]; bad: [string, string]; knobs: [Knob[]]; now: [string] }
/** Anything that can be tuned and gives samples now and then. */
export abstract class Source extends EventEmitter<Ev> {
  protected dead = false
  protected fail(code: string, text = '') { if (this.dead) return; this.close(); this.emit('bad', code, text) }
  abstract tune(hz: number): void
  /** percent, -1 is automatic */
  abstract gain(pct: number): void
  /** samples in one burst, and the pause to the next */
  abstract burst(len: number, ms: number): void
  /** Can it cut out a part itself: its middle, from where it is tuned, and how often to halve the rate. */
  readonly cuts: boolean = false
  cut(_off: number, _halves: number) {}
  /** -1 is automatic */
  knob(_id: string, _v: number) {}
  close() { this.dead = true }
}
/** Takes bursts out of a stream that never stops. */
export class Bursts {
  private buf = new Float32Array(0)
  private have = -1
  private next = 0
  private skip = 0
  len = 8192
  ms = 100
  constructor(private out: (d: Float32Array) => void) {}
  /** Forget what came in, the next samples can still be from before. */
  moved(ms = 150) { this.have = -1; this.skip = Date.now() + ms }
  push(n: number, at: (k: number) => number) {
    if (this.have < 0) { const now = Date.now(); if (now < this.next || now < this.skip) return; this.next = now + this.ms; this.have = 0; this.buf = new Float32Array(this.len * 2) }
    const m = Math.min(n, this.buf.length / 2 - this.have)
    for (let k = 0; k < m * 2; k++) this.buf[this.have * 2 + k] = at(k)
    this.have += m
    if (this.have * 2 >= this.buf.length) { this.have = -1; this.out(this.buf) }
  }
}
