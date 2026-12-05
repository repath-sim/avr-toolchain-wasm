#!/usr/bin/env bash
# GCC for the AVR built to WebAssembly: the drivers (avr-gcc, avr-g++), the
# compilers (cc1, cc1plus, lto1) and the programs of the link (collect2,
# lto-wrapper), plus avr-gcc-ar.
source "$(dirname "$0")/common.sh"

lib() {
  local name="$1" dir="$2"
  shift 2
  step "$name to WebAssembly"
  mkdir -p "$BLD/wasm-$name" && cd "$BLD/wasm-$name"
  emconfigure "$SRC/$dir/configure" --host=none --build=x86_64-pc-linux-gnu \
    --prefix="$WASMLIBS" --disable-shared --enable-static "$@" CC_FOR_BUILD=gcc
  emmake make -j"$JOBS"
  emmake make install
}
lib gmp "gmp-$GMP_VERSION" --disable-assembly
lib mpfr "mpfr-$MPFR_VERSION" --with-gmp="$WASMLIBS"
lib mpc "mpc-$MPC_VERSION" --with-gmp="$WASMLIBS" --with-mpfr="$WASMLIBS"

step "GCC to WebAssembly"
# The in-tree links the native build made would be built again for this host;
# the WebAssembly libraries above take their place.
rm -f "$SRC/gcc-$GCC_VERSION"/{gmp,mpfr,mpc}
mkdir -p "$BLD/wasm-gcc" && cd "$BLD/wasm-gcc"
# The native build's arguments, as far as they apply to a compiler that runs
# as WebAssembly: no GCC plugins (no dlopen), and the WebAssembly libraries.
emconfigure "$SRC/gcc-$GCC_VERSION/configure" --target=avr \
  --host=i686-pc-linux-gnu --build=x86_64-pc-linux-gnu \
  --enable-fixed-point --enable-languages=c,c++ --disable-nls \
  --disable-libssp --disable-libada --disable-shared --with-avrlibc=yes \
  --with-dwarf2 --disable-doc --disable-plugin \
  --with-gmp="$WASMLIBS" --with-mpfr="$WASMLIBS" --with-mpc="$WASMLIBS" \
  MAKEINFO=true CC_FOR_BUILD=gcc CXX_FOR_BUILD=g++ \
  CFLAGS="-w -O2 -g0" CXXFLAGS="-w -O2 -g0 -std=gnu++98 -Wno-register"
# Only the programs a build runs: the default target also links tools such
# as gcov-tool, which need functions Emscripten does not have.
PROGRAMS="xgcc xg++ cc1 cc1plus lto1 collect2 lto-wrapper gcc-ar"
emmake make -j"$JOBS" all-gcc TARGET-gcc="$PROGRAMS" \
  LDFLAGS="$EMCC_TOOL_FLAGS"

mkdir -p "$DIST/tools"
# Under the names they are installed with; the loader names the .wasm after
# the build's file name, so it is pointed at the new one.
put() {
  local built="$1"
  # collect2 and lto-wrapper are linked as T<name> and then renamed, which
  # leaves their .wasm under the first name.
  [ -f "gcc/$built.wasm" ] || built="T$1"
  sed "s/$built\.wasm/$2.wasm/g" "gcc/$1" > "$DIST/tools/$2.mjs"
  cp "gcc/$built.wasm" "$DIST/tools/$2.wasm"
}
put xgcc avr-gcc
put xg++ avr-g++
put gcc-ar avr-gcc-ar
for program in cc1 cc1plus lto1 collect2 lto-wrapper; do
  put "$program" "$program"
done
ls -l "$DIST/tools"
