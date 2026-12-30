/* Reads a software radio and hands short bursts of samples to HamDesk, which draws the spectrum from them.
   Nothing of the makers is in here. Their library is loaded from where its installer put it, or not at all.

   sdr list <kind> [folder]                        what is plugged in, one line each
   sdr usb                                         USB devices Windows knows, driver or not
   sdr run <kind> <id> <rate> <antenna> <folder>   kind: sdrplay rtlsdr airspyhf hackrf soapy, id - is any

   in, one per line                        out, blocks: SDR and a letter, 4 bytes length, then the data
   F hz           tune                     Q  hz, rate (doubles), then I and Q as floats
   G pct          gain, -1 is automatic    I  text: name, rate, usable width, lowest, highest, antennas
   B len ms       burst length and pause   O  text: too much signal, 1 or 0
   Z hz n         only a part: its middle,  S  text: knobs it has, id lowest highest each
                  and halve the rate n times  N  text: gain now, front end step, IF reduction, total dB
   K id value     one knob, -1 is automatic
   X              quit                     E  text: problem, a code word first. The program ends after it

   build, see native/build.sh */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <stdarg.h>
#include <math.h>
#ifdef _WIN32
#include <windows.h>
#include <cfgmgr32.h>
#include <fcntl.h>
#include <io.h>
typedef HMODULE lib;
typedef CRITICAL_SECTION mutex;
#define sym(l, n) ((void *)GetProcAddress(l, n))
#define lock(m) EnterCriticalSection(m)
#define unlock(m) LeaveCriticalSection(m)
#define nap(ms) Sleep(ms)
#define DLL ".dll"
static double now(void) { return (double)GetTickCount64(); }
#else
#include <dlfcn.h>
#include <pthread.h>
#include <time.h>
#include <unistd.h>
typedef void *lib;
typedef pthread_mutex_t mutex;
#define sym(l, n) dlsym(l, n)
#define lock(m) pthread_mutex_lock(m)
#define unlock(m) pthread_mutex_unlock(m)
#define nap(ms) usleep((ms) * 1000)
#ifdef __APPLE__
#define DLL ".dylib"
#else
#define DLL ".so"
#endif
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec / 1e6; }
#endif

#define MAX (1 << 18)
static const char *folder = "";

/* ---- finding a library */
static lib load1(const char *p) {
#ifdef _WIN32
  WCHAR w[1024];
  if (!MultiByteToWideChar(CP_UTF8, 0, p, -1, w, 1024)) return 0;
  return strpbrk(p, "\\/") ? LoadLibraryExW(w, 0, LOAD_WITH_ALTERED_SEARCH_PATH) : LoadLibraryW(w);
#else
  return dlopen(p, RTLD_NOW | RTLD_LOCAL);
#endif
}
/* names and places end with a null */
static lib load(const char *const *names, const char *const *places) {
  char p[1024]; lib l; int a, b;
  for (a = 0; names[a]; a++) {
    if (*folder) { snprintf(p, sizeof p, "%s/%s", folder, names[a]);
#ifdef _WIN32
      for (char *c = p; *c; c++) if (*c == '/') *c = '\\';
#endif
      if ((l = load1(p))) return l; }
    for (b = 0; places[b]; b++) {
#ifdef _WIN32
      char q[1024]; snprintf(q, sizeof q, "%s\\%s", places[b], names[a]);
      if (!ExpandEnvironmentStringsA(q, p, sizeof p)) continue;
#else
      snprintf(p, sizeof p, "%s/%s", places[b], names[a]);
#endif
      if ((l = load1(p))) return l;
    }
    if ((l = load1(names[a]))) return l;
  }
  return 0;
}
#ifdef _WIN32
static const char *const COMMON[] = { "%ProgramFiles%\\PothosSDR\\bin", "%USERPROFILE%\\radioconda\\Library\\bin", "%ProgramFiles%\\SDR++", "%ProgramFiles%\\sdrpp_windows_x64", "%ProgramFiles%\\SDRangel", "%ProgramFiles%\\Airspy", 0 };
#else
static const char *const COMMON[] = { "/opt/homebrew/lib", "/usr/local/lib", "/opt/local/lib", "/usr/lib/x86_64-linux-gnu", "/usr/lib/aarch64-linux-gnu", "/usr/lib64", 0 };
#endif

/* ---- talking to HamDesk */
static mutex say;
static void block(char k, const void *a, uint32_t n, const void *b, uint32_t m) {
  char h[8] = { 'S', 'D', 'R', k }; uint32_t t = n + m;
  memcpy(h + 4, &t, 4);
  lock(&say); fwrite(h, 1, 8, stdout); fwrite(a, 1, n, stdout); if (m) fwrite(b, 1, m, stdout); fflush(stdout); unlock(&say);
}
static void text(char k, const char *f, ...) { char s[1400]; va_list v; va_start(v, f); vsnprintf(s, sizeof s, f, v); va_end(v); block(k, s, (uint32_t)strlen(s), 0, 0); }
static int listing;
static int bad(const char *code, const char *f, ...) {
  char s[1200]; va_list v; va_start(v, f); vsnprintf(s, sizeof s, f, v); va_end(v);
  if (listing) printf("E\t%s\t%s\n", code, s); else text('E', "%s %s", code, s);
  return 1;
}
static void clean(char *s) { for (; *s; s++) if (*s == '\t' || *s == '\n' || *s == '\r') *s = ' '; }
static void found(const char *kind, const char *id, const char *name) { char a[600], b[300]; snprintf(a, sizeof a, "%s", id); snprintf(b, sizeof b, "%s", name); clean(a); clean(b); printf("D\t%s\t%s\t%s\n", kind, a, b); }

/* ---- bursts. The radio's own thread fills one while state is 1, the main one sends it and starts the next. */
static float buf[MAX * 2];
static volatile int state, want = 8192, pause_ms = 100;
static int have;
static volatile int fed;
static double skip_till, freq, rate;
#define SET(v, x) __atomic_store_n(&(v), x, __ATOMIC_RELEASE)
#define GET(v) __atomic_load_n(&(v), __ATOMIC_ACQUIRE)
#define CHUNK 2048
#define FEED(n, re, im) do { \
    static float t_[CHUNK * 2]; int i = 0, e_, all_ = (int)(n); SET(fed, 1); \
    while (i < all_ && GET(state) == 1) { float *o_ = t_; e_ = i + CHUNK < all_ ? i + CHUNK : all_; int m_ = e_ - i; for (; i < e_; i++) { *o_++ = (re); *o_++ = (im); } put(t_, m_); } } while (0)

