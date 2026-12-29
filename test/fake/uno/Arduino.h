// Just enough Arduino to run rotor.ino on a computer. The pretend rotor is in host.cpp.
#pragma once
#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#define F(s) ((const __FlashStringHelper *)(s))
#define PSTR(s) (s)
#define LOW 0
#define HIGH 1
#define OUTPUT 1
#define A0 14
class __FlashStringHelper;
#define strcmp_P strcmp
#define strncpy_P strncpy
#define snprintf_P snprintf
#define constrain(v, a, b) ((v) < (a) ? (a) : (v) > (b) ? (b) : (v))
using std::abs;
using std::isdigit;
unsigned long millis();
void delay(unsigned long);
void delayMicroseconds(unsigned);
void pinMode(int, int);
void digitalWrite(int, int);
int analogRead(int);
struct Port {
  void begin(long) {}
  int available();
  int read();
  void out(const char *);
  void print(const char *s) { out(s); }
  void print(const __FlashStringHelper *s) { out((const char *)s); }
  void print(long v) { char b[24]; snprintf(b, sizeof b, "%ld", v); out(b); }
  void print(int v) { print((long)v); }
  void print(unsigned v) { print((long)v); }
  void print(unsigned long v) { print((long)v); }
  void print(uint8_t v) { print((long)v); }
  void print(char c) { char b[2] = {c, 0}; out(b); }
  void print(double v, int d) { char b[40]; snprintf(b, sizeof b, "%.*f", d, v); out(b); }
  void println(const __FlashStringHelper *s) { print(s); out("\r\n"); }
  void println(const char *s) { print(s); out("\r\n"); }
};
extern Port Serial;
