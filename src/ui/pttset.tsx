import { TALK_KEYS, type Settings } from '../core/settings.ts'
import { Chk, Fld } from './bits.tsx'

export function PttSet({ s, set }: { s: Settings; set: (f: (x: Settings) => void) => void }) {
  const t = s.talk
  return <><h3>Push to talk</h3>
    <div className="form">
      <Fld l="Talk key" hint="The Hold to talk button works without one"><select value={t.key} onChange={e => { const v = e.target.value; set(x => { x.talk.key = v }) }}><option value="">None</option>{TALK_KEYS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Fld>
      {t.key && <Fld l="How it works"><select value={t.way} onChange={e => { const v = e.target.value as typeof t.way; set(x => { x.talk.way = v }) }}><option value="hold">Sends while I hold it</option><option value="toggle">Press to start, press to stop</option></select></Fld>}
      <Fld l="Stop sending after"><select value={t.limit} onChange={e => { const v = +e.target.value; set(x => { x.talk.limit = v }) }}>{[30, 60, 120, 180, 300, 600].map(n => <option key={n} value={n}>{n < 60 ? `${n} seconds` : n === 60 ? '1 minute' : `${n / 60} minutes`}</option>)}</select></Fld>
    </div>
    {t.key && <Chk l="Works while another program is in front, Windows only" v={t.anywhere} set={v => set(x => { x.talk.anywhere = v })} />}
  </>
}