/* A part of the band at a lower rate, so all of the signal gets used and the transform stays short. */
#define TAPS 43
#define STAGES 12
static float hb[11];
static struct { float b[(TAPS + CHUNK) * 2]; int n; } st[STAGES];
static struct { double off; int n; } zoom, znext;
static volatile int znew;
static double zc = 1, zs, wc = 1, ws, dcr, dci; static int dcn;
static void hbmake(void) {
  double s = 0, b0 = 0, t; int i, k;
  for (t = 1, b0 = 1, k = 1; k < 30; k++) { t *= (7.86 / 2 / k) * (7.86 / 2 / k); b0 += t; }
  for (i = 0; i < 11; i++) { double x = 2 * i + 1, r = x / 22, a = 7.86 * sqrt(1 - r * r), w = 1; for (t = 1, k = 1; k < 30; k++) { t *= (a / 2 / k) * (a / 2 / k); w += t; } hb[i] = (float)((i & 1 ? -1 : 1) / (M_PI * x) * w / b0); s += hb[i]; }
  for (i = 0; i < 11; i++) hb[i] *= (float)(0.25 / s);
}
/* half the rate, in place */
static int half(int s, float *x, int n) {
  float *b = st[s].b; int p = 0, o = 0, k;
  memcpy(b + st[s].n * 2, x, (size_t)n * 8); st[s].n += n;
  for (; p + TAPS <= st[s].n; p += 2) {
    const float *c = b + (p + 21) * 2; float r = c[0] * 0.5f, i = c[1] * 0.5f;
    for (k = 0; k < 11; k++) { int d = 4 * k + 2; r += hb[k] * (c[-d] + c[d]); i += hb[k] * (c[-d + 1] + c[d + 1]); }
    x[o * 2] = r; x[o * 2 + 1] = i; o++;
  }
  st[s].n -= p; memmove(b, b + p * 2, (size_t)st[s].n * 8);
  return o;
}
static void put(float *x, int n) {
  int i, k;
  if (GET(znew)) {
    double w;
    zoom = znext; w = -2 * M_PI * zoom.off / rate; wc = cos(w); ws = sin(w); zc = 1; zs = 0; dcn = 0; dcr = dci = 0;
    for (i = 0; i < STAGES; i++) st[i].n = 0;
    SET(znew, 0);
  }
  if (zoom.n) {
    double r = 0, q = 0, g;
    /* the false signal in the middle would end up somewhere in the picture */
    for (i = 0; i < n; i++) { r += x[i * 2]; q += x[i * 2 + 1]; }
    if (dcn < 60) dcn++;
    dcr += (r / n - dcr) / dcn; dci += (q / n - dci) / dcn;
    for (i = 0; i < n; i++) { double a = x[i * 2] - dcr, b = x[i * 2 + 1] - dci, c = zc * wc - zs * ws; x[i * 2] = (float)(a * zc - b * zs); x[i * 2 + 1] = (float)(a * zs + b * zc); zs = zc * ws + zs * wc; zc = c; }
    g = 1.5 - 0.5 * (zc * zc + zs * zs); zc *= g; zs *= g;
    for (k = 0; k < zoom.n; k++) n = half(k, x, n);
  }
  if (n > want - have) n = want - have;
  if (n > 0) { memcpy(buf + have * 2, x, (size_t)n * 8); have += n; }
  if (have >= want) { int one = 1; __atomic_compare_exchange_n(&state, &one, 2, 0, __ATOMIC_ACQ_REL, __ATOMIC_ACQUIRE); }
}

static volatile int over, overnews, gone;
static int once(void) { nap(2); return 0; }

/* what each kind can do */
typedef struct {
  const char *kind;
  void (*list)(void);
  int (*open)(const char *id, const char *ant);
  int (*tune)(double hz);
  int (*gain)(int pct);
  int (*step)(void);
  void (*close)(void);
  void (*knob)(const char *id, int v);
} Kind;
/* id, lowest and highest of what can be set on its own */
static char knobs[300];
static char ants[300];
static char named[128];
static double usable, lowest, highest = 2e9;

