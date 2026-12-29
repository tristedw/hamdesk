import type { Ctl } from '../core/control.ts'
import { TONES } from '../core/control.ts'

/** A control and how to say it to one kind of radio. */
export interface Drv extends Ctl {
  /** what asks for it, the answer starts the same way */
  ask?: string | number[]
  /** digits, or bytes on an Icom */
  d?: number
  enc?: (v: number) => string | number[]
  dec?: (rest: string) => number
  /** what a button sends */
  send?: string | number[]
}
type X = Partial<Drv>
const sw = (id: string, l: string, g: Ctl['g'], ask: Drv['ask'], d = 1, x: X = {}): Drv => ({ id, l, g, k: 'sw', ask, d, min: 0, max: 1, ...x })
const lvl = (id: string, l: string, g: Ctl['g'], ask: Drv['ask'], d: number, min: number, max: number, unit = '%', x: X = {}): Drv => ({ id, l, g, k: 'lvl', ask, d, min, max, step: 1, unit, ...x })
const pick = (id: string, l: string, g: Ctl['g'], ask: Drv['ask'], opts: [number, string][], d = 1, x: X = {}): Drv => ({ id, l, g, k: 'pick', ask, d, opts, ...x })
const act = (id: string, l: string, g: Ctl['g'], send: Drv['send'], x: X = {}): Drv => ({ id, l, g, k: 'do', send, ...x })
const pad = (v: number, d: number) => String(Math.round(Math.abs(v))).padStart(d, '0')

export const encode = (d: Drv, v: number): string | number[] => {
  if (d.enc) return d.enc(v)
  if (typeof d.ask === 'string') return d.ask + pad(v, d.d ?? 1) + ';'
  const s = pad(v, (d.d ?? 1) * 2)
  return [...d.ask!, ...s.match(/../g)!.map(h => parseInt(h, 16))]
}
export const decode = (d: Drv, rest: string) => (d.dec ? d.dec(rest) : /^\d+/.test(rest) ? +rest.slice(0, (d.d ?? rest.length) * (typeof d.ask === 'string' ? 1 : 2)) : NaN)

// ---- Yaesu
const agcY = pick('agc', 'AGC', 'rx', 'GT0', [[4, 'Auto'], [1, 'Fast'], [3, 'Slow'], [0, 'Off']], 1, { dec: s => (({ 2: 3, 5: 4, 6: 4 }) as Record<string, number>)[s[0]] ?? +s[0] })
const NOTCH = [sw('notch', 'Notch', 'filter', 'BP00', 3), lvl('notchf', 'Notch at', 'filter', 'BP01', 3, 1, 400, 'Hz', { mul: 10, of: 'notch' })]
const TUNER = [sw('atu', 'Tuner', 'tx', 'AC', 3, { enc: v => `AC00${v};`, dec: s => (+s > 0 ? 1 : 0) }), act('tune', 'Tune', 'tx', 'AC002;', { tx: true, hint: 'Sends a carrier while the tuner finds a match' })]
const CWY = [lvl('ks', 'Speed', 'cw', 'KS', 3, 4, 60, 'wpm'), sw('kr', 'Keyer', 'cw', 'KR'), sw('bk', 'Break-in', 'cw', 'BI'), lvl('sd', 'Delay', 'cw', 'SD', 4, 30, 3000, 'ms', { step: 10 }), sw('spot', 'Spot tone', 'cw', 'CS')]
const FMY = [pick('ct', 'Tone', 'fm', 'CT0', [[0, 'Off'], [2, 'Send'], [1, 'Squelch']]), pick('shift', 'Shift', 'fm', 'OS0', [[0, 'Simplex'], [1, 'Plus'], [2, 'Minus']])]
const VOX = [sw('vox', 'VOX', 'tx', 'VX'), lvl('voxd', 'VOX delay', 'tx', 'VD', 4, 100, 3000, 'ms', { step: 100, of: 'vox' })]
const VFOY = [act('copy', 'A=B', 'dial', 'VV;', { hint: 'Copy this VFO to the other one' }), act('bandup', 'Band up', 'dial', 'BU0;'), act('banddn', 'Band down', 'dial', 'BD0;'), sw('lock', 'Lock', 'dial', 'LK')]

