const w = (s: string) => s.trim().split(/\s+/)

export const STATES = w('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY')
export const STATES48 = STATES.filter(s => s !== 'AK' && s !== 'HI')
export const PROVS = w('AB BC MB NB NL NS NT NU ON PE QC SK YT')
export const XE_STATES = w('AGS BAC BCS CAM CHI CHH CMX COA COL DGO EMX GRO GTO HGO JAL MIC MOR NAY NLE OAX PUE QRO QUI SIN SLP SON TAB TAM TLX VER YUC ZAC')
export const ARRL_SECTIONS = w(`CT EMA ME NH RI VT WMA ENY NLI NNJ NNY SNJ WNY DE EPA MDC WPA AL GA KY NC NFL SC SFL WCF TN VA PR VI
 AR LA MS NM NTX OK STX WTX EB LAX ORG SB SCV SDG SF SJV SV PAC AZ EWA ID MT NV OR UT WWA WY AK MI OH WV IL IN WI CO IA KS MN MO ND NE SD
 AB BC GH MB NB NL NS ONE ONN ONS PE QC SK TER`)
export const SECTION_GROUPS: [string, string[]][] = [
  ['1', w('CT EMA ME NH RI VT WMA')], ['2', w('ENY NLI NNJ NNY SNJ WNY')], ['3', w('DE EPA MDC WPA')],
  ['4', w('AL GA KY NC NFL SC SFL WCF TN VA PR VI')], ['5', w('AR LA MS NM NTX OK STX WTX')],
  ['6', w('EB LAX ORG SB SCV SDG SF SJV SV PAC')], ['7', w('AZ EWA ID MT NV OR UT WWA WY AK')],
  ['8', w('MI OH WV')], ['9', w('IL IN WI')], ['0', w('CO IA KS MN MO ND NE SD')],
  ['VE', w('AB BC GH MB NB NL NS ONE ONN ONS PE QC SK TER')],
]
export const JA_PREF = Array.from({ length: 50 }, (_, i) => String(i + 1).padStart(2, '0'))
export const HB_CANTONS = w('AG AI AR BE BL BS FR GE GL GR JU LU NE NW OW SG SH SO SZ TG TI UR VD VS ZG ZH')
export const PA_PROV = w('DR FL FR GD GR LB NB NH OV UT ZH ZL')
export const SP_PROV = w('B C D F G J K L M O P R S U W Z')
export const EA_PROV = w('A AB AL AV B BA BI BU C CA CC CE CO CR CS CU GC GI GR GU H HU J L LE LO LU M MA ML MU NA O OU P PM PO S SA SE SG SO SS T TE TF TO V VA VI Z ZA')
export const ON_PROV = w('AN BR BW HT LB LG LU NM OV VB WV')
export const LZ_DIST = w('BL BU DO GA HA KA KD LV MN PA PD PK PL RS RZ SF SL SM SN SO SS SZ TA VD VN VR VT YA')
export const YO_DIST = w('AB AR AG BC BH BN BT BV BR BZ BU CS CL CJ CT CV DB DJ GL GR GJ HR HD IL IS IF MM MH MS NT OT PH SM SJ SB SV TR TM TL VS VL VN')
export const W7_STATES = w('AZ ID MT NV OR UT WA WY')
export const NE_STATES = w('CT MA ME NH RI VT')

export const LISTS: Record<string, string[]> = {
  states: STATES, provinces: PROVS, sections: ARRL_SECTIONS, xe: XE_STATES, ja: JA_PREF, hb: HB_CANTONS, pa: PA_PROV, sp: SP_PROV, ea: EA_PROV, on: ON_PROV, lz: LZ_DIST, yo: YO_DIST,
}

const ALIAS: Record<string, string> = { NF: 'NL', NFL: 'NL', LAB: 'NL', LB: 'NL', PEI: 'PE', PQ: 'QC', QUE: 'QC', NWT: 'NT', YUK: 'YT', ALB: 'AB', MAN: 'MB', SASK: 'SK', DC: 'DC' }
export const normState = (s: string) => ALIAS[s] ?? s

/** US state to ARRL section when there is only one choice. */
export const ONE_SECTION: Record<string, string> = Object.fromEntries(
  w('CT ME NH RI VT DE AL GA KY NC SC TN VA AR LA MS NM OK AZ ID MT NV OR UT WY AK MI OH WV IL IN WI CO IA KS MN MO ND NE SD').map(s => [s, s]).concat([['HI', 'PAC'], ['MD', 'MDC'], ['DC', 'MDC']]),
)

/** Section file (.sec): one "ABBR = name" or "ABBR,name" per line, # or ; for comments. */
export function parseSec(txt: string): { code: string; name: string }[] {
  const out: { code: string; name: string }[] = []
  for (const l of txt.split(/\r?\n/)) {
    const s = l.trim()
    if (!s || /^[#;[]/.test(s)) continue
    const m = s.match(/^([A-Za-z0-9/-]+)\s*(?:[=,;\t ]\s*(.*))?$/)
    if (m) out.push({ code: m[1].toUpperCase(), name: (m[2] ?? '').trim() })
  }
  return out
}
