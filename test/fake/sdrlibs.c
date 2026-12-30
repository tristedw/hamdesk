/* Pretend SDR libraries for the tests. cc -shared -fPIC -DLIB=n, on a band with carriers at 14.025, 14.100 and 14.200 MHz.
   FAKE_SDR picks trouble: busy, none, service, driver, die, loud. */
#define main unused_main
#include "../../native/sdr.c"
#undef main
#ifdef _WIN32
#define OUT __declspec(dllexport)
#else
#define OUT
#endif
static volatile double f0 = 14.1e6, fs0 = 2e6; static volatile int stop0; static double amp = 0.01;
static int trouble(const char *w) { const char *e = getenv("FAKE_SDR"); return e && strstr(e, w) != 0; }
static void note(const char *f, double v) { const char *p = getenv("FAKE_LOG"); FILE *o = p ? fopen(p, "a") : 0; if (o) { fprintf(o, "%s %.0f\n", f, v); fclose(o); } }
static void wave(float *o, int n) {
  static double ph[5]; static unsigned r = 1; const double at[5] = { 14.025e6, 14.1e6, 14.2e6, 14.061e6, 14.2471e6 }, lv[5] = { 1, 0.3, 0.1, 0.00018, 0.00018 }; int c = trouble("weak") ? 5 : 3, f = c == 5 ? 3 : 0;
  for (int i = 0; i < n; i++) {
    double a = 0, b = 0;
    for (int k = f; k < c; k++) { double d = at[k] - f0; if (fabs(d) > fs0 / 2) continue; ph[k] += 2 * M_PI * d / fs0; if (ph[k] > M_PI) ph[k] -= 2 * M_PI; if (ph[k] < -M_PI) ph[k] += 2 * M_PI; a += lv[k] * cos(ph[k]); b += lv[k] * sin(ph[k]); }
    r = r * 1103515245 + 12345; a += ((r >> 16 & 255) / 255. - .5) * .02; r = r * 1103515245 + 12345; b += ((r >> 16 & 255) / 255. - .5) * .02;
    o[2 * i] = (float)(a * amp * 20) + 0.02f; o[2 * i + 1] = (float)(b * amp * 20);
  }
}
/* real time, near enough */
static void pace(int n) { static double due; double t = now(); if (due < t - 200) due = t; due += n * 1e3 / fs0; if (due - t > 1) nap((int)(due - t)); }
static int dying(void) { static double t; if (!t) t = now(); return trouble("die") && now() - t > 1500; }

