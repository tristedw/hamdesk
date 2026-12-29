#pragma once
#include <cstring>
struct Rom {
  unsigned char m[1024];
  template <class T> void get(int a, T &t) { memcpy((void *)&t, m + a, sizeof t); }
  template <class T> void put(int a, const T &t) { memcpy(m + a, (const void *)&t, sizeof t); }
};
inline Rom EEPROM;