/* ---- SDRplay. Layouts as in its public API specification, version 3.07 to 3.15 */
typedef struct { char ser[64]; unsigned char hw; int tuner, duo; double duofs; void *dev; } SpDev;
typedef struct {
  double ppm; struct { double hz; unsigned char sync, recal; } fs; struct { unsigned n, p; } sync; struct { unsigned char g, r, f; } reset;
  int mode; unsigned per; struct { unsigned char notch, dab; } r1a; struct { unsigned char ref; } r2; struct { int ref; } duo;
  struct { unsigned char hdr, bias; int ant; unsigned char notch, dab; } dx;
} SpDevP;
typedef struct {
  struct { int bw, ifk, lo; struct { int red; unsigned char lna, sync; int min; float cur, max, low; } gain; struct { double hz; unsigned char sync; } rf; struct { unsigned char cal, fast; int track, refresh; } dc; } t;
  struct { struct { unsigned char dc, iq; } off; struct { unsigned char on, by, wide; } dec; struct { int on, set; unsigned short a, d, dd, th; int sync; } agc; int adsb; } c;
  struct { unsigned char bias; } r1a; struct { unsigned char bias; int am, ant; unsigned char notch; } r2; struct { unsigned char bias; int am; unsigned char amnotch, notch, dab; } duo; struct { int bw; } dx;
} SpCh;
typedef struct { SpDevP *dev; SpCh *a, *b; } SpP;
typedef struct { void (*a)(short *, short *, void *, unsigned, unsigned, void *); void (*b)(short *, short *, void *, unsigned, unsigned, void *); void (*ev)(int, int, void *, void *); } SpCb;
static struct {
  int (*Open)(void), (*Close)(void), (*ApiVersion)(float *), (*LockDeviceApi)(void), (*UnlockDeviceApi)(void), (*GetDevices)(SpDev *, unsigned *, unsigned), (*SelectDevice)(SpDev *), (*ReleaseDevice)(SpDev *);
  int (*GetDeviceParams)(void *, SpP **), (*Init)(void *, SpCb *, void *), (*Uninit)(void *), (*Update)(void *, int, unsigned, unsigned); const char *(*GetErrorString)(int);
} sp;
static SpDev spd; static SpP *spp; static SpCh *spc; static int spup, splna, spauto; static double spover, spcalm;
static int sppct = -1, spkl = -1, spkr = -1, spka = -1, spks = -30, spbase; static volatile int spg[3], spgnew;
typedef struct { unsigned red, lna; double now; } SpG;
static const char *spname(int hw) { switch (hw) { case 1: return "SDRplay RSP1"; case 255: return "SDRplay RSP1A"; case 6: return "SDRplay RSP1B"; case 2: return "SDRplay RSP2"; case 3: return "SDRplay RSPduo"; case 4: return "SDRplay RSPdx"; case 7: return "SDRplay RSPdx-R2"; } return "SDRplay RSP"; }
static const char *spsay(int e) { return sp.GetErrorString ? sp.GetErrorString(e) : "error"; }
static int spopen(void) {
#ifdef _WIN32
  static const char *const names[] = { "sdrplay_api.dll", 0 };
  char dir[600] = "", p[640]; DWORD n = sizeof dir;
  const char *at[] = { p, "%ProgramFiles%\\SDRplay\\API\\x64", 0 };
  if (RegGetValueA(HKEY_LOCAL_MACHINE, "SOFTWARE\\SDRplay\\Service\\API", "Install_Dir", RRF_RT_REG_SZ, 0, dir, &n) && (n = sizeof dir, RegGetValueA(HKEY_LOCAL_MACHINE, "SOFTWARE\\WOW6432Node\\SDRplay\\Service\\API", "Install_Dir", RRF_RT_REG_SZ, 0, dir, &n))) dir[0] = 0;
  snprintf(p, sizeof p, "%s\\x64", dir);
  lib l = load(names, dir[0] ? at : at + 1);
#else
  static const char *const names[] = { "libsdrplay_api" DLL, "libsdrplay_api.so.3", "libsdrplay_api.so.3.15", 0 };
  static const char *const at[] = { "/usr/local/lib", "/Library/SDRplayAPI/lib", 0 };
  lib l = load(names, at);
#endif
  float v = 0; int e;
  if (!l) return bad("nolib", "sdrplay");
#define S(n) if (!(sp.n = sym(l, "sdrplay_api_" #n))) return bad("oldlib", "sdrplay")
  S(Open); S(Close); S(ApiVersion); S(LockDeviceApi); S(UnlockDeviceApi); S(GetDevices); S(SelectDevice); S(ReleaseDevice); S(GetDeviceParams); S(Init); S(Uninit); S(Update); S(GetErrorString);
#undef S
  if ((e = sp.Open())) return bad("noservice", "sdrplay %s", spsay(e));
  if ((e = sp.ApiVersion(&v)) || v < 3.065f || v >= 4) { sp.Close(); return e ? bad("noservice", "sdrplay %s", spsay(e)) : bad("oldlib", "sdrplay %.2f", v); }
  return 0;
}
static void splist(void) {
  SpDev d[16]; unsigned n = 0, i; int e;
  if (spopen()) return;
  memset(d, 0, sizeof d); sp.LockDeviceApi();
  if ((e = sp.GetDevices(d, &n, 16))) bad("noservice", "sdrplay %s", spsay(e)); else for (i = 0; i < n && i < 16; i++) { d[i].ser[63] = 0; found("sdrplay", d[i].ser, spname(d[i].hw)); }
  sp.UnlockDeviceApi(); sp.Close();
}
static void spfeed(short *a, short *b, void *p, unsigned n, unsigned r, void *c) { (void)p; (void)r; (void)c; FEED(n, a[i] / 32768.f, b[i] / 32768.f); }
static void spev(int k, int t, void *p, void *c) { (void)t; (void)c; if (k == 0) { SpG *g = p; SET(spg[0], (int)g->red); SET(spg[1], (int)g->lna); SET(spg[2], (int)lround(g->now)); SET(spgnew, 1); } if (k == 1) { SET(over, *(int *)p == 0); SET(overnews, 1); } if (k == 2) SET(gone, 1); }
static int spgain(int pct) {
  static const int speed[] = { 0, 3, 2, 1 };
  int e = 0, was = spauto, agc = spka >= 0 ? speed[spka & 3] : pct < 0 && spkr < 0 ? 2 : 0;
  sppct = pct; spauto = pct < 0 && spkl < 0;
  /* On an IF tap little comes in and all of the front end is needed, on an antenna a bit less will do. The first RSP loses 24 dB with the first step. */
  spbase = freq > 30e6 || spd.hw == 1 ? 0 : 2;
  if (spkl >= 0) splna = spkl; else if (!spauto) splna = (int)lround((100 - pct) / 100.0 * 9); else if (!was) splna = spbase;
  spc->t.gain.red = spkr >= 0 ? spkr : pct < 0 ? 40 : 20 + (int)lround((100 - pct) / 100.0 * 39);
  spc->c.agc.on = agc; spc->c.agc.set = spks;
  /* the number of steps depends on model and band, so go down until it takes one */
  for (; splna >= 0; splna--) { spc->t.gain.lna = (unsigned char)splna; if (!spup || !(e = sp.Update(spd.dev, spd.tuner, 0x8000, 0))) break; }
  if (splna < 0) splna = 0;
  if (spup) sp.Update(spd.dev, spd.tuner, 0x1000000, 0);
  return e;
}
static void spknob(const char *id, int v) {
  int on = v > 0; unsigned r = 0, x = 0;
  if (!strcmp(id, "lna")) spkl = v > 27 ? 27 : v; else if (!strcmp(id, "red")) spkr = v < 0 ? -1 : v < 20 ? 20 : v > 59 ? 59 : v; else if (!strcmp(id, "agc")) spka = v > 3 ? 3 : v; else if (!strcmp(id, "set")) spks = v == -1 ? -30 : v < -72 ? -72 : v > 0 ? 0 : v;
  else if (!strcmp(id, "notch")) switch (spd.hw) {
    case 255: case 6: if (spp->dev) spp->dev->r1a.notch = on; r = 0x20; break;
    case 2: spc->r2.notch = on; r = 0x400; break;
    case 3: if (spd.tuner == 1 && spc->duo.am) { spc->duo.amnotch = on; r = 0x20000000; } else { spc->duo.notch = on; r = 0x40000000; } break;
    case 4: case 7: if (spp->dev) spp->dev->dx.notch = on; x = 8; break;
  } else if (!strcmp(id, "dab")) switch (spd.hw) {
    case 255: case 6: if (spp->dev) spp->dev->r1a.dab = on; r = 0x40; break;
    case 3: spc->duo.dab = on; r = 0x80000000u; break;
    case 4: case 7: if (spp->dev) spp->dev->dx.dab = on; x = 16; break;
  }
  if (r || x) { if (spup) sp.Update(spd.dev, spd.tuner, r, x); } else spgain(sppct);
}
static int spopen1(const char *id, const char *ant) {
  SpDev d[16]; unsigned n = 0, i; int e; static SpCb cb = { spfeed, spfeed, spev };
  if (spopen()) return 1;
  memset(d, 0, sizeof d); sp.LockDeviceApi();
  e = sp.GetDevices(d, &n, 16);
  for (i = 0; i < n && i < 16; i++) if (!strcmp(id, "-") || !strcmp(id, d[i].ser)) break;
  if (e || i >= n || i >= 16) { sp.UnlockDeviceApi(); sp.Close(); return e ? bad("noservice", "sdrplay %s", spsay(e)) : bad("none", "sdrplay"); }
  spd = d[i];
  if (spd.hw == 3) { spd.tuner = !strcmp(ant, "Tuner 2") ? 2 : 1; spd.duo = 1; }
  e = sp.SelectDevice(&spd); sp.UnlockDeviceApi();
  if (e) { sp.Close(); return bad("busy", "sdrplay %s", spsay(e)); }
  if ((e = sp.GetDeviceParams(spd.dev, &spp)) || !spp || !(spc = spd.tuner == 2 ? spp->b : spp->a)) { sp.ReleaseDevice(&spd); sp.Close(); return bad("open", "sdrplay %s", spsay(e)); }
  rate = rate < 2e6 ? 2e6 : rate > 1e7 ? 1e7 : rate;
  if (spp->dev) spp->dev->fs.hz = rate;
  usable = rate >= 9.5e6 ? 8e6 : rate >= 8e6 ? 7e6 : rate >= 7e6 ? 6e6 : rate >= 6e6 ? 5e6 : 1.536e6;
  spc->t.bw = (int)(usable / 1000); spc->t.ifk = 0; spc->t.rf.hz = freq; spc->c.off.dc = spc->c.off.iq = 1;
  if (spd.hw == 2) { strcpy(ants, "Antenna A,Antenna B,Hi-Z"); spc->r2.ant = strcmp(ant, "Antenna B") ? 5 : 6; spc->r2.am = !strcmp(ant, "Hi-Z"); }
  if (spd.hw == 3) { strcpy(ants, "Tuner 1,Tuner 1 Hi-Z,Tuner 2"); spc->duo.am = !strcmp(ant, "Tuner 1 Hi-Z"); }
  if (spd.hw == 4 || spd.hw == 7) { strcpy(ants, "Antenna A,Antenna B,Antenna C"); if (spp->dev) spp->dev->dx.ant = !strcmp(ant, "Antenna B") ? 1 : !strcmp(ant, "Antenna C") ? 2 : 0; }
  spauto = 0; spgain(-1); lowest = 1000;
  snprintf(knobs, sizeof knobs, "lna 0 %d,red 20 59,agc 0 3,set -72 0%s%s", spd.hw == 1 ? 3 : spd.hw == 2 ? 8 : spd.hw == 4 || spd.hw == 7 ? 27 : 9, spd.hw == 1 ? "" : ",notch 0 1", spd.hw == 1 || spd.hw == 2 ? "" : ",dab 0 1"); highest = 2e9; snprintf(named, sizeof named, "%s", spname(spd.hw));
  if ((e = sp.Init(spd.dev, &cb, 0))) { sp.ReleaseDevice(&spd); sp.Close(); return bad(e == 14 ? "noservice" : "open", "sdrplay %s", spsay(e)); }
  spup = 1; return 0;
}
static int sptune(double hz) {
  int e; spc->t.rf.hz = hz;
  /* another band can have fewer gain steps */
  while ((e = sp.Update(spd.dev, spd.tuner, 0x20000, 0)) && e >= 3 && e <= 4 && splna > 0) { spc->t.gain.lna = (unsigned char)--splna; sp.Update(spd.dev, spd.tuner, 0x8000, 0); }
  return e;
}
static int spstep(void) {
  static double told;
  if (GET(spgnew) && now() - told > 1000) { SET(spgnew, 0); told = now(); text('N', "%d %d %d", splna, GET(spg[0]), GET(spg[2])); }
  if (GET(overnews)) {
    SET(overnews, 0); sp.Update(spd.dev, spd.tuner, 0x4000000, 0); text('O', "%d", GET(over)); spover = now();
    if (!GET(over)) spcalm = now();
  }
  /* too much signal: less gain in front, one step at a time */
  if (spauto && GET(over) && now() - spover > 300 && splna < 27) { spover = now(); spc->t.gain.lna = (unsigned char)++splna; if (sp.Update(spd.dev, spd.tuner, 0x8000, 0)) spc->t.gain.lna = (unsigned char)--splna; }
  /* and back up when it has been quiet for long */
  if (spauto && !GET(over) && splna > spbase && spcalm && now() - spcalm > 60000) { spcalm = now(); spc->t.gain.lna = (unsigned char)--splna; sp.Update(spd.dev, spd.tuner, 0x8000, 0); }
  return once();
}
static void spclose(void) { if (spup) sp.Uninit(spd.dev); sp.ReleaseDevice(&spd); sp.Close(); }

