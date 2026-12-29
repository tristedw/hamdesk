import { describe, expect, it } from 'vitest'
import { defaults, merge } from '../src/core/settings.ts'
import { DEFAULTS } from '../src/core/messages.ts'
import { SETUPS, inkOn, wear, wearing } from '../src/ui/look.ts'
import { sayFreq, spell } from '../src/ui/say.ts'

describe('looks', () => {
  it('a set of looks replaces the last one and leaves the layout alone', () => {
    const s = defaults(DEFAULTS)
    s.look.screens = ['Radio']; s.look.clock = 'both'
    wear(s, SETUPS.find(x => x.name === 'Easy to see')!.look)
    expect(s.look).toMatchObject({ contrast: 'high', big: true, screens: ['Radio'], clock: 'both' })
    expect(wearing(s.look)).toBe('Easy to see')
    wear(s, SETUPS.find(x => x.name === 'Dark site')!.look)
    expect(s.look).toMatchObject({ theme: 'night', big: false, contrast: 'normal', scale: 1 })
    s.look.bold = true
    expect(wearing(s.look)).toBeUndefined()
  })
  it('settings from an older version get the new choices', () => {
    const s = merge(defaults(DEFAULTS), { look: { theme: 'dark', scale: 1.15, density: 'compact', colors: {}, clock: 'utc' } })
    expect(s.look).toMatchObject({ theme: 'dark', scale: 1.15, side: 'left', dial: 'auto' })
    expect(s.access.speak).toBe(false)
  })
  it('picks readable ink', () => { expect(inkOn('#23456e')).toBe('#ffffff'); expect(inkOn('#f0c25a')).toBe('#14201f') })
})
describe('speech', () => {
  it('reads frequencies', () => { expect(sayFreq(14025500)).toBe('14 0 25 point 5'); expect(sayFreq(14005000)).toBe('14 0 0 5'); expect(sayFreq(21255000)).toBe('21 255'); expect(sayFreq(1840000)).toBe('1 840') })
  it('spells calls', () => { expect(spell('K1AB/7', false)).toBe('K 1 A B stroke 7'); expect(spell('K1AB', true)).toBe('kilo 1 alpha bravo') })
})
