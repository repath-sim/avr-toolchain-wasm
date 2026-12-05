#!/usr/bin/env bash
# GCC's C and C++ compilers for the AVR (cc1, cc1plus), built to WebAssembly.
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

step "cc1 and cc1plus to WebAssembly"
# The in-tree links the native build made would be built again for this host;
# the WebAssembly libraries above take their place.
rm -f "$SRC/gcc-$GCC_VERSION"/{gmp,mpfr,mpc}
mkdir -p "$BLD/wasm-gcc" && cd "$BLD/wasm-gcc"
emconfigure "$SRC/gcc-$GCC_VERSION/configure" --target=avr \
  --host=i686-pc-linux-gnu --build=x86_64-pc-linux-gnu \
  --enable-fixed-point --enable-languages=c,c++ --disable-nls \
  --disable-libssp --disable-libada --disable-shared --with-avrlibc=yes \
  --with-dwarf2 --disable-doc --disable-plugin --disable-lto \
  --with-gmp="$WASMLIBS" --with-mpfr="$WASMLIBS" --with-mpc="$WASMLIBS" \
  MAKEINFO=true CC_FOR_BUILD=gcc CXX_FOR_BUILD=g++ \
  CFLAGS="-w -O2 -g0" CXXFLAGS="-w -O2 -g0 -std=gnu++98 -Wno-register"
# Only the two compilers: the default target also links tools such as
# gcov-tool, which need functions Emscripten does not have.
emmake make -j"$JOBS" all-gcc TARGET-gcc="cc1 cc1plus" \
  LDFLAGS="$EMCC_TOOL_FLAGS"

mkdir -p "$DIST/tools"
for tool in cc1 cc1plus; do
  cp "gcc/$tool" "$DIST/tools/$tool.mjs"
  cp "gcc/$tool.wasm" "$DIST/tools/$tool.wasm"
done
ls -l "$DIST/tools"