/* a thread for radios that want one of ours */
#ifdef _WIN32
#define THREAD(n) static DWORD WINAPI n(LPVOID p_)
typedef HANDLE thread;
static void go(thread *t, LPTHREAD_START_ROUTINE f) { *t = CreateThread(0, 0, f, 0, 0, 0); }
static void join(thread t) { WaitForSingleObject(t, 2000); }
#else
#define THREAD(n) static void *n(void *p_)
typedef pthread_t thread;
static void go(thread *t, void *(*f)(void *)) { pthread_create(t, 0, f, 0); }
static void join(thread t) { pthread_join(t, 0); }
#endif

/* ---- RTL-SDR */
static struct {
  uint32_t (*get_device_count)(void); const char *(*get_device_name)(uint32_t); int (*get_device_usb_strings)(uint32_t, char *, char *, char *), (*open)(void **, uint32_t), (*close)(void *), (*set_center_freq)(void *, uint32_t), (*set_sample_rate)(void *, uint32_t);
  int (*set_tuner_gain_mode)(void *, int), (*set_tuner_gain)(void *, int), (*get_tuner_gains)(void *, int *), (*set_direct_sampling)(void *, int), (*reset_buffer)(void *), (*read_async)(void *, void (*)(unsigned char *, uint32_t, void *), void *, uint32_t, uint32_t), (*cancel_async)(void *);
} rt;
static void *rtd; static thread rtt; static int rtdirect, rtnow = -1, rtstop;
static int rtload(void) {
#ifdef _WIN32
  static const char *const names[] = { "rtlsdr.dll", "librtlsdr.dll", "librtlsdr-0.dll", 0 };
#else
  static const char *const names[] = { "librtlsdr" DLL, "librtlsdr.so.0", "librtlsdr.so.2", 0 };
#endif
  lib l = load(names, COMMON);
  if (!l) return bad("nolib", "rtlsdr");
#define S(n) if (!(rt.n = sym(l, "rtlsdr_" #n))) return bad("oldlib", "rtlsdr")
  S(get_device_count); S(get_device_name); S(get_device_usb_strings); S(open); S(close); S(set_center_freq); S(set_sample_rate); S(set_tuner_gain_mode); S(set_tuner_gain); S(get_tuner_gains); S(set_direct_sampling); S(reset_buffer); S(read_async); S(cancel_async);
#undef S
  return 0;
}
static void rtwho(uint32_t i, char *id, char *name) { char m[256] = "", p[256] = "", s[256] = ""; rt.get_device_usb_strings(i, m, p, s); snprintf(id, 300, "%u:%s", i, s); if (strstr(p, "Blog V4")) strcpy(name, "RTL-SDR Blog V4"); else snprintf(name, 120, "RTL-SDR %.90s", p); }
static void rtlist(void) { char id[300], n[120]; uint32_t i; if (rtload()) return; for (i = 0; i < rt.get_device_count(); i++) { rtwho(i, id, n); found("rtlsdr", id, n); } }
static void rtfeed(unsigned char *b, uint32_t n, void *c) { (void)c; FEED(n / 2, (b[i * 2] - 127.4f) / 128.f, (b[i * 2 + 1] - 127.4f) / 128.f); }
THREAD(rtrun) { (void)p_; rt.read_async(rtd, rtfeed, 0, 8, 65536); if (!GET(rtstop)) SET(gone, 1); return 0; }
static int rttune(double hz) {
  /* most of these can not tune below 24 MHz, the V3 and others take HF straight in */
  int d = rtdirect >= 0 ? rtdirect : hz < 24e6 ? 2 : 0;
  if (d != rtnow) { rt.set_direct_sampling(rtd, d); rtnow = d; }
  return rt.set_center_freq(rtd, (uint32_t)hz);
}
static int rtgain(int pct) { int g[64] = { 0 }, n = rt.get_tuner_gains(rtd, 0); if (pct < 0) return rt.set_tuner_gain_mode(rtd, 0); if (n < 1 || n > 64) return 0; rt.get_tuner_gains(rtd, g); rt.set_tuner_gain_mode(rtd, 1); return rt.set_tuner_gain(rtd, g[(int)lround(pct / 100.0 * (n - 1))]); }
static int rtopen(const char *id, const char *ant) {
  char me[300], n[120]; uint32_t i, c; int e;
  if (rtload()) return 1;
  for (c = rt.get_device_count(), i = 0; i < c; i++) { rtwho(i, me, n); if (!strcmp(id, "-") || !strcmp(id, me)) break; }
  /* the number in front moves when something else is plugged in */
  if (i >= c && strchr(id, ':') && strlen(strchr(id, ':')) > 1) for (i = 0; i < c; i++) { rtwho(i, me, n); if (!strcmp(strchr(id, ':'), strchr(me, ':'))) break; }
  if (i >= c) return bad("none", "rtlsdr");
  if ((e = rt.open(&rtd, i))) return bad(e == -12 || e == -5 ? "driver" : "busy", "rtlsdr error %d", e);
  rate = rate <= 1.2e6 ? 1.024e6 : rate <= 2.1e6 ? 2.048e6 : 2.4e6; usable = rate * 0.8;
  strcpy(ants, "Automatic,Tuner,Direct sampling I,Direct sampling Q");
  rtdirect = !strcmp(ant, "Tuner") ? 0 : !strcmp(ant, "Direct sampling I") ? 1 : !strcmp(ant, "Direct sampling Q") ? 2 : strstr(n, "Blog V4") ? 0 : -1;
  rt.set_sample_rate(rtd, (uint32_t)rate); rttune(freq); rtgain(-1); rt.reset_buffer(rtd);
  lowest = 100e3; highest = 1.766e9; snprintf(named, sizeof named, "%s", n); go(&rtt, rtrun); return 0;
}
static void rtclose(void) { SET(rtstop, 1); rt.cancel_async(rtd); join(rtt); rt.close(rtd); }

