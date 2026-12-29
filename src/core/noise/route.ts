export interface Dev { deviceId: string; groupId: string; kind: string; label: string }
export interface NoiseSet {
  /** listening, and starts by itself with the app */
  on: boolean
  /** off lets the sound through as it is */
  filter: boolean
  mode: 'auto' | 'ssb' | 'cw'; strength: number; notch: boolean; in: string; ch: 'both' | 'left' | 'right'; out: string; volume: number; mute: boolean; muteTx: boolean
}
export const noiseDefaults = (): NoiseSet => ({ on: false, filter: true, mode: 'auto', strength: 0.85, notch: true, in: '', ch: 'both', out: '', volume: 50, mute: false, muteTx: false })

const RADIO = /usb audio codec|scu-?17|signalink|digirig|rigblaster|microham|\b(icom|yaesu|kenwood|elecraft)\b|\bftdx|\bft-?\d{3}|\bic-?\d{3,4}/i
/** True when sound sent there would end up in the radio and could go on the air. */
export function intoRadio(out: string, devs: Dev[], radio: string[]): boolean {
  const outs = devs.filter(d => d.kind === 'audiooutput'), d = outs.find(x => x.deviceId === (out || 'default')) ?? (out ? undefined : outs[0])
  if (!d) return false
  const same = outs.filter(x => x === d || (d.deviceId === 'default' && x.groupId === d.groupId))
  if (same.some(x => radio.filter(Boolean).includes(x.deviceId))) return true
  if (out) return false
  // Linux does not say which one the default is, so any radio in the list counts
  const maybe = same.length > 1 || d.deviceId !== 'default' ? same : outs
  return maybe.some(x => RADIO.test(x.label) || radio.filter(Boolean).includes(x.deviceId))
}
/** 50 is as loud as the input, 100 is four times that. */
export const gainOf = (v: number) => (v / 100) ** 2 * 4
