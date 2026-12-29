/* Pretends to be MMTTY in remote mode: says hello, hears "CQ TEST", echoes what it sends. */
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static UINT msg; static HWND app, me; static char q[512]; static int n, at, tx, end, heard, quiet;
static void say(UINT w, LPARAM l) { PostMessageA(app ? app : HWND_BROADCAST, msg, w, l); }
static LRESULT CALLBACK proc(HWND h, UINT m, WPARAM w, LPARAM l) {
  if (m == msg && msg) {
    quiet = 0;
    if (w == 0) app = (HWND)l;
    else if (w == 2) PostQuitMessage(0);
    else if (w == 3) { if (l == 2) { tx = 1; end = 0; say(0x8004, 1); } else if (l == 1) end = 1; else if (l == 4) n = at = 0; else { tx = 0; say(0x8004, 0); } }
    else if (w == 4 && tx && n < 511) q[n++] = (char)l;
    else if (w == 9) say(0x8007, l);
    return 0;
  }
  if (m == WM_TIMER) {
    const char *t = "CQ TEST DE W1AW ";
    if (++quiet > 200) PostQuitMessage(1);
    if (tx) { if (at < n) say(0x8003, (unsigned char)q[at++]); else if (end) { tx = 0; n = at = 0; say(0x8004, 0); } }
    else if (app && t[heard]) say(0x8003, t[heard++]);
    return 0;
  }
  return DefWindowProcA(h, m, w, l);
}
int WINAPI WinMain(HINSTANCE i, HINSTANCE p, LPSTR a, int s) {
  WNDCLASSA c = {0}; MSG m; char *h = strstr(a, "-h"); (void)p; (void)s;
  msg = RegisterWindowMessageA("MMTTY"); c.lpfnWndProc = proc; c.hInstance = i; c.lpszClassName = "FakeMM"; RegisterClassA(&c);
  me = CreateWindowA("FakeMM", "MMTTY", WS_POPUP, 0, 0, 0, 0, 0, 0, i, 0);
  if (h) app = (HWND)(ULONG_PTR)strtoull(h + 2, 0, 16);
  say(0x800F, GetCurrentThreadId()); say(0x8000, (LPARAM)me); say(0x8002, 0);
  SetTimer(me, 1, 40, 0);
  while (GetMessageA(&m, 0, 0, 0) > 0) DispatchMessageA(&m);
  return 0;
}
