/* Small Windows helper. It runs MMTTY or 2Tone and passes text both ways,
   it sets pins on a printer port through inpoutx64.dll, and it moves DTR and
   RTS on a serial port the app has open, for CW and FSK.

   hdwin mmtty <program> [more options]   hdwin lpt <hex address> [folder with inpoutx64.dll]
   hdwin line <process id of the app>     hdwin hold <key number>
   hdwin noise   runs a noise model, see noise.c

   in, one per line                     out
   T text   send, then back to receive  C code    character heard or sent
   A        stop now                    P 0|1     receive or transmit
   M hz     mark                        H 0|1     program is there or gone
   S hz     space                       F hz      it moved its mark
   B x100   baud                        E text    problem
   Q        quit
*/
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int noise(FILE *in, FILE *out);

enum { RXM_HANDLE = 0, RXM_REQHANDLE, RXM_EXIT, RXM_PTT, RXM_CHAR, RXM_SETBAUD = 8, RXM_SETMARK, RXM_SETSPACE };
enum { TXM_HANDLE = 0x8000, TXM_REQHANDLE, TXM_START, TXM_CHAR, TXM_PTTEVENT, TXM_MARK = 0x8007 };

static UINT msg;
static HWND me, mm;
static PROCESS_INFORMATION pi;

static void out(const char *k, long v) { printf("%s %ld\n", k, v); fflush(stdout); }
static void tell(UINT w, LPARAM l) { if (mm) PostMessageA(mm, msg, w, l); }

static void run(char *s) {
  char k = s[0]; const char *a = s[1] ? s + 2 : "";
  if (k == 'T') { tell(RXM_PTT, 2); for (; *a; a++) tell(RXM_CHAR, (unsigned char)*a); tell(RXM_PTT, 1); }
  else if (k == 'A') { tell(RXM_PTT, 4); tell(RXM_PTT, 0); }
  else if (k == 'M') tell(RXM_SETMARK, atoi(a));
  else if (k == 'S') tell(RXM_SETSPACE, atoi(a));
  else if (k == 'B') tell(RXM_SETBAUD, atoi(a));
  else if (k == 'Q') { tell(RXM_EXIT, 0); DestroyWindow(me); }
}

static LRESULT CALLBACK proc(HWND h, UINT m, WPARAM w, LPARAM l) {
  if (m == msg && msg) {
    switch (w & 0xffff) {
      case TXM_HANDLE: { BOOL first = mm != (HWND)l; mm = (HWND)l; tell(RXM_HANDLE, (LPARAM)me); if (first) out("H", 1); break; }
      case TXM_REQHANDLE: tell(RXM_HANDLE, (LPARAM)me); break;
      case TXM_CHAR: out("C", (long)(l & 0xff)); break;
      case TXM_PTTEVENT: out("P", l ? 1 : 0); break;
      case TXM_MARK: out("F", (long)l); break;
    }
    return 0;
  }
  if (m == WM_APP) { if (l) { run((char *)l); free((void *)l); } else run("Q"); return 0; }
  if (m == WM_TIMER) {
    tell(RXM_HANDLE, (LPARAM)me);
    if (pi.hProcess && WaitForSingleObject(pi.hProcess, 0) == WAIT_OBJECT_0) { out("H", 0); DestroyWindow(h); }
    return 0;
  }
  if (m == WM_DESTROY) { PostQuitMessage(0); return 0; }
  return DefWindowProcA(h, m, w, l);
}

static DWORD WINAPI reader(LPVOID x) {
  char b[4096]; (void)x;
  while (fgets(b, sizeof b, stdin)) { b[strcspn(b, "\r\n")] = 0; if (b[0]) PostMessageA(me, WM_APP, 0, (LPARAM)_strdup(b)); }
  PostMessageA(me, WM_APP, 0, 0);
  return 0;
}

