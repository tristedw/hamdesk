import { expect, it } from 'vitest'
import { startLine } from '../src/core/start.ts'

it('says where the time of a start went', () => {
  const t = { at: 0, version: '1.0.0', on: 4000, code: 6200, win: 6400, logs: 7100 }
  expect(startLine(null)).toBe('')
  expect(startLine(t)).toBe('')
  expect(startLine({ ...t, ready: 8300 })).toBe('Last start took 8.3 s: 6.2 s before HamDesk could run, 0.9 s for logs and radio, 1.2 s for the screen')
  expect(startLine({ ...t, on: 45, ready: 8300 })).toContain('on for 45 s')
})