/* ---- Airspy HF+ */
typedef struct { void *dev, *ctx; float *s; int n; uint64_t lost; } AhT;
static struct { int (*list_devices)(uint64_t *, int), (*open)(void **), (*open_sn)(void **, uint64_t), (*close)(void *), (*start)(void *, int (*)(AhT *), void *), (*stop)(void *), (*set_freq)(void *, uint32_t), (*get_samplerates)(void *, uint32_t *, uint32_t), (*set_samplerate)(void *, uint32_t), (*set_hf_agc)(void *, uint8_t), (*set_hf_att)(void *, uint8_t), (*is_streaming)(void *); } ah;
static void *ahd; static int (*ahlna)(void *, uint8_t); static int ahp = -1, ahka = -1, ahkt = -1;
static int ahload(void) {
#ifdef _WIN32
  static const char *const names[] = { "airspyhf.dll", "libairspyhf.dll", 0 };
#else
  static const char *const names[] = { "libairspyhf" DLL, "libairspyhf.so.1", "libairspyhf.so.0", 0 };
#endif
  lib l = load(names, COMMON);
  if (!l) return bad("nolib", "airspyhf");
#define S(n) if (!(ah.n = sym(l, "airspyhf_" #n))) return bad("oldlib", "airspyhf")
  S(list_devices); S(open); S(open_sn); S(close); S(start); S(stop); S(set_freq); S(get_samplerates); S(set_samplerate); S(set_hf_agc); S(set_hf_att); S(is_streaming);
#undef S
  ahlna = (int (*)(void *, uint8_t))sym(l, "airspyhf_set_hf_lna");
  return 0;
}
static void ahlist(void) { uint64_t s[16]; int n, i; char id[32]; if (ahload()) return; n = ah.list_devices(s, 16); for (i = 0; i < n && i < 16; i++) { snprintf(id, sizeof id, "%016llx", (unsigned long long)s[i]); found("airspyhf", id, "Airspy HF+"); } }
static int ahfeed(AhT *t) { FEED(t->n, t->s[i * 2], t->s[i * 2 + 1]); return 0; }
static int ahtune(double hz) { return ah.set_freq(ahd, (uint32_t)hz); }
static int ahgain(int pct) { ahp = pct; if (ahkt >= 0) { ah.set_hf_agc(ahd, 0); return ah.set_hf_att(ahd, (uint8_t)ahkt); } if (ahka >= 0) return ah.set_hf_agc(ahd, (uint8_t)ahka); if (pct < 0) return ah.set_hf_agc(ahd, 1); ah.set_hf_agc(ahd, 0); return ah.set_hf_att(ahd, (uint8_t)lround((100 - pct) / 100.0 * 8)); }
static void ahknob(const char *id, int v) { if (!strcmp(id, "pre")) { if (ahlna) ahlna(ahd, v > 0); return; } if (!strcmp(id, "att")) ahkt = v > 8 ? 8 : v; ahgain(ahp); }
static int ahopen(const char *id, const char *ant) {
  uint32_t n = 0, r[64], i, b = 0; int e; uint64_t all[16]; (void)ant;
  if (ahload()) return 1;
  if (ah.list_devices(all, 16) < 1) return bad("none", "airspyhf");
  if ((e = strcmp(id, "-") ? ah.open_sn(&ahd, strtoull(id, 0, 16)) : ah.open(&ahd))) return bad("busy", "airspyhf error %d", e);
  ah.get_samplerates(ahd, &n, 0); if (n > 64) n = 64; if (n) ah.get_samplerates(ahd, r, n);
  /* the smallest that is wide enough, or the widest */
  for (i = 0; i < n; i++) if (!b || (r[i] >= rate ? (b < rate || r[i] < b) : (r[i] > b && b < rate))) b = r[i];
  if (b) { ah.set_samplerate(ahd, b); rate = b; }
  usable = rate * 0.85; lowest = 500; highest = 260e6; strcpy(named, "Airspy HF+"); snprintf(knobs, sizeof knobs, "att 0 8%s", ahlna ? ",pre 0 1" : ""); ahgain(-1);
  if ((e = ah.start(ahd, ahfeed, 0))) { ah.close(ahd); return bad("open", "airspyhf error %d", e); }
  ahtune(freq); return 0;
}
static int ahstep(void) { if (!ah.is_streaming(ahd)) SET(gone, 1); return once(); }
static void ahclose(void) { ah.stop(ahd); ah.close(ahd); }