#if LIB == 1
typedef struct { unsigned red, lna; double now; } FG;
static SpCb fcb; static SpDevP fd; static SpCh fc; static SpP fp = { &fd, &fc, &fc }; static thread ft; static int held;
THREAD(play) { static float w[2 * 1344]; static short a[1344], b[1344]; int loud = trouble("loud"), t = 0; (void)p_; while (!stop0) { wave(w, 1344); for (int i = 0; i < 1344; i++) { a[i] = (short)(w[2 * i] * 32767); b[i] = (short)(w[2 * i + 1] * 32767); } if (dying()) return 0; fcb.a(a, b, 0, 1344, 0, 0); if (loud && ++t == 200) fcb.ev(1, 1, &(int){ 0 }, 0); pace(1344); } return 0; }
OUT int sdrplay_api_Open(void) { return trouble("service") ? 14 : 0; }
OUT int sdrplay_api_Close(void) { note("close", 0); return 0; }
OUT int sdrplay_api_ApiVersion(float *v) { *v = 3.15f; return 0; }
OUT int sdrplay_api_LockDeviceApi(void) { return 0; }
OUT int sdrplay_api_UnlockDeviceApi(void) { return 0; }
OUT int sdrplay_api_GetDevices(SpDev *d, unsigned *n, unsigned m) { (void)m; *n = 0; if (trouble("none")) return 0; strcpy(d->ser, "2305012345"); d->hw = 4; d->tuner = 1; *n = 1; return 0; }
OUT int sdrplay_api_SelectDevice(SpDev *d) { if (trouble("busy")) return 1; d->dev = &fd; held = 1; return 0; }
OUT int sdrplay_api_ReleaseDevice(SpDev *d) { (void)d; note("release", held); held = 0; return 0; }
OUT int sdrplay_api_GetDeviceParams(void *d, SpP **p) { (void)d; *p = &fp; return 0; }
OUT int sdrplay_api_Init(void *d, SpCb *c, void *x) { (void)d; (void)x; fcb = *c; f0 = fc.t.rf.hz; fs0 = fd.fs.hz; note("init", f0); note("ant", fd.dx.ant); go(&ft, play); return 0; }
OUT int sdrplay_api_Uninit(void *d) { (void)d; stop0 = 1; join(ft); note("uninit", 0); return 0; }
/* takes 8 gain steps, like the real ones it says no to more */
OUT int sdrplay_api_Update(void *d, int t, unsigned r, unsigned e) { (void)d; (void)t; (void)e; if (r == 0x20000) { f0 = fc.t.rf.hz; note("tune", f0); } if (r == 0x8000) { if (fc.t.gain.lna > 7) return 4; note("lna", fc.t.gain.lna); note("red", fc.t.gain.red); if (fcb.ev) fcb.ev(0, 1, &(FG){ (unsigned)fc.t.gain.red, 0, 60 }, 0); } if (r == 0x1000000) note("agc", fc.c.agc.on); if (e == 8) note("notch", fd.dx.notch); if (r == 0x4000000) note("ack", 0); return 0; }
OUT const char *sdrplay_api_GetErrorString(int e) { (void)e; return "sdrplay_api_Fail"; }
#elif LIB == 2
OUT uint32_t rtlsdr_get_device_count(void) { return trouble("none") ? 0 : 1; }
OUT const char *rtlsdr_get_device_name(uint32_t i) { (void)i; return "Generic RTL2832U"; }
OUT int rtlsdr_get_device_usb_strings(uint32_t i, char *m, char *p, char *s) { (void)i; strcpy(m, "Realtek"); strcpy(p, "RTL2838UHIDIR"); strcpy(s, "00000001"); return 0; }
OUT int rtlsdr_open(void **d, uint32_t i) { (void)i; *d = (void *)1; return trouble("driver") ? -12 : trouble("busy") ? -6 : 0; }
OUT int rtlsdr_close(void *d) { (void)d; note("close", 0); return 0; }
OUT int rtlsdr_set_center_freq(void *d, uint32_t f) { (void)d; f0 = f; note("tune", f); return 0; }
OUT int rtlsdr_set_sample_rate(void *d, uint32_t r) { (void)d; fs0 = r; note("rate", r); return 0; }
OUT int rtlsdr_set_tuner_gain_mode(void *d, int m) { (void)d; note("manual", m); return 0; }
OUT int rtlsdr_set_tuner_gain(void *d, int g) { (void)d; note("gain", g); return 0; }
OUT int rtlsdr_get_tuner_gains(void *d, int *g) { (void)d; if (g) { g[0] = 0; g[1] = 100; g[2] = 200; g[3] = 300; g[4] = 496; } return 5; }
OUT int rtlsdr_set_direct_sampling(void *d, int m) { (void)d; note("direct", m); return 0; }
OUT int rtlsdr_reset_buffer(void *d) { (void)d; return 0; }
OUT int rtlsdr_read_async(void *d, void (*cb)(unsigned char *, uint32_t, void *), void *c, uint32_t n, uint32_t l) { static float w[65536]; static unsigned char b[65536]; (void)d; (void)n; amp = 0.03; while (!stop0 && !dying()) { wave(w, (int)l / 2); for (uint32_t i = 0; i < l; i++) { float v = w[i] * 128 + 127.4f; b[i] = v < 0 ? 0 : v > 255 ? 255 : (unsigned char)v; } cb(b, l, c); pace((int)l / 2); } return 0; }
OUT int rtlsdr_cancel_async(void *d) { (void)d; stop0 = 1; return 0; }
#elif LIB == 3
static thread ft; static int (*acb)(AhT *);
THREAD(play) { static float w[4096]; AhT t = { 0, 0, w, 2048, 0 }; (void)p_; amp = 0.00005; while (!stop0 && !dying()) { wave(w, 2048); acb(&t); pace(2048); } stop0 = 1; return 0; }
OUT int airspyhf_list_devices(uint64_t *s, int n) { (void)n; if (trouble("none")) return 0; if (s) s[0] = 0x3b52ab5dada12535ull; return 1; }
OUT int airspyhf_open(void **d) { *d = (void *)1; return trouble("busy") ? -1 : 0; }
OUT int airspyhf_open_sn(void **d, uint64_t s) { return s == 0x3b52ab5dada12535ull ? airspyhf_open(d) : -1; }
OUT int airspyhf_close(void *d) { (void)d; note("close", 0); return 0; }
OUT int airspyhf_start(void *d, int (*f)(AhT *), void *c) { (void)d; (void)c; acb = f; go(&ft, play); return 0; }
OUT int airspyhf_stop(void *d) { (void)d; stop0 = 1; join(ft); return 0; }
OUT int airspyhf_set_freq(void *d, uint32_t f) { (void)d; f0 = f; note("tune", f); return 0; }
OUT int airspyhf_get_samplerates(void *d, uint32_t *b, uint32_t n) { (void)d; if (!n) *b = 4; else { b[0] = 912000; b[1] = 768000; b[2] = 384000; b[3] = 192000; } return 0; }
OUT int airspyhf_set_samplerate(void *d, uint32_t r) { (void)d; fs0 = r; note("rate", r); return 0; }
OUT int airspyhf_set_hf_agc(void *d, uint8_t v) { (void)d; note("agc", v); return 0; }
OUT int airspyhf_set_hf_att(void *d, uint8_t v) { (void)d; note("att", v); return 0; }
OUT int airspyhf_is_streaming(void *d) { (void)d; return !stop0; }
#elif LIB == 4
static thread ft; static int (*hcb)(HkT *);
THREAD(play) { static float w[131072]; static int8_t b[131072]; HkT t = { 0, (uint8_t *)b, 131072, 131072, 0, 0 }; (void)p_; amp = 0.03; while (!stop0) { wave(w, 65536); for (int i = 0; i < 131072; i++) b[i] = (int8_t)(w[i] * 127); hcb(&t); pace(65536); } return 0; }
OUT int hackrf_init(void) { return 0; }
OUT HkL *hackrf_device_list(void) { static char *s[] = { "0000000000000000457863c82f3b4d5f" }; static HkL l; l.serial = s; l.n = trouble("none") ? 0 : 1; return &l; }
OUT void hackrf_device_list_free(HkL *l) { (void)l; }
OUT int hackrf_open_by_serial(const char *s, void **d) { (void)s; *d = (void *)1; return trouble("busy") ? -6 : 0; }
OUT int hackrf_close(void *d) { (void)d; note("close", 0); return 0; }
OUT int hackrf_start_rx(void *d, int (*f)(HkT *), void *c) { (void)d; (void)c; hcb = f; go(&ft, play); return 0; }
OUT int hackrf_stop_rx(void *d) { (void)d; stop0 = 1; join(ft); return 0; }
OUT int hackrf_set_freq(void *d, uint64_t f) { (void)d; f0 = (double)f; return 0; }
OUT int hackrf_set_sample_rate(void *d, double r) { (void)d; fs0 = r; return 0; }
OUT int hackrf_set_baseband_filter_bandwidth(void *d, uint32_t r) { (void)d; note("filter", r); return 0; }
OUT int hackrf_set_amp_enable(void *d, uint8_t v) { (void)d; note("amp", v); return 0; }
OUT int hackrf_set_lna_gain(void *d, uint32_t v) { (void)d; note("lna", v); return v % 8; }
OUT int hackrf_set_vga_gain(void *d, uint32_t v) { (void)d; note("vga", v); return v % 2; }
OUT int hackrf_is_streaming(void *d) { (void)d; return 1; }
#elif LIB == 5
static char *ak[] = { "driver", "label", "serial" }, *av[] = { "lime", "LimeSDR Mini", "1D3AC5" }, *bv[] = { "rtlsdr", "Generic RTL2832U", "1" }, *cv[] = { "audio", "Built-in", "0" }; static SoArgs args[3] = { { 3, ak, av }, { 3, ak, bv }, { 3, ak, cv } };
OUT const char *SoapySDR_getABIVersion(void) { return "0.8"; }
OUT void SoapySDRKwargsList_clear(SoArgs *a, size_t n) { (void)a; (void)n; }
OUT char *SoapySDRKwargs_toString(const SoArgs *a) { static char s[3][200]; int k = (int)(a - args); snprintf(s[k], 200, "driver=%s, label=%s, serial=%s", a->v[0], a->v[1], a->v[2]); return s[k]; }
OUT const char *SoapySDRKwargs_get(const SoArgs *a, const char *k) { for (size_t i = 0; i < a->n; i++) if (!strcmp(a->k[i], k)) return a->v[i]; return 0; }
OUT const char *SoapySDRDevice_lastError(void) { return "no match"; }
OUT SoArgs *SoapySDRDevice_enumerateStrArgs(const char *s, size_t *n) { (void)s; *n = trouble("none") ? 0 : 3; return args; }
OUT void *SoapySDRDevice_makeStrArgs(const char *s) { return strstr(s, "driver=lime") && !trouble("busy") ? (void *)1 : 0; }
OUT int SoapySDRDevice_unmake(void *d) { (void)d; note("close", 0); return 0; }
OUT void *SoapySDRDevice_setupStream(void *d, int dir, const char *f, const size_t *c, size_t n, const SoArgs *a) { (void)d; (void)a; return dir == 1 && !strcmp(f, "CF32") && c[0] == 0 && n == 1 ? (void *)2 : 0; }
OUT int SoapySDRDevice_activateStream(void *d, void *s, int f, long long t, size_t n) { (void)d; (void)s; (void)f; (void)t; (void)n; return 0; }
OUT int SoapySDRDevice_deactivateStream(void *d, void *s, int f, long long t) { (void)d; (void)s; (void)f; (void)t; return 0; }
OUT int SoapySDRDevice_closeStream(void *d, void *s) { (void)d; (void)s; return 0; }
OUT int SoapySDRDevice_readStream(void *d, void *s, void *const *b, size_t n, int *f, long long *t, long w) { (void)d; (void)s; (void)f; (void)t; (void)w; if (n > 4096) n = 4096; wave(b[0], (int)n); pace((int)n); return (int)n; }
OUT char **SoapySDRDevice_listAntennas(void *d, int x, size_t c, size_t *n) { static char *a[] = { "LNAH", "LNAW" }; (void)d; (void)x; (void)c; *n = 2; return a; }
OUT int SoapySDRDevice_setAntenna(void *d, int x, size_t c, const char *a) { (void)d; (void)x; (void)c; note(a, 1); return 0; }
OUT int SoapySDRDevice_setGainMode(void *d, int x, size_t c, _Bool a) { (void)d; (void)x; (void)c; note("agc", a); return 0; }
OUT int SoapySDRDevice_setGain(void *d, int x, size_t c, double g) { (void)d; (void)x; (void)c; note("gain", g); return 0; }
OUT _Bool SoapySDRDevice_hasGainMode(void *d, int x, size_t c) { (void)d; (void)x; (void)c; return 0; }
OUT SoRange SoapySDRDevice_getGainRange(void *d, int x, size_t c) { SoRange r = { -12, 61, 1 }; (void)d; (void)x; (void)c; return r; }
OUT int SoapySDRDevice_setFrequency(void *d, int x, size_t c, double f, const SoArgs *a) { (void)d; (void)x; (void)c; (void)a; f0 = f; return 0; }
OUT int SoapySDRDevice_setSampleRate(void *d, int x, size_t c, double r) { (void)d; (void)x; (void)c; fs0 = r; return 0; }
OUT double SoapySDRDevice_getSampleRate(void *d, int x, size_t c) { (void)d; (void)x; (void)c; return fs0; }
OUT SoRange *SoapySDRDevice_getSampleRateRange(void *d, int x, size_t c, size_t *n) { static SoRange r = { 1e5, 30.72e6, 0 }; (void)d; (void)x; (void)c; *n = 1; return &r; }
OUT SoRange *SoapySDRDevice_getFrequencyRange(void *d, int x, size_t c, size_t *n) { static SoRange r = { 1e5, 3.5e9, 0 }; (void)d; (void)x; (void)c; *n = 1; return &r; }
#endif