static int mmtty(const char *exe, const char *more) {
  WNDCLASSA c = {0}; STARTUPINFOA si = {0}; char cmd[2048], dir[1024]; MSG m;
  msg = RegisterWindowMessageA("MMTTY");
  c.lpfnWndProc = proc; c.hInstance = GetModuleHandleA(0); c.lpszClassName = "HamdeskLink";
  RegisterClassA(&c);
  /* a real window, broadcasts do not reach message only ones */
  me = CreateWindowA("HamdeskLink", "Hamdesk link", WS_POPUP, 0, 0, 0, 0, 0, 0, c.hInstance, 0);
  snprintf(cmd, sizeof cmd, "\"%s\" -r -h%lX %s", exe, (unsigned long)(ULONG_PTR)me, more);
  strncpy(dir, exe, sizeof dir - 1); dir[sizeof dir - 1] = 0; { char *p = strrchr(dir, '\\'); if (p) *p = 0; else dir[0] = 0; }
  si.cb = sizeof si;
  if (!CreateProcessA(0, cmd, 0, 0, FALSE, 0, 0, dir[0] ? dir : 0, &si, &pi)) { printf("E could not start %s\n", exe); fflush(stdout); return 1; }
  CreateThread(0, 0, reader, 0, 0, 0);
  SetTimer(me, 1, 2000, 0);
  while (GetMessageA(&m, 0, 0, 0) > 0) { TranslateMessage(&m); DispatchMessageA(&m); }
  return 0;
}

typedef void(__stdcall *Out)(short, short);
typedef short(__stdcall *In)(short);
typedef BOOL(__stdcall *Open)(void);

/* ---- printer port
   c v      control byte now      d v   data byte now
   z        start the clock       w us v   control byte at that time
   x v      forget what is waiting, control byte now
   s        read status           Q     quit */
#define MAXQ 65536
static struct { long long at; int v; } plan[MAXQ];
static volatile LONG head, tail;
static CRITICAL_SECTION cs;
static long long zero, freq;
static Out o32; static int base;
static void (*set)(int);
static long long us(void) { LARGE_INTEGER t; QueryPerformanceCounter(&t); return t.QuadPart * 1000000 / freq; }
static void pins(int v) { o32((short)(base + 2), (short)v); }
static DWORD WINAPI player(LPVOID x) {
  (void)x; SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_TIME_CRITICAL);
  for (;;) {
    long long left = 5000;
    EnterCriticalSection(&cs);
    while (head != tail) {
      left = zero + plan[tail].at - us();
      if (left > 0) break;
      if (plan[tail].v < 0) out("D", -plan[tail].v); else set(plan[tail].v);
      tail = (tail + 1) % MAXQ; left = 5000;
    }
    LeaveCriticalSection(&cs);
    if (left > 2500) Sleep(1); else if (left > 200) Sleep(0);
  }
  return 0;
}
static void clock_on(void) {
  LARGE_INTEGER f; QueryPerformanceFrequency(&f); freq = f.QuadPart; InitializeCriticalSection(&cs); timeBeginPeriod(1);
  SetPriorityClass(GetCurrentProcess(), HIGH_PRIORITY_CLASS);
  CreateThread(0, 0, player, 0, 0, 0);
}
static int lpt(const char *addr, const char *dir) {
  char p[1024], b[256]; HMODULE d = 0; In i; Open ok;
  base = (int)strtol(addr, 0, 16);
  if (dir && *dir) { snprintf(p, sizeof p, "%s\\inpoutx64.dll", dir); d = LoadLibraryA(p); }
  if (!d) d = LoadLibraryA("inpoutx64.dll");
  if (!d) { printf("E inpoutx64.dll was not found\n"); return 1; }
  o32 = (Out)(void *)GetProcAddress(d, "Out32"); i = (In)(void *)GetProcAddress(d, "Inp32"); ok = (Open)(void *)GetProcAddress(d, "IsInpOutDriverOpen");
  if (!o32 || !i || (ok && !ok())) { printf("E the port driver did not start, run Hamdesk once as administrator\n"); return 1; }
  set = pins; clock_on();
  out("H", 1);
  while (fgets(b, sizeof b, stdin)) {
    int v = 0; long long at = 0;
    if (b[0] == 'Q') break;
    if (b[0] == 's') { out("I", i((short)(base + 1)) & 0xff); continue; }
    EnterCriticalSection(&cs);
    if (b[0] == 'z') zero = us();
    else if (b[0] == 'c' && sscanf(b + 1, "%d", &v) == 1) o32((short)(base + 2), (short)v);
    else if (b[0] == 'd' && sscanf(b + 1, "%d", &v) == 1) o32((short)base, (short)v);
    else if (b[0] == 'x' && sscanf(b + 1, "%d", &v) == 1) { tail = head; o32((short)(base + 2), (short)v); }
    else if (b[0] == 'w' && sscanf(b + 1, "%lld %d", &at, &v) == 2 && (head + 1) % MAXQ != tail) { plan[head].at = at; plan[head].v = v; head = (head + 1) % MAXQ; }
    LeaveCriticalSection(&cs);
  }
  return 0;
}

