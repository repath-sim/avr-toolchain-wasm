#!/usr/bin/env bash
# avr-libc, built with the native avr-gcc.
source "$(dirname "$0")/common.sh"

step "avr-libc"
cd "$SRC/avr-libc"
./bootstrap
mkdir -p "$BLD/avr-libc" && cd "$BLD/avr-libc"
CC=avr-gcc CXX=avr-g++ CFLAGS="-w -Os" CXXFLAGS="-w -Os" \
  "$SRC/avr-libc/configure" --prefix="$NATIVE" --host=avr \
  --enable-device-lib --libdir="$NATIVE/lib" --disable-doc
make -j"$JOBS"
make install
