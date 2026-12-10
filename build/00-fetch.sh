#!/usr/bin/env bash
# Fetch every source archive, check it against sources.sha256, unpack and patch.
source "$(dirname "$0")/common.sh"

fetch() {
  local url="$1" file
  file="$(basename "$url")"
  [ -f "$DL/$file" ] && return
  # Through a temporary name, so an interrupted download is not taken for a
  # finished one on the next run.
  curl -fsSL --retry 3 -o "$DL/$file.part" "$url"
  mv "$DL/$file.part" "$DL/$file"
}

step "Fetch"
fetch "https://ftp.gnu.org/gnu/gcc/gcc-$GCC_VERSION/gcc-$GCC_VERSION.tar.xz"
fetch "$ATMEL_SOURCES/avr-binutils.tar.bz2"
fetch "$ATMEL_SOURCES/avr-libc.tar.bz2"
fetch "$ATMEL_SOURCES/avr8-headers.zip"
fetch "https://ftp.gnu.org/gnu/gmp/gmp-$GMP_VERSION.tar.bz2"
fetch "https://ftp.gnu.org/gnu/mpfr/mpfr-$MPFR_VERSION.tar.bz2"
fetch "https://ftp.gnu.org/gnu/mpc/mpc-$MPC_VERSION.tar.gz"
# The Arduino side of a build, for the release and the tests: the arduino:avr
# core (with Wire, SPI, EEPROM, SoftwareSerial) and the Servo library, from
# arduino-cli's own package and library indexes.
fetch "https://downloads.arduino.cc/cores/staging/avr-$ARDUINO_AVR_VERSION.tar.bz2"
fetch "https://downloads.arduino.cc/libraries/github.com/arduino-libraries/Servo-$SERVO_VERSION.zip"
(cd "$DL" && sha256sum -c "$ROOT/sources.sha256")

step "Unpack and patch"
rm -rf "$SRC"/*
cd "$SRC"
tar xf "$DL/gcc-$GCC_VERSION.tar.xz"
tar xf "$DL/gmp-$GMP_VERSION.tar.bz2"
tar xf "$DL/mpfr-$MPFR_VERSION.tar.bz2"
tar xf "$DL/mpc-$MPC_VERSION.tar.gz"
tar xf "$DL/avr-binutils.tar.bz2"   # unpacks as binutils/
tar xf "$DL/avr-libc.tar.bz2"       # unpacks as libc/avr-libc/
mv libc/avr-libc avr-libc && rmdir libc
tar xf "$DL/avr-$ARDUINO_AVR_VERSION.tar.bz2"   # unpacks as avr-<version>/
unzip -q "$DL/Servo-$SERVO_VERSION.zip"         # unpacks as Servo-<version>/

(cd "gcc-$GCC_VERSION" && patch -p1 < "$ROOT/patches/gcc/atmel-patches-gcc.7.3.0-arduino2.patch")
# Only the WebAssembly build sees this one: it is all under __EMSCRIPTEN__.
(cd "gcc-$GCC_VERSION" && for p in "$ROOT"/patches/gcc/wasm-*.patch; do patch -p1 < "$p"; done)
(cd binutils && for p in "$ROOT"/patches/binutils/*.patch; do patch -p1 < "$p"; done)
(cd avr-libc && for p in "$ROOT"/patches/avr-libc/*.patch; do patch -p1 < "$p"; done)

# Atmel's device headers replace and extend avr-libc's own, as Arduino does.
unzip -q "$DL/avr8-headers.zip" -d avr8-headers
cp -f avr8-headers/avr/io[0-9a-zA-Z]*.h avr-libc/include/avr/