/* ---- HackRF. Receives only, nothing in here can make it send */
typedef struct { void *dev; uint8_t *b; int len, n; void *rx, *tx; } HkT;
typedef struct { char **serial; int *board, *usb; int n; } HkL;
static struct { int (*init)(void); HkL *(*device_list)(void); void (*device_list_free)(HkL *); int (*open_by_serial)(const char *, void **), (*close)(void *), (*start_rx)(void *, int (*)(HkT *), void *), (*stop_rx)(void *), (*set_freq)(void *, uint64_t), (*set_sample_rate)(void *, double), (*set_baseband_filter_bandwidth)(void *, uint32_t), (*set_amp_enable)(void *, uint8_t), (*set_lna_gain)(void *, uint32_t), (*set_vga_gain)(void *, uint32_t), (*is_streaming)(void *); } hk;
static void *hkd;
static int hkload(void) {
#ifdef _WIN32
  static const char *const names[] = { "hackrf.dll", "libhackrf.dll", "libhackrf-0.dll", 0 };
#else
  static const char *const names[] = { "libhackrf" DLL, "libhackrf.so.0", 0 };
#endif
  lib l = load(names, COMMON);
  if (!l) return bad("nolib", "hackrf");
#define S(n) if (!(hk.n = sym(l, "hackrf_" #n))) return bad("oldlib", "hackrf")
  S(init); S(device_list); S(device_list_free); S(open_by_serial); S(close); S(start_rx); S(stop_rx); S(set_freq); S(set_sample_rate); S(set_baseband_filter_bandwidth); S(set_amp_enable); S(set_lna_gain); S(set_vga_gain); S(is_streaming);
#undef S
  return hk.init() ? bad("open", "hackrf") : 0;
}
static void hklist(void) { HkL *l; int i; if (hkload() || !(l = hk.device_list())) return; for (i = 0; i < l->n; i++) found("hackrf", l->serial[i] ? l->serial[i] : "-", "HackRF"); hk.device_list_free(l); }
static int hkfeed(HkT *t) { int8_t *s = (int8_t *)t->b; FEED(t->n / 2, s[i * 2] / 128.f, s[i * 2 + 1] / 128.f); return 0; }
static int hktune(double hz) { return hk.set_freq(hkd, (uint64_t)hz); }
static int hkp = -1, hkl = -1, hkv = -1;
static int hkgain(int pct) { hkp = pct; if (pct < 0) pct = 45; hk.set_lna_gain(hkd, (uint32_t)(hkl >= 0 ? hkl : lround(pct / 100.0 * 5)) * 8); return hk.set_vga_gain(hkd, (uint32_t)(hkv >= 0 ? hkv : lround(pct / 100.0 * 31)) * 2); }
static void hkknob(const char *id, int v) { if (!strcmp(id, "amp")) { hk.set_amp_enable(hkd, v > 0); return; } if (!strcmp(id, "hlna")) hkl = v > 5 ? 5 : v; if (!strcmp(id, "vga")) hkv = v > 31 ? 31 : v; hkgain(hkp); }
static int hkopen(const char *id, const char *ant) {
  HkL *l; int n, e; (void)ant;
  if (hkload()) return 1;
  l = hk.device_list(); n = l ? l->n : 0; if (l) hk.device_list_free(l);
  if (!n) return bad("none", "hackrf");
  if ((e = hk.open_by_serial(strcmp(id, "-") ? id : 0, &hkd))) return bad("busy", "hackrf error %d", e);
  rate = rate < 4e6 ? 4e6 : rate > 10e6 ? 10e6 : rate;
  usable = rate * 0.75; lowest = 1e6; highest = 6e9; strcpy(named, "HackRF"); strcpy(knobs, "hlna 0 5,vga 0 31,amp 0 1");
  hk.set_sample_rate(hkd, rate); hk.set_baseband_filter_bandwidth(hkd, rate >= 9e6 ? 8000000 : rate >= 7e6 ? 6000000 : 3500000); hk.set_amp_enable(hkd, 0); hkgain(-1); hktune(freq);
  if ((e = hk.start_rx(hkd, hkfeed, 0))) { hk.close(hkd); return bad("open", "hackrf error %d", e); }
  return 0;
}
static int hkstep(void) { if (hk.is_streaming(hkd) != 1) SET(gone, 1); return once(); }
static void hkclose(void) { hk.stop_rx(hkd); hk.close(hkd); }

