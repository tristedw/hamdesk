/* Runs a noise model that src/core/noise/plain.ts has turned into a list of steps. For processors without SSE4.1,
   where the usual runner will not start. Two builds of the same thing:

   inside the app
     clang --target=wasm32 -O3 -mno-simd128 -mbulk-memory -fno-builtin -nostdlib -Wl,--no-entry -Wl,--allow-undefined -Wl,-z,stack-size=4096 -Wl,--export=__heap_base -o noise.wasm native/noise.c
     base64 -w0 noise.wasm goes into src/core/noise/kernel.ts
   on Windows as "hdwin noise", see hdwin.c. That one uses SSE2 and takes a quarter of the time. */
typedef float f;
typedef int i;
#ifdef __wasm__
#define E(n) __attribute__((export_name(#n)))
#define M(n) __attribute__((import_module("m"), import_name(#n)))
M(pow) float powf(float, float); M(tanh) float tanhf(float); M(log) float logf(float); M(exp) float expf(float);
#define sqrtf __builtin_sqrtf
#define memmove __builtin_memmove
#define AT(o) ((f *)(o))
#define BASE
#define PASS
#define SLOW static __attribute__((noinline))
#else
#include <math.h>
#include <string.h>
#include <emmintrin.h>
#define E(n) static
#define AT(o) ((f *)(base + (o)))
#define BASE char *base,
#define PASS base,
#define SLOW static
#endif
#define IT(o) ((i *)AT(o))

