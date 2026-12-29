import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fromHamdb, fromHamqth, fromQrz, homeCall, qrzPage } from '../src/core/callbook.ts'
import { Callbook, type Seal } from '../src/server/callbook.ts'
import { Store } from '../src/server/store.ts'

const qrz = (call: string, x = '') => `<?xml version="1.0"?><QRZDatabase version="1.34"><Callsign><call>${call}</call><fname>Jos&#233;</fname><name>O&apos;Neil</name><addr1>1 Secret St</addr1><addr2>Madrid</addr2><country>Spain</country>${x}</Callsign><Session><Key>k1</Key><SubExp>non-subscriber</SubExp></Session></QRZDatabase>`
const ses = (x: string) => `<QRZDatabase><Session>${x}</Session></QRZDatabase>`
const db = (call: string, o = {}) => JSON.stringify({ hamdb: { callsign: { call, fname: 'HIRAM', mi: 'P', name: 'MAXIM', suffix: '', addr1: '225 MAIN ST', addr2: 'NEWINGTON', state: 'CT', country: 'United States', grid: 'FN31pr', ...o } } })
const open: (() => void)[] = []
afterEach(() => { for (const f of open.splice(0).reverse()) f() })
function book(ask: (u: string) => string, seal?: Seal, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-'))) {
  const st = new Store(path.join(dir, 'a.db')), b = new Callbook(dir, '1.0', st.book, seal), urls: string[] = []
  open.push(() => st.close())
  b.ask = async u => { urls.push(u); return ask(u) }
  return { b, urls, dir, st }
}

