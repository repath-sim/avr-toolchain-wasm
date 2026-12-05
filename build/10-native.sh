#!/usr/bin/env bash
# A native avr-gcc: binutils and GCC for the AVR, run on the build machine.
# It builds libgcc, avr-libc and, later, the Arduino core, and it is the
# reference the WebAssembly tools are checked against.
source "$(dirname "$0")/common.sh"

step "Native binutils"
mkdir -p "$BLD/native-binutils" && cd "$BLD/native-binutils"
"$SRC/binutils/configure" --target=avr --prefix="$NATIVE" \
  --disable-nls --disable-doc --disable-werror --disable-gdb --disable-sim \
  --disable-libdecnumber --disable-readline MAKEINFO=true \
  CFLAGS="-w -O2 -g0 -fcommon" CXXFLAGS="-w -O2 -g0"
make -j"$JOBS" configure-host
make -j"$JOBS" all MAKEINFO=true
make install MAKEINFO=true

step "Native GCC"
cd "$SRC/gcc-$GCC_VERSION"
ln -sfn "../gmp-$GMP_VERSION" gmp
ln -sfn "../mpfr-$MPFR_VERSION" mpfr
ln -sfn "../mpc-$MPC_VERSION" mpc
mkdir -p "$BLD/native-gcc" && cd "$BLD/native-gcc"
# Arduino's configure arguments, plus what a current host compiler needs to
# build GCC 7: C++98 and -fcommon.
"$SRC/gcc-$GCC_VERSION/configure" --target=avr --prefix="$NATIVE" \
  --enable-fixed-point --enable-languages=c,c++ --disable-nls \
  --disable-libssp --disable-libada --disable-shared --with-avrlibc=yes \
  --with-dwarf2 --disable-doc MAKEINFO=true \
  CFLAGS="-w -O2 -g0 -fcommon" CXXFLAGS="-w -O2 -g0 -std=gnu++98"
make -j"$JOBS"
make install
avr-gcc --version