/* ---- DTR and RTS, v is 1 for DTR plus 2 for RTS
   o h v    borrow the port the app has open as h, v is how the pins stand
   z        start the clock       w us v   pins at that time, a v below 0 answers D -v
   x v      forget what is waiting, pins now
   u        give the port back    Q        quit
   When the app goes away the key and the ptt go up. */
static HANDLE com; static int cur, rest;
static void lines(int v) {
  if (com && (v ^ cur) & 2) EscapeCommFunction(com, v & 2 ? SETRTS : CLRRTS);
  if (com && (v ^ cur) & 1) EscapeCommFunction(com, v & 1 ? SETDTR : CLRDTR);
  cur = v;
}
static int line(const char *pid) {
  char b[256]; HANDLE app = OpenProcess(PROCESS_DUP_HANDLE, FALSE, (DWORD)atol(pid));
  if (!app) { printf("E could not reach the app\n"); return 1; }
  set = lines; clock_on();
  out("H", 1);
  while (fgets(b, sizeof b, stdin)) {
    int v = 0; long long at = 0;
    if (b[0] == 'Q') break;
    EnterCriticalSection(&cs);
    if (b[0] == 'z') zero = us();
    else if (b[0] == 'o' && sscanf(b + 1, "%lld %d", &at, &v) == 2) {
      if (com) CloseHandle(com);
      com = 0; tail = head; cur = rest = v;
      if (!DuplicateHandle(app, (HANDLE)(LONG_PTR)at, GetCurrentProcess(), &com, 0, FALSE, DUPLICATE_SAME_ACCESS)) { com = 0; out("E", GetLastError()); }
    }
    else if (b[0] == 'x' && sscanf(b + 1, "%d", &v) == 1) { tail = head; lines(v); }
    else if (b[0] == 'u') { tail = head; lines(rest); if (com) CloseHandle(com); com = 0; }
    else if (b[0] == 'w' && sscanf(b + 1, "%lld %d", &at, &v) == 2 && (head + 1) % MAXQ != tail) { plan[head].at = at; plan[head].v = v; head = (head + 1) % MAXQ; }
    LeaveCriticalSection(&cs);
  }
  EnterCriticalSection(&cs); tail = head; lines(rest); if (com) CloseHandle(com);
  return 0;
}

/* ---- one key held down, also when another program is in front. K 1 down, K 0 up. */
static DWORD WINAPI eof(LPVOID x) { char b[64]; (void)x; while (fgets(b, sizeof b, stdin)) if (b[0] == 'Q') break; ExitProcess(0); return 0; }
static int hold(int vk) {
  int was = 0;
  if (vk < 8 || vk > 254) return 2;
  CreateThread(0, 0, eof, 0, 0, 0);
  out("H", 1);
  /* a key already down when we start does not count */
  while (GetAsyncKeyState(vk) & 0x8000) Sleep(20);
  for (;;) { int d = (GetAsyncKeyState(vk) & 0x8000) != 0; if (d != was) out("K", was = d); Sleep(10); }
}

int main(int n, char **v) {
  if (n > 2 && !strcmp(v[1], "mmtty")) return mmtty(v[2], n > 3 ? v[3] : "");
  if (n > 2 && !strcmp(v[1], "lpt")) return lpt(v[2], n > 3 ? v[3] : "");
  if (n > 2 && !strcmp(v[1], "line")) return line(v[2]);
  if (n > 2 && !strcmp(v[1], "hold")) return hold(atoi(v[2]));
  if (n > 1 && !strcmp(v[1], "noise")) { SetPriorityClass(GetCurrentProcess(), ABOVE_NORMAL_PRIORITY_CLASS); return noise(stdin, stdout); }
  return 2;
}
