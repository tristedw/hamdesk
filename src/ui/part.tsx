import { createContext, useContext, type ReactNode } from 'react'

/** Which tab of a settings page shows. all: every one, for reading out the labels. none: we are in the setup steps. */
export const PartCtx = createContext<{ at: string } | 'all' | null>(null)
/** One tab of a settings page. Outside settings it is a plain section. */
export function Part({ t, children, bare }: { t: string; children: ReactNode; bare?: boolean }) {
  const c = useContext(PartCtx)
  if (c === null) return <>{!bare && <h3>{t}</h3>}{children}</>
  if (c === 'all') return <section data-part={t}>{children}</section>
  return c.at === t ? <>{children}</> : null
}