/* y[c][j] = b[c] + sum over r of w[c][r] * p[r][j]. w is packed 4 outputs at a time, p 2 columns at a time */
#ifdef __SSE2__
#define V __m128
#define ld _mm_load_ps
#define mac(a, x, y) a = _mm_add_ps(a, _mm_mul_ps(x, y))
static void put(V a, V c, f *y, i st) { V l = _mm_unpacklo_ps(a, c), h = _mm_unpackhi_ps(a, c); _mm_storel_pi((__m64 *)y, l); _mm_storeh_pi((__m64 *)(y + st), l); _mm_storel_pi((__m64 *)(y + 2 * st), h); _mm_storeh_pi((__m64 *)(y + 3 * st), h); }
static void k3(i r, const f *w, const f *p, f *y, i st, const f *b) {
  const f *w1 = w + 4 * r, *w2 = w1 + 4 * r; i n = r;
  V a0 = ld(b), a1 = ld(b + 4), a2 = ld(b + 8), c0 = a0, c1 = a1, c2 = a2;
  do {
    V u = _mm_load1_ps(p), v = _mm_load1_ps(p + 1), x = ld(w), y1 = ld(w1), z = ld(w2);
    mac(a0, u, x); mac(c0, v, x); mac(a1, u, y1); mac(c1, v, y1); mac(a2, u, z); mac(c2, v, z);
    w += 4; w1 += 4; w2 += 4; p += 2;
  } while (--n);
  put(a0, c0, y, st); put(a1, c1, y + 4 * st, st); put(a2, c2, y + 8 * st, st);
}
static void k1(i r, const f *w, const f *p, f *y, i st, const f *b) {
  V a = ld(b), c = a;
  do { V x = ld(w); mac(a, _mm_load1_ps(p), x); mac(c, _mm_load1_ps(p + 1), x); w += 4; p += 2; } while (--r);
  put(a, c, y, st);
}
static void gemm(i co, i r, i n, const f *w, const f *p, const f *b, f *y) {
  for (i j = 0; j < n; j += 2, p += 2 * r) { i c = 0; for (; c + 12 <= co; c += 12) k3(r, w + c * r, p, y + c * n + j, n, b + c); for (; c < co; c += 4) k1(r, w + c * r, p, y + c * n + j, n, b + c); }
}
static void vm(i r, i n, const f *x, const f *w, f *y) {
  i j = 0;
  for (; j + 16 <= n; j += 16, w += 16 * r) {
    V a = _mm_setzero_ps(), b = a, c = a, d = a; const f *w1 = w + 4 * r, *w2 = w1 + 4 * r, *w3 = w2 + 4 * r;
    for (i k = 0; k < 4 * r; k += 4) { V u = _mm_load1_ps(x + (k >> 2)); mac(a, u, ld(w + k)); mac(b, u, ld(w1 + k)); mac(c, u, ld(w2 + k)); mac(d, u, ld(w3 + k)); }
    _mm_storeu_ps(y + j, a); _mm_storeu_ps(y + j + 4, b); _mm_storeu_ps(y + j + 8, c); _mm_storeu_ps(y + j + 12, d);
  }
  for (; j < n; j += 4, w += 4 * r) { V a = _mm_setzero_ps(); for (i k = 0; k < r; k++) mac(a, _mm_load1_ps(x + k), ld(w + 4 * k)); _mm_storeu_ps(y + j, a); }
}
/* two rows through the same matrix, so it comes out of memory once */
static void vm2(i r, i n, const f *x, const f *w, f *y, const f *x2, f *y2) {
  i j = 0;
  for (; j + 8 <= n; j += 8, w += 8 * r) {
    V a = _mm_setzero_ps(), b = a, c = a, d = a; const f *w1 = w + 4 * r;
    for (i k = 0; k < r; k++) { V u = _mm_load1_ps(x + k), v = _mm_load1_ps(x2 + k), p = ld(w + 4 * k), q = ld(w1 + 4 * k); mac(a, u, p); mac(b, u, q); mac(c, v, p); mac(d, v, q); }
    _mm_storeu_ps(y + j, a); _mm_storeu_ps(y + j + 4, b); _mm_storeu_ps(y2 + j, c); _mm_storeu_ps(y2 + j + 4, d);
  }
  if (j < n) { vm(r, n - j, x, w, y + j); vm(r, n - j, x2, w, y2 + j); }
}
#else
/* 4 outputs by 2 columns at a time, that is what fits in 16 registers */
static void k42(i r, const f *restrict w, const f *restrict p, f *restrict y, i ld, const f *b) {
  f a0 = b[0], a1 = b[1], a2 = b[2], a3 = b[3], c0 = a0, c1 = a1, c2 = a2, c3 = a3;
  do {
    f u = p[0], v = p[1], t;
    t = w[0]; a0 += t * u; c0 += t * v;
    t = w[1]; a1 += t * u; c1 += t * v;
    t = w[2]; a2 += t * u; c2 += t * v;
    t = w[3]; a3 += t * u; c3 += t * v;
    w += 4; p += 2;
  } while (--r);
  y[0] = a0; y[1] = c0; y += ld; y[0] = a1; y[1] = c1; y += ld; y[0] = a2; y[1] = c2; y += ld; y[0] = a3; y[1] = c3;
}
static void gemm(i co, i r, i n, const f *w, const f *p, const f *b, f *y) {
  for (i j = 0; j < n; j += 2, p += 2 * r) for (i c = 0; c < co; c += 4) k42(r, w + c * r, p, y + c * n + j, n, b + c);
}
/* row times matrix, w is stored 4 columns at a time */
static void vm(i r, i n, const f *x, const f *w, f *y) {
  for (i j = 0; j < n; j += 4) {
    f a = 0, b = 0, c = 0, d = 0; const f *q = x; i k = r;
    do { f u = *q++; a += u * w[0]; b += u * w[1]; c += u * w[2]; d += u * w[3]; w += 4; } while (--k);
    y[j] = a; y[j + 1] = b; y[j + 2] = c; y[j + 3] = d;
  }
}
static void vm2(i r, i n, const f *x, const f *w, f *y, const f *x2, f *y2) {
  for (i j = 0; j < n; j += 4) {
    f a = 0, b = 0, c = 0, d = 0, e = 0, g = 0, h = 0, l = 0; const f *q = x, *s = x2; i k = r;
    do { f u = *q++, v = *s++, t; t = w[0]; a += u * t; e += v * t; t = w[1]; b += u * t; g += v * t; t = w[2]; c += u * t; h += v * t; t = w[3]; d += u * t; l += v * t; w += 4; } while (--k);
    y[j] = a; y[j + 1] = b; y[j + 2] = c; y[j + 3] = d; y2[j] = e; y2[j + 1] = g; y2[j + 2] = h; y2[j + 3] = l;
  }
}
#endif
/* rows picked by address, every st-th value */
static void pack(BASE i r, i n, i st, const i *rows, f *p) {
  for (i j = 0; j < n; j += 2) for (i k = 0; k < r; k++) { const f *q = AT(rows[k]) + j * st; *p++ = q[0]; *p++ = q[st]; }
}
SLOW f one(i k, f v) {
  switch (k) { case 0: return -v; case 1: return sqrtf(v); case 2: return logf(v); case 3: return expf(v); case 4: return tanhf(v); case 5: return 1 / (1 + expf(-v)); case 6: return 1 / v; default: return v < 0 ? -v : v; }
}
SLOW f two(i k, f a, f b) {
  switch (k) { case 0: return a + b; case 1: return a - b; case 2: return a * b; case 3: return a / b; case 4: return b == 2 ? a * a : b == 0.5f ? sqrtf(a) : powf(a, b); default: return a == b; }
}

