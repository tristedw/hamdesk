/** What the window shows about updates. */
export interface UpdateState {
  /** off: this copy cannot update itself, like the server without a window */
  s: 'off' | 'idle' | 'checking' | 'current' | 'found' | 'getting' | 'ready' | 'manual' | 'error'
  version?: string; pct?: number; notes?: string; url?: string; text?: string; at?: number
  /** set on the first start after an update went in */
  done?: string
  /** when it restarts by itself, set for the last minute before that */
  soon?: number
  /** why it does not restart yet */
  wait?: string
}
export interface Asset { name: string; size: number; digest?: string | null; browser_download_url: string }
export interface Release { tag_name: string; html_url: string; body?: string | null; draft?: boolean; prerelease?: boolean; assets: Asset[] }

const parts = (v: string) => v.trim().match(/^v?(\d+)\.(\d+)(?:\.(\d+))?$/)?.slice(1).map(x => +(x ?? 0))
export const verOf = (tag: string) => parts(tag)?.join('.') ?? ''
/** Is version a newer than b? Anything that is not a plain number version says no. */
export function newer(a: string, b: string) {
  const x = parts(a), y = parts(b)
  if (!x || !y) return false
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}
const OS: Record<string, string> = { win32: 'windows', darwin: 'mac', linux: 'linux' }
/** The zip for this computer, named the way package.mjs names them. */
export const assetFor = (r: Release, platform: string, arch: string) => r.assets.find(a => a.name.toLowerCase().endsWith(`-${OS[platform] ?? platform}-${arch}.zip`))
