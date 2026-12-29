import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'
import type { KeyerCfg, LptCfg } from '../core/settings.ts'
import { helper } from './helper.ts'
import { Keyer, morsePlan, type Lines } from './keyer.ts'

// Linux has a driver for these ports, it only needs a few calls that perl can make.
// A plain file instead of a port gets every change written down, for the tests.
const PERL = String.raw`
use strict; use Time::HiRes qw(clock_gettime CLOCK_MONOTONIC); use Fcntl; use IO::Handle; $|=1;
my $p=shift; my $real=-c $p; my $f; my $id=shift;
sub now { int(clock_gettime(CLOCK_MONOTONIC)*1e6) }
if ($real) { sysopen($f,$p,O_RDWR) or do { print "E could not open $p, add yourself to the lp group\n"; exit 1 }; ioctl($f,0x708b,0) or do { print "E $p is in use\n"; exit 1 } } else { open($f,'>',$p) or do { print "E could not open $p\n"; exit 1 }; $f->autoflush(1) }
sub ctl { my $b=pack('C',$_[0]); if ($real) { ioctl($f,0x40017084,$b) } else { print $f now()." c $_[0]\n" } }
sub data { my $b=pack('C',$_[0]); if ($real) { ioctl($f,0x40017086,$b) } else { print $f now()." d $_[0]\n" } }
sub status { my $b="\0"; if ($real) { ioctl($f,0x80017081,$b) } else { return 119 } return unpack('C',$b) }
print "H 1\n"; my @q; my $z=now(); my $buf='';
while (1) {
  while (@q && $z+$q[0][0]<=now()) { ctl((shift @q)->[1]) }
  my $left=@q ? $z+$q[0][0]-now() : 50000; $left=$left>1500 ? $left-1200 : 0;
  my $r=''; vec($r,fileno(STDIN),1)=1;
  if (select($r,undef,undef,$left/1e6)) {
    my $n=sysread(STDIN,$buf,65536,length $buf); last unless $n;
    while ($buf=~s/^([^\n]*)\n//) { my @a=split ' ',$1; my $k=shift @a // ''; if ($k eq 'z') { $z=now() } elsif ($k eq 'w') { push @q,[@a] } elsif ($k eq 'c') { ctl($a[0]) } elsif ($k eq 'd') { data($a[0]) } elsif ($k eq 'x') { @q=(); ctl($a[0]) } elsif ($k eq 's') { print 'I '.status()."\n" } elsif ($k eq 'Q') { exit } }
  }
}`

/** A printer port the way contest loggers have always wired it. Pin 17 CW, 16 PTT, 14 radio, 2 7 8 9 antenna, 5 stereo, 15 foot switch. */
export class Lpt extends EventEmitter<{ foot: [boolean]; bad: [string] }> {
  private p?: ChildProcessWithoutNullStreams
  private poll?: NodeJS.Timeout
  private buf = ''
  private cw = false
  private tx = false
  private two = false
  private ant = 0
  private st = false
  private down = false
  private seq = 0
  up = false
  constructor(private c: LptCfg) {
    super()
    try {
      const p = process.platform === 'win32' ? spawn(helper(), ['lpt', c.port, c.dll], { windowsHide: true }) : spawn('perl', ['-e', PERL, c.port])
      this.p = p
      p.on('error', e => this.emit('bad', e.message)); p.stdin.on('error', () => {})
      p.on('exit', () => { this.up = false; clearInterval(this.poll) })
      p.stdout.on('data', d => { this.buf += d; const l = this.buf.split(/\r?\n/); this.buf = l.pop()!; l.forEach(x => this.line(x)) })
    } catch (e) { setTimeout(() => this.emit('bad', (e as Error).message)) }
  }
  private line(l: string) {
    if (l[0] === 'H') { this.up = true; this.put(`c ${this.ctl()}\nd ${this.data()}`); if (this.c.foot) this.poll = setInterval(() => this.put('s'), 20) }
    else if (l[0] === 'E') this.emit('bad', 'Printer port: ' + l.slice(2))
    // pin 15 is pulled to ground when the switch is down
    else if (l[0] === 'I') { const d = !(+l.slice(2) & 8); if (d !== this.down) { this.down = d; this.emit('foot', d) } }
  }
  private put(s: string) { if (this.up) this.p?.stdin.write(s + '\n') }
  /** pins 14 and 17 are upside down inside the port, 16 is not */
  private ctl(cw = this.cw, tx = this.tx) { return (this.two ? 0 : 2) | (tx ? 4 : 0) | (cw ? 0 : 8) }
  private data() { const a = this.ant; return (a & 1) | (a & 2 ? 32 : 0) | (a & 4 ? 64 : 0) | (a & 8 ? 128 : 0) | (this.st ? 8 : 0) }
  radio(tx: number, stereo: boolean) { this.two = tx === 2; this.st = stereo; this.put(`c ${this.ctl()}\nd ${this.data()}`) }
  antenna(code: number) { this.ant = code & 15; this.put('d ' + this.data()) }
  ptt(on: boolean) { this.tx = on; this.put('c ' + this.ctl()) }
  key(on: boolean) { this.cw = on; this.put('c ' + this.ctl()) }
  /** DTR in the list is the key, RTS is the PTT. */
  async play(list: [number, Lines][], end: number) {
    if (!this.up) return false
    const me = ++this.seq; let cw = this.cw, tx = this.tx; const o = ['z']
    for (const [at, l] of list) { if (l.dtr !== undefined) cw = l.dtr; if (l.rts !== undefined) tx = l.rts; o.push(`w ${Math.round(at * 1000)} ${this.ctl(cw, tx)}`) }
    this.put(o.join('\n'))
    await new Promise(r => setTimeout(r, end))
    return me === this.seq
  }
  halt() { this.seq++; this.cw = this.tx = false; this.put('x ' + this.ctl()) }
  close() { this.halt(); clearInterval(this.poll); this.put('Q'); const p = this.p; setTimeout(() => p?.kill(), 300); this.removeAllListeners(); this.on('bad', () => {}) }
}

export class LptKeyer extends Keyer {
  private id = 0
  private tail: Promise<boolean> = Promise.resolve(true)
  constructor(c: KeyerCfg, private port: () => Lpt | null) { super({ ...c, line: 'DTR', pttLine: 'RTS' }) }
  get ok() { return !!this.port()?.up }
  send(t: string) { const me = this.id; const p = this.tail.then(() => { if (me !== this.id) return false; const { list, end } = morsePlan(t, this.cfg, this.wpm); return this.port()?.play(list, end) ?? false }); this.tail = p.catch(() => false); return p }
  stop() { this.id++; this.port()?.halt(); this.tail = Promise.resolve(true) }
  tune(on: boolean) { this.port()?.ptt(on); this.port()?.key(on) }
}
