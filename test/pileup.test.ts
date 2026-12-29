import { expect, it } from 'vitest'
import { Pileup, exText } from '../src/core/pileup.ts'

const mk = (l: [string, string][], most = l.length) => { let i = 0; return new Pileup({ me: 'K1ABC', most, slow: 25, fast: 25, rnd: () => 0.99, next: () => { const c = l[i++]; return c ? { call: c[0], x: { zone: c[1] }, ex: exText({ zone: c[1] }, true) } : null } }) }
it('runs a pileup', () => {
  const p = mk([['DL1ABC', '14'], ['JA1XYZ', '25'], ['G3TXF', '14']])
  expect(p.heard('CQ TEST K1ABC').map(s => s.text)).toEqual(['DL1ABC', 'JA1XYZ', 'G3TXF'])
  expect(p.heard('JA?').map(s => s.text)).toEqual(['JA1XYZ'])
  expect(p.heard('JA1XYZ 5NN 5').map(s => s.text)).toEqual(['5NN 25'])
  expect(p.heard('AGN').map(s => s.text)).toEqual(['5NN 25'])
  expect(p.check('JA1XYZ', { zone: '25' })).toBeNull()
  expect(p.heard('TU K1ABC').map(s => s.text)).toEqual(['DL1ABC', 'G3TXF'])
})
it('puts a wrong call right and checks the log', () => {
  const p = mk([['DL1ABC', '14']]); p.heard('CQ K1ABC')
  expect(p.heard('DL1ABD 5NN 5').map(s => s.text)).toEqual(['DL1ABC DL1ABC 5NN 14'])
  expect(p.check('DL1ABD', { zone: '14' })).toBe('The call was DL1ABC')
  const o = mk([['DL1ABC', '14']]); o.heard('CQ K1ABC'); o.heard('DL1ABC 5NN 5')
  expect(o.check('DL1ABC', { zone: '15' })).toBe('DL1ABC sent 14, you logged 15')
  expect(o.heard('DL1ABC TU')).toEqual([])
})
it('says nothing when we talk to someone else', () => { const p = mk([['DL1ABC', '14']]); p.heard('CQ K1ABC'); expect(p.heard('W9XYZ 5NN 5')).toEqual([]) })