describe('callbook', () => {
  it('reads the answers', () => {
    expect(fromQrz(qrz('EA4X', '<grid>in80dk</grid>'))).toEqual({ src: 'QRZ', call: 'EA4X', name: "José O'Neil", town: 'Madrid', state: '', country: 'Spain', grid: 'IN80dk' })
    expect(fromHamqth('<HamQTH><search><callsign>ok7an</callsign><nick>Petr</nick><qth>Neratovice</qth><country>Czech Republic</country><grid>jo70gg</grid></search></HamQTH>')).toMatchObject({ call: 'OK7AN', name: 'Petr', town: 'Neratovice', grid: 'JO70gg' })
    expect(fromHamdb(db('W1AW'))).toMatchObject({ name: 'Hiram P Maxim', town: 'Newington', state: 'CT' })
    expect(fromHamdb(db('W1AW', { fname: '', mi: '', name: 'ARRL HQ' }))?.name).toBe('ARRL HQ')
    expect(fromHamdb(db('NOT_FOUND'))).toBeNull()
  })
  it('home call', () => { expect(['VE7TXK/W7', 'DL/K1ABC/P', 'K1ABC', 'ABC'].map(homeCall)).toEqual(['VE7TXK', 'K1ABC', 'K1ABC', '']); expect(qrzPage('DL/K1ABC')).toBe('https://www.qrz.com/db/K1ABC') })
  it('works without a login where it can, and asks once', async () => {
    const { b, urls } = book(() => db('W1AW'))
    const [x, y] = await Promise.all([b.look('W1AW'), b.look('W1AW/4')])
    expect(x).toEqual(y); expect(x).toMatchObject({ s: 'ok', c: { src: 'HamDB' } })
    await b.look('W1AW'); expect(urls).toHaveLength(1)
    expect(await b.look('EA4X')).toEqual({ s: 'login' }); expect(urls).toHaveLength(1)
  })
  it('QRZ signs in once, and a new session follows an old one', async () => {
    let keys = 0, dead = false
    const { b, urls } = book(u => { if (u.includes('username=')) { dead = false; return ses(`<Key>k${++keys}</Key><SubExp>non-subscriber</SubExp>`) } return dead ? ses('<Error>Username / password required</Error>') : qrz(u.match(/callsign=(\w+)/)![1]) })
    expect((await b.login('qrz', 'VE7TXK', 'p&w;1')).qrz).toMatchObject({ s: 'ok', user: 'VE7TXK' })
    expect(urls[0]).toContain('password=p%26w%3B1')
    expect(await b.look('EA4X')).toMatchObject({ s: 'ok', c: { src: 'QRZ' } }); expect(keys).toBe(1)
    dead = true
    expect(await b.look('EA5X')).toMatchObject({ s: 'ok' }); expect(keys).toBe(2)
  })
  it('a free account gets its grid from HamDB', async () => {
    const { b } = book(u => (u.includes('hamdb') ? db('W1AW') : u.includes('username=') ? ses('<Key>k</Key>') : qrz('W1AW')))
    await b.login('qrz', 'A', 'b')
    expect(await b.look('W1AW')).toMatchObject({ c: { src: 'QRZ', grid: 'FN31pr' } })
  })
  it('a wrong password is tried once', async () => {
    const { b, urls } = book(() => ses('<Error>Username/password incorrect </Error>'))
    expect((await b.login('qrz', 'A', 'secret')).qrz).toMatchObject({ s: 'bad' })
    expect(await b.look('EA4X')).toEqual({ s: 'fail' }); expect(await b.look('EA5X')).toEqual({ s: 'fail' })
    expect(urls).toHaveLength(1)
  })
  it('falls back to HamQTH, and says when nobody has it', async () => {
    const { b, urls } = book(u => (u.includes('username=') ? ses('<Key>k</Key>') : u.includes('qrz') ? ses('<Error>Not found: X</Error><Key>k</Key>') : u.includes('&p=') ? '<session_id>s</session_id>' : u.includes('OK7AN') ? '<search><callsign>ok7an</callsign><nick>Petr</nick></search>' : '<error>Callsign not found</error>'))
    await b.login('qrz', 'A', 'b'); await b.login('hamqth', 'A', 'b')
    expect(await b.look('OK7AN')).toMatchObject({ c: { src: 'HamQTH' } })
    expect(await b.look('EA4X')).toEqual({ s: 'none' })
    const n = urls.length; await b.look('EA4X'); expect(urls).toHaveLength(n)
  })
  it('offline gives the old answer, or says so, and never shows the address', async () => {
    let up = true
    const { b, st } = book(u => { if (!up) throw new Error('fetch failed ' + u); return u.includes('username=') ? ses('<Key>k</Key>') : qrz('EA4X') })
    await b.login('qrz', 'A', 'secret'); await b.look('EA4X')
    st.book.put(0, st.book.get('EA4X')!.c); up = false
    expect(await b.look('EA4X')).toMatchObject({ s: 'ok' }); expect(await b.look('EA5X')).toEqual({ s: 'fail' })
    expect(JSON.stringify(b.states())).not.toContain('secret')
  })
  it('keeps logins in their own file, locked when it can be', async () => {
    const ask = () => ses('<Key>k</Key>'), a = book(ask), f = path.join(a.dir, 'logins.json')
    await a.b.login('qrz', 'VE7TXK', 'secret')
    if (process.platform !== 'win32') expect(fs.statSync(f).mode & 0o777).toBe(0o600)
    expect(new Callbook(a.dir, '1', a.st.book).states().qrz).toMatchObject({ user: 'VE7TXK', s: 'idle' })
    await a.b.login('qrz', '', ''); expect(fs.readFileSync(f, 'utf8')).not.toContain('secret'); expect(a.b.states().qrz.s).toBe('off')
    const seal = { lock: (s: string) => Buffer.from(s).toString('hex'), open: (s: string) => Buffer.from(s, 'hex').toString() }, z = book(ask, seal)
    await z.b.login('hamqth', 'X', 'secret').catch(() => {})
    expect(fs.readFileSync(path.join(z.dir, 'logins.json'), 'utf8')).not.toContain('secret')
    expect(new Callbook(z.dir, '1', z.st.book, seal).states().hamqth.user).toBe('X')
  })
})