/* Each step is its number, how many values follow, then those. Places are in bytes from the start of memory. */
E(run) void run(BASE const i *p) {
  for (; *p; p += 2 + p[1]) {
    const i *a = p + 2, n = a[0];
    switch (*p) {
      case 1: memmove(AT(a[1]), AT(a[2]), n * 4); break;
      case 2: { f *y = AT(a[1]); const f *x = AT(a[2]); for (i k = 0; k < a[3]; k++) memmove(y + k * a[4], x + k * a[5], n * 4); break; }
      case 3: pack(PASS n, a[1], a[2], IT(a[3]), AT(a[4])); break;
      case 4: gemm(n, a[1], a[2], AT(a[3]), AT(a[4]), AT(a[5]), AT(a[6])); break;
      case 5: vm(n, a[1], AT(a[2]), AT(a[3]), AT(a[4])); break;
      /* sign tricks on the bits, a jump for each value would be slow */
      case 6: { const i *x = IT(a[1]); i *y = IT(a[2]); for (i k = 0; k < n; k++) y[k] = x[k] & ~(x[k] >> 31); break; }
      case 7: { const i *x = IT(a[1]); f *y = AT(a[2]), s = *(const f *)&a[3] - 1; for (i k = 0; k < n; k++) { union { i i; f f; } u, v; u.i = v.i = x[k]; v.i &= v.i >> 31; y[k] = u.f + s * v.f; } break; }
      case 8: { const f *x = AT(a[1]), s = *(const f *)&a[3], b = *(const f *)&a[4]; f *y = AT(a[2]); for (i k = 0; k < n; k++) y[k] = x[k] * s + b; break; }
      case 9: { const f *x = AT(a[1]), *z = AT(a[2]); f *y = AT(a[3]); const i sx = a[4], sz = a[5];
        switch (a[6]) {
          case 0: for (i k = 0; k < n; k++) y[k] = x[k * sx] + z[k * sz]; break;
          case 1: for (i k = 0; k < n; k++) y[k] = x[k * sx] - z[k * sz]; break;
          case 2: for (i k = 0; k < n; k++) y[k] = x[k * sx] * z[k * sz]; break;
          default: for (i k = 0; k < n; k++) y[k] = two(a[6], x[k * sx], z[k * sz]);
        } break; }
      case 10: { const f *x = AT(a[1]), *z = AT(a[2]); f *y = AT(a[3]); const i *ix = IT(a[4]), *iz = IT(a[5]); for (i k = 0; k < n; k++) y[k] = two(a[6], x[ix[k]], z[iz[k]]); break; }
      case 11: { const f *x = AT(a[1]); f *y = AT(a[2]); for (i k = 0; k < n; k++) y[k] = one(a[3], x[k]); break; }
      case 12: { const f *x = AT(a[1]); f *y = AT(a[2]); const i *ix = IT(a[3]); for (i k = 0; k < n; k++) y[k] = x[ix[k]]; break; }
      case 13: { const f *x = AT(a[1]), lo = *(const f *)&a[3], hi = *(const f *)&a[4]; f *y = AT(a[2]); for (i k = 0; k < n; k++) y[k] = x[k] < lo ? lo : x[k] > hi ? hi : x[k]; break; }
      /* mean, a[4] results */
      case 14: { const f *x = AT(a[1]); f *y = AT(a[2]); const i *to = IT(a[3]), m = a[4]; for (i k = 0; k < m; k++) y[k] = 0; for (i k = 0; k < n; k++) y[to[k]] += x[k]; for (i k = 0; k < m; k++) y[k] *= (f)m / n; break; }
      case 16: vm2(n, a[1], AT(a[2]), AT(a[3]), AT(a[4]), AT(a[5]), AT(a[6])); break;
      /* newest frame into the ring, then where each row is now. The oldest one sits right after the newest */
      case 15: { const i chans = a[1], width = a[2], slots = a[3], taps = a[4], gap = a[5]; i *at = IT(a[6]), *rows = IT(a[7]); const i hist = a[8], size = chans * width;
        memmove(AT(hist) + *at * size, AT(a[9]), size * 4);
        for (i t = 0; t < taps; t++) for (i c = 0, s = hist + ((*at + 1 + t * gap) % slots) * size * 4; c < chans; c++) rows[c * taps + t] = s + c * width * 4;
        *at = (*at + 1) % slots; break; }
    }
  }
}