export const FT450: Drv[] = [
  lvl('af', 'Volume', 'rx', 'AG0', 3, 0, 255), lvl('rf', 'RF gain', 'rx', 'RG0', 3, 0, 255), lvl('sql', 'Squelch', 'rx', 'SQ0', 3, 0, 255), agcY,
  sw('pre', 'Preamp', 'rx', 'PA0', 1, { hint: 'Off is what the radio calls IPO' }), sw('att', 'Attenuator', 'rx', 'RA0', 1, { hint: '20 dB' }), sw('nb', 'Noise blanker', 'rx', 'NB0'), sw('nr', 'Noise reduction', 'rx', 'NR0'), lvl('nrl', 'Reduction', 'rx', 'RL0', 2, 1, 11, '', { of: 'nr' }),
  pick('width', 'Width', 'filter', 'SH0', [[0, 'Narrow'], [16, 'Normal'], [31, 'Wide']], 2, { dec: s => { const n = +s.slice(0, 2); return n < 11 ? 0 : n < 22 ? 16 : 31 } }), sw('nar', 'Narrow', 'filter', 'NA0'),
  lvl('ifs', 'Shift', 'filter', 'IS0', 4, -1000, 1000, 'Hz', { step: 20, enc: v => `IS0${v < 0 ? '-' : '+'}${pad(v, 4)};`, dec: s => parseInt(s, 10) }), ...NOTCH,
  pick('con', 'Contour', 'filter', 'CO00', [[-2, '-12'], [-1, '-6'], [0, 'Off'], [1, '+6'], [2, '+12']], 2, { enc: v => `CO00${v < 0 ? v : pad(v, 2)};`, dec: s => parseInt(s, 10), hint: 'dB' }), lvl('conf', 'Contour at', 'filter', 'CO01', 2, 1, 32, 'Hz', { log: [250, 4000], of: 'con' }),
  lvl('pwr', 'Power', 'tx', 'PC', 3, 5, 100, 'W'), lvl('mic', 'Mic gain', 'tx', 'MG', 3, 0, 255), ...TUNER, ...VOX, lvl('voxg', 'VOX gain', 'tx', 'VG', 3, 0, 255, '%', { of: 'vox' }), sw('mon', 'Monitor', 'tx', 'ML0', 3), pick('ms', 'Meter on the radio', 'tx', 'MS', [[2, 'Power'], [1, 'ALC'], [3, 'SWR']]), { id: 'hiswr', l: 'High SWR', g: 'tx', k: 'lamp', ask: 'RI0', d: 1 },
  act('pb1', 'Send voice 1', 'tx', 'PB1;', { tx: true }), act('pb2', 'Send voice 2', 'tx', 'PB2;', { tx: true }), sw('txw', 'Listen on TX', 'tx', 'TS', 1, { hint: 'Hear the transmit frequency while in split' }),
  ...CWY, pick('kp', 'Pitch', 'cw', 'KP', [[2, '400'], [4, '500'], [6, '600'], [8, '700'], [10, '800']], 2, { hint: 'Hz', dec: s => Math.min(10, Math.max(2, Math.ceil(+s.slice(0, 2) / 2) * 2)) }), act('bc1', 'Send text 1', 'cw', 'KY6;', { tx: true }), act('bc2', 'Send text 2', 'cw', 'KY7;', { tx: true }), act('bc3', 'Send text 3', 'cw', 'KY8;', { tx: true }),
  ...FMY, pick('tone', 'Tone frequency', 'fm', 'CN0', TONES.map((t, i) => [i, t.toFixed(1)]), 2, { unit: 'Hz' }),
  ...VFOY, act('vm', 'V/M', 'dial', 'VM;', { hint: 'VFO or memory' }), act('qsplit', 'Quick split', 'dial', 'QS;'), act('qi', 'Store quick', 'dial', 'QI;'), act('qr', 'Recall quick', 'dial', 'QR;'), act('chup', 'Channel up', 'dial', 'CH0;'), act('chdn', 'Channel down', 'dial', 'CH1;'), sw('fastd', 'Fast dial', 'dial', 'FS'), lvl('dim', 'Display light', 'dial', 'DA', 2, 0, 8, '', { enc: v => `DA${pad(v, 2)}00;` }), pick('scan', "Radio's own scan", 'dial', 'SC', [[2, 'Down'], [0, 'Off'], [1, 'Up']]),
]
/** FT-950 and later. Anything a model does not have, it refuses, and then it is not shown. */
export const YAESU: Drv[] = [
  lvl('af', 'Volume', 'rx', 'AG0', 3, 0, 255), lvl('rf', 'RF gain', 'rx', 'RG0', 3, 0, 255), lvl('sql', 'Squelch', 'rx', 'SQ0', 3, 0, 100), agcY, pick('pre', 'Preamp', 'rx', 'PA0', [[0, 'Off'], [1, '1'], [2, '2']]), pick('att', 'Attenuator', 'rx', 'RA0', [[0, 'Off'], [1, '6 dB'], [2, '12 dB'], [3, '18 dB']]), sw('nb', 'Noise blanker', 'rx', 'NB0'), sw('nr', 'Noise reduction', 'rx', 'NR0'), lvl('nrl', 'Reduction', 'rx', 'RL0', 2, 1, 15, '', { of: 'nr' }), sw('an', 'Auto notch', 'rx', 'BC0'),
  sw('nar', 'Narrow', 'filter', 'NA0'), ...NOTCH.map(d => (d.id === 'notchf' ? { ...d, max: 320 } : d)),
  lvl('pwr', 'Power', 'tx', 'PC', 3, 5, 100, 'W'), lvl('mic', 'Mic gain', 'tx', 'MG', 3, 0, 100), ...TUNER, ...VOX, lvl('voxg', 'VOX gain', 'tx', 'VG', 3, 0, 100, '%', { of: 'vox' }),
  ...CWY, lvl('kp', 'Pitch', 'cw', 'KP', 2, 0, 75, 'Hz', { enc: v => `KP${pad((v - 300) / 10, 2)};`, dec: s => +s.slice(0, 2) * 10 + 300, min: 300, max: 1050, step: 10 }), ...FMY, act('ab', 'A=B', 'dial', 'AB;'), ...VFOY.slice(1), act('qsplit', 'Quick split', 'dial', 'QS;'), act('qi', 'Store quick', 'dial', 'QI;'), act('qr', 'Recall quick', 'dial', 'QR;'),
]
// ---- Kenwood and Elecraft
export const KENWOOD: Drv[] = [
  lvl('af', 'Volume', 'rx', 'AG0', 3, 0, 255), lvl('rf', 'RF gain', 'rx', 'RG', 3, 0, 255), lvl('sql', 'Squelch', 'rx', 'SQ0', 3, 0, 255), sw('pre', 'Preamp', 'rx', 'PA'), sw('nb', 'Noise blanker', 'rx', 'NB'), pick('nr', 'Noise reduction', 'rx', 'NR', [[0, 'Off'], [1, '1'], [2, '2']]), lvl('nrl', 'Reduction', 'rx', 'RL', 2, 1, 10, '', { of: 'nr' }), pick('an', 'Notch', 'filter', 'NT', [[0, 'Off'], [1, 'Auto'], [2, 'Manual']]),
  lvl('pwr', 'Power', 'tx', 'PC', 3, 5, 100, 'W'), lvl('mic', 'Mic gain', 'tx', 'MG', 3, 0, 100), sw('proc', 'Processor', 'tx', 'PR'), sw('vox', 'VOX', 'tx', 'VX'), lvl('voxd', 'VOX delay', 'tx', 'VD', 4, 0, 3000, 'ms', { step: 150, of: 'vox' }), act('tune', 'Tune', 'tx', 'AC111;', { tx: true, hint: 'Sends a carrier while the tuner finds a match' }), lvl('ks', 'Speed', 'cw', 'KS', 3, 4, 60, 'wpm'), sw('lock', 'Lock', 'dial', 'LK', 1, { enc: v => `LK${v}0;` }), act('copy', 'A=B', 'dial', 'VV;'),
]
export const ELECRAFT: Drv[] = [
  lvl('af', 'Volume', 'rx', 'AG', 3, 0, 255), sw('pre', 'Preamp', 'rx', 'PA'), sw('att', 'Attenuator', 'rx', 'RA', 2, { enc: v => `RA${v ? 10 : '00'};`, dec: s => (+s > 0 ? 1 : 0) }), sw('nb', 'Noise blanker', 'rx', 'NB'), pick('agc', 'AGC', 'rx', 'GT', [[2, 'Fast'], [4, 'Slow']], 3), lvl('sql', 'Squelch', 'rx', 'SQ', 3, 0, 29, ''), lvl('bw', 'Width', 'filter', 'BW', 4, 5, 400, 'Hz', { mul: 10 }),
  lvl('pwr', 'Power', 'tx', 'PC', 3, 0, 100, 'W'), lvl('mic', 'Mic gain', 'tx', 'MG', 3, 0, 60, ''), sw('vox', 'VOX', 'tx', 'VX'), act('tune', 'Tune', 'tx', 'SWT20;', { tx: true }), lvl('ks', 'Speed', 'cw', 'KS', 3, 8, 50, 'wpm'), sw('lock', 'Lock', 'dial', 'LK'), act('copy', 'A=B', 'dial', 'SWT13;'),
]
// ---- Icom, levels are 0 to 255 in two bytes
const L = (id: string, l: string, g: Ctl['g'], n: number, x: X = {}) => lvl(id, l, g, [0x14, n], 2, 0, 255, '%', x)
const S = (id: string, l: string, g: Ctl['g'], n: number, x: X = {}) => sw(id, l, g, [0x16, n], 1, x)
export const ICOM: Drv[] = [
  L('af', 'Volume', 'rx', 0x01), L('rf', 'RF gain', 'rx', 0x02), L('sql', 'Squelch', 'rx', 0x03), pick('agc', 'AGC', 'rx', [0x16, 0x12], [[1, 'Fast'], [2, 'Mid'], [3, 'Slow']]), pick('pre', 'Preamp', 'rx', [0x16, 0x02], [[0, 'Off'], [1, '1'], [2, '2']]), sw('att', 'Attenuator', 'rx', [0x11], 1, { enc: v => [0x11, v ? 0x20 : 0], dec: s => (+s > 0 ? 1 : 0) }), S('nb', 'Noise blanker', 'rx', 0x22), S('nr', 'Noise reduction', 'rx', 0x40), L('nrl', 'Reduction', 'rx', 0x06, { of: 'nr' }), S('an', 'Auto notch', 'rx', 0x41),
  L('pbt1', 'Passband 1', 'filter', 0x07), L('pbt2', 'Passband 2', 'filter', 0x08), S('notch', 'Notch', 'filter', 0x48), L('notchf', 'Notch at', 'filter', 0x0d, { of: 'notch' }),
  L('pwr', 'Power', 'tx', 0x0a), L('mic', 'Mic gain', 'tx', 0x0b), S('proc', 'Compressor', 'tx', 0x44), L('procl', 'Compression', 'tx', 0x0e, { of: 'proc' }), S('vox', 'VOX', 'tx', 0x46), L('voxg', 'VOX gain', 'tx', 0x16, { of: 'vox' }), S('mon', 'Monitor', 'tx', 0x45), sw('atu', 'Tuner', 'tx', [0x1c, 0x01], 1, { dec: s => (+s > 0 ? 1 : 0) }), act('tune', 'Tune', 'tx', [0x1c, 0x01, 2], { tx: true, hint: 'Sends a carrier while the tuner finds a match' }),
  pick('bk', 'Break-in', 'cw', [0x16, 0x47], [[0, 'Off'], [1, 'Semi'], [2, 'Full']]), L('kp', 'Pitch', 'cw', 0x09), S('ct', 'Send tone', 'fm', 0x42), S('ts', 'Tone squelch', 'fm', 0x43), act('copy', 'A=B', 'dial', [0x07, 0xa0]), S('lock', 'Lock', 'dial', 0x50),
]
