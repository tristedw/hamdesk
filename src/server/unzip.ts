import path from 'node:path'
import zlib from 'node:zlib'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type nodeFs from 'node:fs'

const CRC = zlib.crc32
/** Unpacks a zip a piece at a time so the radio and keyer keep running. Keeps links and run permissions. */
export async function unzip(fs: typeof nodeFs, zip: string, to: string) {
  const f = await fs.promises.open(zip, 'r')
  try {
    const size = (await f.stat()).size, tail = Buffer.alloc(Math.min(size, 65557))
    await f.read(tail, 0, tail.length, size - tail.length)
    const e = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
    if (e < 0) throw new Error('The download is not a zip file')
    const n = tail.readUInt16LE(e + 10), dir = Buffer.alloc(tail.readUInt32LE(e + 12))
    await f.read(dir, 0, dir.length, tail.readUInt32LE(e + 16))
    const root = path.resolve(to), links: [string, string][] = []
    const inside = (p: string) => p === root || p.startsWith(root + path.sep)
    for (let i = 0, p = 0; i < n; i++) {
      if (dir.readUInt32LE(p) !== 0x02014b50) throw new Error('The zip file is damaged')
      const how = dir.readUInt16LE(p + 10), crc = dir.readUInt32LE(p + 16), packed = dir.readUInt32LE(p + 20), full = dir.readUInt32LE(p + 24), nl = dir.readUInt16LE(p + 28), mode = dir.readUInt32LE(p + 38) >>> 16, at = dir.readUInt32LE(p + 42)
      const name = dir.toString('utf8', p + 46, p + 46 + nl), out = path.resolve(root, name)
      p += 46 + nl + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32)
      if (!inside(out) || name.includes('\\')) throw new Error('The zip file has a bad path in it')
      if (name.endsWith('/')) { await fs.promises.mkdir(out, { recursive: true }); continue }
      const h = Buffer.alloc(30)
      await f.read(h, 0, 30, at)
      const start = at + 30 + h.readUInt16LE(26) + h.readUInt16LE(28)
      if (how !== 0 && how !== 8) throw new Error('The zip file uses a packing this cannot read')
      await fs.promises.mkdir(path.dirname(out), { recursive: true })
      if ((mode & 0o170000) === 0o120000) {
        const b = Buffer.alloc(packed); await f.read(b, 0, packed, start)
        const t = (how ? zlib.inflateRawSync(b) : b).toString('utf8')
        if (path.isAbsolute(t) || !inside(path.resolve(path.dirname(out), t))) throw new Error('The zip file has a bad link in it')
        links.push([t, out]); continue
      }
      let sum = 0, len = 0
      const check = new Transform({ transform(c: Buffer, _e, cb) { sum = CRC(c, sum); len += c.length; cb(len > full ? new Error('The zip file is damaged') : null, c) } })
      const w = fs.createWriteStream(out, { mode: mode & 0o777 || 0o644 })
      if (!packed) { w.end(); await new Promise((ok, no) => { w.on('close', ok); w.on('error', no) }) }
      else {
        const r = fs.createReadStream(zip, { start, end: start + packed - 1 })
        if (how) await pipeline(r, zlib.createInflateRaw(), check, w); else await pipeline(r, check, w)
      }
      if (sum !== crc || len !== full) throw new Error('The zip file is damaged')
    }
    // links go in last so no file can be written through one
    for (const [t, out] of links) await fs.promises.symlink(t, out)
  } finally { await f.close() }
}