/* ---- everything else, through SoapySDR and its plugins */
typedef struct { size_t n; char **k, **v; } SoArgs;
typedef struct { double lo, hi, step; } SoRange;
static struct {
  const char *(*getABIVersion)(void); void (*KwargsList_clear)(SoArgs *, size_t); char *(*Kwargs_toString)(const SoArgs *); const char *(*Kwargs_get)(const SoArgs *, const char *); const char *(*Device_lastError)(void);
  SoArgs *(*Device_enumerateStrArgs)(const char *, size_t *); void *(*Device_makeStrArgs)(const char *); int (*Device_unmake)(void *); void *Device_setupStream; int (*Device_activateStream)(void *, void *, int, long long, size_t), (*Device_deactivateStream)(void *, void *, int, long long), (*Device_closeStream)(void *, void *), (*Device_readStream)(void *, void *, void *const *, size_t, int *, long long *, long);
  char **(*Device_listAntennas)(void *, int, size_t, size_t *); int (*Device_setAntenna)(void *, int, size_t, const char *), (*Device_setGainMode)(void *, int, size_t, _Bool), (*Device_setGain)(void *, int, size_t, double); _Bool (*Device_hasGainMode)(void *, int, size_t); SoRange (*Device_getGainRange)(void *, int, size_t);
  int (*Device_setFrequency)(void *, int, size_t, double, const SoArgs *), (*Device_setSampleRate)(void *, int, size_t, double); double (*Device_getSampleRate)(void *, int, size_t); SoRange *(*Device_getSampleRateRange)(void *, int, size_t, size_t *), *(*Device_getFrequencyRange)(void *, int, size_t, size_t *);
} so;
#define RX 1
static void *sod, *sos; static thread sot; static int sostop;
static int soload(void) {
#ifdef _WIN32
  static const char *const names[] = { "SoapySDR.dll", "libSoapySDR.dll", 0 };
#else
  static const char *const names[] = { "libSoapySDR" DLL, "libSoapySDR.so.0.8", "libSoapySDR.so.0.7", 0 };
#endif
  lib l = load(names, COMMON);
  if (!l) return bad("nolib", "soapy");
#define S(n) if (!(so.n = sym(l, "SoapySDR" #n))) return bad("oldlib", "soapy")
  if (!(so.getABIVersion = sym(l, "SoapySDR_getABIVersion"))) return bad("oldlib", "soapy");
  S(KwargsList_clear); S(Kwargs_toString); S(Kwargs_get); S(Device_lastError); S(Device_enumerateStrArgs); S(Device_makeStrArgs); S(Device_unmake); S(Device_setupStream); S(Device_activateStream); S(Device_deactivateStream); S(Device_closeStream); S(Device_readStream);
  S(Device_listAntennas); S(Device_setAntenna); S(Device_setGainMode); S(Device_setGain); S(Device_hasGainMode); S(Device_getGainRange); S(Device_setFrequency); S(Device_setSampleRate); S(Device_getSampleRate); S(Device_getSampleRateRange); S(Device_getFrequencyRange);
#undef S
  return 0;
}
static const char *soget(const SoArgs *a, const char *k) { const char *v = so.Kwargs_get(a, k); return v ? v : ""; }
static void solist(void) {
  size_t n = 0, i; SoArgs *l;
  if (soload() || !(l = so.Device_enumerateStrArgs("", &n))) return;
  for (i = 0; i < n; i++) {
    const char *d = soget(&l[i], "driver"), *t = soget(&l[i], "label"); char *id, nm[200];
    if (!strcmp(d, "audio") || !strcmp(d, "null") || !strcmp(d, "remote") || !*d) continue;
    id = so.Kwargs_toString(&l[i]); snprintf(nm, sizeof nm, "%s (%s)", *t ? t : d, d); found("soapy", id ? id : d, nm);
  }
  so.KwargsList_clear(l, n);
}
static int sotune(double hz) { return so.Device_setFrequency(sod, RX, 0, hz, 0); }
static int sogain(int pct) {
  _Bool can = so.Device_hasGainMode(sod, RX, 0); SoRange r;
  if (can) so.Device_setGainMode(sod, RX, 0, pct < 0);
  if (pct < 0 && can) return 0;
  r = so.Device_getGainRange(sod, RX, 0); return so.Device_setGain(sod, RX, 0, r.lo + (pct < 0 ? 50 : pct) / 100.0 * (r.hi - r.lo));
}
THREAD(sorun) {
  static float b[2 * 16384]; void *const p[1] = { b }; int f, n, fails = 0; long long t; (void)p_;
  while (!GET(sostop)) { f = 0; n = so.Device_readStream(sod, sos, p, 16384, &f, &t, 200000); if (n > 0) { fails = 0; FEED(n, b[i * 2], b[i * 2 + 1]); } else if (n != -1 && n != -4 && ++fails > 20) { SET(gone, 1); break; } else if (n < 0) nap(2); }
  return 0;
}
static int soopen(const char *id, const char *ant) {
  size_t n = 0, i, zero[1] = { 0 }; char **a; SoRange *r; double best = 0;
  if (soload()) return 1;
  if (!strcmp(id, "-")) return bad("none", "soapy");
  if (!(sod = so.Device_makeStrArgs(id))) return bad("busy", "soapy %s", so.Device_lastError());
  if ((a = so.Device_listAntennas(sod, RX, 0, &n))) for (i = 0; i < n; i++) if (strlen(ants) + strlen(a[i]) + 2 < sizeof ants) { if (*ants) strcat(ants, ","); strcat(ants, a[i]); if (!strcmp(a[i], ant)) so.Device_setAntenna(sod, RX, 0, ant); }
  /* the closest rate that is at least as wide as asked, or the widest */
  n = 0; if ((r = so.Device_getSampleRateRange(sod, RX, 0, &n))) for (i = 0; i < n; i++) { double x = rate < r[i].lo ? r[i].lo : rate > r[i].hi ? r[i].hi : rate; if (!best || (x >= rate ? (best < rate || x < best) : (x > best && best < rate))) best = x; }
  if (best) rate = best;
  so.Device_setSampleRate(sod, RX, 0, rate); if (so.Device_getSampleRate(sod, RX, 0) > 0) rate = so.Device_getSampleRate(sod, RX, 0);
  usable = rate * 0.8; n = 0;
  if ((r = so.Device_getFrequencyRange(sod, RX, 0, &n)) && n) { lowest = r[0].lo; highest = r[0].hi; for (i = 1; i < n; i++) { if (r[i].lo < lowest) lowest = r[i].lo; if (r[i].hi > highest) highest = r[i].hi; } }
  sotune(freq); sogain(-1);
  if (!strncmp(so.getABIVersion(), "0.7", 3)) { if (((int (*)(void *, void **, int, const char *, const size_t *, size_t, const SoArgs *))so.Device_setupStream)(sod, &sos, RX, "CF32", zero, 1, 0)) sos = 0; }
  else sos = ((void *(*)(void *, int, const char *, const size_t *, size_t, const SoArgs *))so.Device_setupStream)(sod, RX, "CF32", zero, 1, 0);
  if (!sos || so.Device_activateStream(sod, sos, 0, 0, 0)) { bad("open", "soapy %s", so.Device_lastError()); so.Device_unmake(sod); return 1; }
  strcpy(named, "SoapySDR"); go(&sot, sorun); return 0;
}
static void soclose(void) { SET(sostop, 1); join(sot); so.Device_deactivateStream(sod, sos, 0, 0); so.Device_closeStream(sod, sos); so.Device_unmake(sod); }

static const Kind KINDS[] = {
  { "sdrplay", splist, spopen1, sptune, spgain, spstep, spclose, spknob }, { "rtlsdr", rtlist, rtopen, rttune, rtgain, once, rtclose, 0 }, { "airspyhf", ahlist, ahopen, ahtune, ahgain, ahstep, ahclose, ahknob },
  { "hackrf", hklist, hkopen, hktune, hkgain, hkstep, hkclose, hkknob }, { "soapy", solist, soopen, sotune, sogain, once, soclose, 0 },
};
#define N (int)(sizeof KINDS / sizeof *KINDS)

