/* Stands in for inpoutx64.dll and writes down every pin change with its time. */
#include <windows.h>
#include <stdio.h>
static FILE *f;
__declspec(dllexport) void __stdcall Out32(short p, short v) { LARGE_INTEGER t, q; QueryPerformanceCounter(&t); QueryPerformanceFrequency(&q); if (!f) f = fopen("lpt.log", "w"); fprintf(f, "%lld %x %d\n", t.QuadPart * 1000000 / q.QuadPart, p & 0xffff, v); fflush(f); }
__declspec(dllexport) short __stdcall Inp32(short p) { (void)p; return 0x77; }
__declspec(dllexport) BOOL __stdcall IsInpOutDriverOpen(void) { return TRUE; }
