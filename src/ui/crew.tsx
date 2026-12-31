import { useEffect, useRef } from 'react'
import { fail, toast, useS } from './store.ts'
import { rpc } from './rpc.ts'
import type { Crowd, TurnAsk } from '../core/station.ts'
import './crew.css'

export const turn = (q: TurnAsk) => { rpc.farTurn(q).catch(fail) }
export const names = (all: string[]) => { const l = all.map(x => (x === 'The owner' ? 'the owner' : x)); return l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` }
/** Someone else operates and we listen in. */
export const listens = (c?: Crowd) => !!c && c.op > 0 && c.op !== c.me

/** Who has the station's radio, and how to get it. Only there when there is something to say. */
export function Crew() {
  const c = useS(s => (s.far.s === 'on' ? s.far.crowd : undefined)), owner = useS(s => s.far.owner !== false), told = useRef(new Set<number>())
  const ask = c && c.op === c.me ? c.list.filter(x => x.asks && x.id !== c.me) : []
  useEffect(() => {
    for (const x of ask) if (!told.current.has(x.id)) toast(`${x.name} asks for control`, 'info', { label: 'Hand over', run: () => turn({ do: 'give', id: x.id }) })
    told.current = new Set(ask.map(x => x.id))
  }, [ask.map(x => x.id).join()])
  if (!c) return null
  const mine = c.op === c.me, op = c.list.find(x => x.id === c.op), rest = c.list.filter(x => x.id !== c.me && x.id !== c.op).map(x => x.name), asked = c.list.find(x => x.id === c.me)?.asks
  if (mine && !rest.length) return null
  if (mine) return <div className={'crew' + (ask.length || c.soon ? ' now' : '')} role="status">
    {c.soon ? <><b>You did nothing for a while</b><span>Control goes free in a moment.</span><button className="b sm main" onClick={() => turn({ do: 'stay' })}>Keep control</button></>
      : ask[0] ? <><b>{ask[0].name} asks for control</b>{ask.length > 1 && <span>{names(ask.slice(1).map(x => x.name))} too</span>}<button className="b sm main" onClick={() => turn({ do: 'give', id: ask[0].id })}>Hand over</button><button className="b sm" onClick={() => turn({ do: 'no', id: ask[0].id })}>Not now</button></>
        : <><b>You have control</b><span className="cut">Listening in: {names(rest)}</span><button className="b sm" onClick={() => turn({ do: 'free' })}>Just listen in</button></>}
  </div>
  return <div className={'crew' + (op && c.tx ? ' air' : '')} role="status">
    <b className="cut">{op ? `${op.name} is ${c.tx ? 'sending' : 'operating'}` : 'Nobody is operating'}</b>
    <span className="cut">{op ? `You listen in${rest.length ? ` with ${names(rest)}` : ''}` : 'Whoever touches the radio first has control'}</span>
    {op && (asked ? <><span>You asked for control, waiting for an answer</span><button className="b sm" onClick={() => turn({ do: 'cancel' })}>Never mind</button></> : <button className={'b sm' + (owner ? '' : ' main')} onClick={() => turn({ do: 'ask' })}>Ask for control</button>)}
    {(owner || !op) && <button className="b sm main" onClick={() => turn({ do: 'take' })}>Take control</button>}
  </div>
}