static int usb(void) {
#ifdef _WIN32
  ULONG n = 0; char *b, *p;
  if (CM_Get_Device_ID_List_SizeA(&n, "USB", CM_GETIDLIST_FILTER_ENUMERATOR | CM_GETIDLIST_FILTER_PRESENT) || !(b = calloc(n + 2, 1)) || CM_Get_Device_ID_ListA("USB", b, n, CM_GETIDLIST_FILTER_ENUMERATOR | CM_GETIDLIST_FILTER_PRESENT)) return 1;
  for (p = b; *p; p += strlen(p) + 1) printf("%s\n", p);
#endif
  return 0;
}

/* ---- commands come in on their own thread, the main one carries them out */
static mutex cmd; static double c_freq; static int c_gain, c_len, c_ms, c_new, c_quit; static double c_off; static int c_half; static struct { char id[12]; int v; } c_knob[16]; static int c_knobs;
THREAD(input) {
  char s[200], id[12]; double f; int a, b, i; (void)p_;
  while (fgets(s, sizeof s, stdin)) {
    lock(&cmd);
    if (s[0] == 'F' && sscanf(s + 1, "%lf", &f) == 1) { c_freq = f; c_new |= 1; }
    else if (s[0] == 'G' && sscanf(s + 1, "%d", &a) == 1) { c_gain = a < -1 ? -1 : a > 100 ? 100 : a; c_new |= 2; }
    else if (s[0] == 'B' && sscanf(s + 1, "%d %d", &a, &b) == 2 && a >= 64 && a <= MAX && b >= 10) { c_len = a; c_ms = b; c_new |= 4; }
    else if (s[0] == 'Z' && sscanf(s + 1, "%lf %d", &f, &a) == 2 && a >= 0 && a <= STAGES) { c_off = f; c_half = a; c_new |= 8; }
    else if (s[0] == 'K' && sscanf(s + 1, "%11s %d", id, &a) == 2) { for (i = 0; i < c_knobs && strcmp(c_knob[i].id, id); i++) {} if (i < 16) { strcpy(c_knob[i].id, id); c_knob[i].v = a; if (i == c_knobs) c_knobs++; c_new |= 16; } }
    else if (s[0] == 'X') { unlock(&cmd); break; }
    unlock(&cmd);
  }
  lock(&cmd); c_quit = 1; unlock(&cmd);
  return 0;
}

static int run(const Kind *k, const char *id, const char *ant) {
  thread t; double next = 0, heard; int n, g = -1, quit = 0;
  hbmake();
  go(&t, input);
  /* the first tuning is there before the radio is opened */
  for (n = 0; n < 200 && !quit; n++) { lock(&cmd); if (c_new & 1) { freq = c_freq; c_new &= ~1; n = 1000; } quit = c_quit; unlock(&cmd); if (n < 200) nap(5); }
  if (quit) return 0;
  if (freq <= 0) freq = 14.1e6;
  if (k->open(id, ant)) return 1;
  clean(named); clean(ants);
  text('I', "%s\t%.0f\t%.0f\t%.0f\t%.0f\t%s", named, rate, usable, lowest, highest, ants);
  if (*knobs) text('S', "%s", knobs);
  for (heard = now();;) {
    double f = 0; int z = 0, kn = 0, i; struct { char id[12]; int v; } kk[16]; n = 0;
    lock(&cmd);
    if (c_quit) quit = 1;
    if (c_new & 1) f = c_freq;
    if (c_new & 2) { g = c_gain; n = 1; }
    if ((c_new & 4) && GET(state) != 1) { want = c_len; pause_ms = c_ms; c_new &= ~4; }
    if (c_new & 8) { SET(state, 0); z = 1; }
    if (c_new & 16) { kn = c_knobs; memcpy(kk, c_knob, sizeof kk); c_knobs = 0; }
    c_new &= 4; unlock(&cmd);
    if (quit) break;
    if (f > 0 && f != freq) { SET(state, 0); nap(2); if (!k->tune(f)) freq = f; else text('O', "tune"); skip_till = now() + 40; }
    if (z) { nap(2); lock(&cmd); znext.off = c_off; znext.n = c_half; unlock(&cmd); SET(znew, 1); skip_till = now() + 20; }
    for (i = 0; i < kn; i++) if (k->knob) { k->knob(kk[i].id, kk[i].v); skip_till = now() + 40; }
    if (n) { k->gain(g); skip_till = now() + 40; }
    if (GET(state) == 2) { double h[2] = { freq + (zoom.n ? zoom.off : 0), rate / (1 << zoom.n) }; block('Q', h, 16, buf, (uint32_t)have * 8); SET(state, 0); }
    if (GET(state) == 0 && now() >= next && now() >= skip_till) { have = 0; { int s; for (s = 0; s < STAGES; s++) st[s].n = 0; } next = now() + pause_ms; SET(state, 1); }
    if (GET(fed)) { SET(fed, 0); heard = now(); }
    if (GET(gone) || now() - heard > 4000) { bad("lost", "%s", k->kind); break; }
    k->step();
    if (ferror(stdout)) break;
  }
  SET(state, 0); fflush(stdout);
  k->close();
  return 0;
}

int main(int n, char **v) {
  int i;
#ifdef _WIN32
  WCHAR **w = CommandLineToArgvW(GetCommandLineW(), &n);
  for (i = 0; w && i < n; i++) { int z = WideCharToMultiByte(CP_UTF8, 0, w[i], -1, 0, 0, 0, 0); v[i] = malloc(z); WideCharToMultiByte(CP_UTF8, 0, w[i], -1, v[i], z, 0, 0); }
  _setmode(1, _O_BINARY); SetDllDirectoryA(""); SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOOPENFILEERRORBOX);
  InitializeCriticalSection(&say); InitializeCriticalSection(&cmd);
#else
  pthread_mutex_init(&say, 0); pthread_mutex_init(&cmd, 0);
#endif
  if (n > 1 && !strcmp(v[1], "usb")) return usb();
  /* one kind for each call, so a library that crashes takes only its own list along */
  if (n > 2 && !strcmp(v[1], "list")) { listing = 1; folder = n > 3 ? v[3] : ""; for (i = 0; i < N; i++) if (!strcmp(v[2], KINDS[i].kind)) KINDS[i].list(); fflush(stdout); return 0; }
  if (n > 5 && !strcmp(v[1], "run")) { rate = atof(v[4]); folder = n > 6 ? v[6] : ""; for (i = 0; i < N; i++) if (!strcmp(v[2], KINDS[i].kind)) return run(&KINDS[i], v[3], v[5]); }
  return 2;
}