#ifndef __wasm__
#include <stdio.h>
#include <stdlib.h>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif
/* in: 'HDN1', memory size, steps, input, values a block, output, how many to clear, pairs of place and length, then the memory.
   After that a count of blocks and their samples, or -1 to forget everything. Out: as many samples back. */
int noise(FILE *in, FILE *out) {
  i h[7], c[128];
#ifdef _WIN32
  _setmode(_fileno(in), _O_BINARY); _setmode(_fileno(out), _O_BINARY);
#endif
  if (fread(h, 4, 7, in) != 7 || h[0] != 0x314e4448 || h[1] < 16 || h[1] > 1 << 28 || h[4] < 1 || h[4] > 4800 || h[6] < 0 || h[6] > 64 || fread(c, 8, h[6], in) != (size_t)h[6]) return 2;
  char *raw = malloc(h[1] + 80), *base = (char *)(((size_t)raw + 63) & ~(size_t)63);
  if (!raw || fread(base, 1, h[1], in) != (size_t)h[1]) return 3;
  /* numbers too small to matter are very slow, make them 0 */
  _mm_setcsr(_mm_getcsr() | 0x8000);
  static f buf[4800 * 8];
  for (i n; fread(&n, 4, 1, in) == 1;) {
    if (n == -1) { for (i k = 0; k < h[6]; k++) memset(base + c[2 * k], 0, c[2 * k + 1] * 4); continue; }
    if (n < 1 || n * h[4] > 4800 * 8 || fread(buf, 4 * h[4], n, in) != (size_t)n) return 4;
    for (i k = 0; k < n; k++) { memcpy(base + h[3], buf + k * h[4], h[4] * 4); run(base, (const i *)(base + h[2])); memcpy(buf + k * h[4], base + h[5], h[4] * 4); }
    if (fwrite(buf, 4 * h[4], n, out) != (size_t)n || fflush(out)) return 5;
  }
  return 0;
}
#ifdef ALONE
int main(void) { return noise(stdin, stdout); }
#endif
#endif
