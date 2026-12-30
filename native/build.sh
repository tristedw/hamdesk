#!/bin/sh
# Builds the software radio reader for every system. Needs mingw-w64 and zig (pip install ziglang==0.13.0).
set -e
cd "$(dirname "$0")"
mkdir -p sdr
x86_64-w64-mingw32-gcc -O2 -s -Wall -o sdr/sdr-win32-x64.exe sdr.c -lcfgmgr32 -ladvapi32 -lshell32
for t in linux-x64:x86_64-linux-gnu.2.17 linux-arm64:aarch64-linux-gnu.2.17 darwin-x64:x86_64-macos darwin-arm64:aarch64-macos; do
  ${ZIG:-python3 -m ziglang} cc -target "${t#*:}" -O2 -s -Wall -o "sdr/sdr-${t%%:*}" sdr.c -lm $(case $t in linux*) echo -ldl -lpthread;; esac)
done
rm -f sdr/*.pdb
