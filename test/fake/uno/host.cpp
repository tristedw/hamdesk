// Runs the real rotor.ino against a pretend G-450ADC. Usage: uno <tty> <speed up>
#include "Arduino.h"
#include <fcntl.h>
#include <string>
#include <termios.h>
#include <unistd.h>
#include <chrono>
#include <thread>
#include "rotor.ino"

static double now = 0, pos = 137, vel = 0;
static int cw = 0, ccw = 0, fd = -1;
static bool jam = false;
static std::string in;
Port Serial;

static void step(double ms) {
  now += ms;
  double want = jam ? 0 : (cw - ccw) * 6.0;
  vel += (want - vel) * (1 - exp(-ms / 320));
  pos += vel * ms / 1000;
  if (pos < 0) pos = 0;
  if (pos > 450) pos = 450;
}
unsigned long millis() { return (unsigned long)now; }
void delay(unsigned long ms) { step(ms); }
void delayMicroseconds(unsigned) {}
void pinMode(int, int) {}
void digitalWrite(int p, int v) { if (p == 6) cw = v; if (p == 7) ccw = v; if (cw && ccw) { fprintf(stderr, "both relays on\n"); exit(3); } }
int analogRead(int) { double x = pos / 450; return (int)lround(40 + 930 * (x + 0.02 * sin(2 * M_PI * x)) + (cw || ccw ? 7 : 0) + (rand() % 3 - 1)); }
int Port::available() { return in.size(); }
int Port::read() { int c = in[0]; in.erase(0, 1); return c; }
void Port::out(const char *s) { if (::write(fd, s, strlen(s)) < 0) exit(0); }

int main(int argc, char **argv) {
  fd = open(argv[1], O_RDWR | O_NOCTTY | O_NONBLOCK);
  termios t; tcgetattr(fd, &t); cfmakeraw(&t); tcsetattr(fd, TCSANOW, &t);
  double fast = atof(argv[2]);
  setup();
  auto t0 = std::chrono::steady_clock::now();
  for (;;) {
    char b[256]; int n = ::read(fd, b, sizeof b);
    for (int i = 0; i < n; i++) { if (b[i] == '!') jam = true; else if (b[i] == '~') { char o[32]; snprintf(o, sizeof o, "true %.1f\r\n", pos); Serial.out(o); } else in += b[i]; }
    double due = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count() * fast;
    while (now < due) { loop(); step(5); }
    std::this_thread::sleep_for(std::chrono::milliseconds(2));
  }
}
