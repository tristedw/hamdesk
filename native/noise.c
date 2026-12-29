/* Number crunching for the noise models on processors without SSE4.1, where the usual runner will not start.
   clang --target=wasm32 -O3 -mno-simd128 -mbulk-memory -nostdlib -Wl,--no-entry -Wl,-z,stack-size=4096 -Wl,--export=__heap_base -o noise.wasm native/noise.c
   base64 -w0 noise.wasm goes into src/core/noise/kernel.ts */
#define E(n) __attribute__((export_name(#n)))
typedef float f;
typedef int i;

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
/* y[c][j] = b[c] + sum over r of w[c][r] * p[r][j]. co goes up by 4, n by 2 */
E(gemm) void gemm(i co, i r, i n, const f *w, const f *p, const f *b, f *y) {
  for (i j = 0; j < n; j += 2, p += 2 * r) for (i c = 0; c < co; c += 4) k42(r, w + c * r, p, y + c * n + j, n, b + c);
}
/* rows picked by address, every st-th value */
E(pack) void pack(i r, i n, i st, const f *const *rows, f *p) {
  for (i j = 0; j < n; j += 2) for (i k = 0; k < r; k++) { const f *q = rows[k] + j * st; *p++ = q[0]; *p++ = q[st]; }
}
/* row times matrix, w is stored 4 columns at a time */
E(vm) void vm(i r, i n, const f *x, const f *w, f *y) {
  for (i j = 0; j < n; j += 4) {
    f a = 0, b = 0, c = 0, d = 0; const f *q = x; i k = r;
    do { f u = *q++; a += u * w[0]; b += u * w[1]; c += u * w[2]; d += u * w[3]; w += 4; } while (--k);
    y[j] = a; y[j + 1] = b; y[j + 2] = c; y[j + 3] = d;
  }
}
/* sign tricks on the bits, a jump for each value would be slow */
E(relu) void relu(i n, const i *x, i *y) { while (n--) { i v = *x++; *y++ = v & ~(v >> 31); } }
E(prelu) void prelu(i n, const f *x, f a, f *y) { a -= 1; while (n--) { union { f f; i i; } u; u.f = *x; u.i &= u.i >> 31; *y++ = *x++ + a * u.f; } }
E(add) void add(i n, const f *a, i sa, const f *b, i sb, f *y) { while (n--) { *y++ = *a + *b; a += sa; b += sb; } }
E(sub) void sub(i n, const f *a, i sa, const f *b, i sb, f *y) { while (n--) { *y++ = *a - *b; a += sa; b += sb; } }
E(mul) void mul(i n, const f *a, i sa, const f *b, i sb, f *y) { while (n--) { *y++ = *a * *b; a += sa; b += sb; } }
/* y = x * s + b */
E(line) void line(i n, const f *x, f s, f b, f *y) { while (n--) *y++ = *x++ * s + b; }
