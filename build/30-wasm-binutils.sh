#!/usr/bin/env bash
# The assembler, the linker and objcopy for the AVR, built to WebAssembly.
source "$(dirname "$0")/common.sh"

step "binutils to WebAssembly"
mkdir -p "$BLD/wasm-binutils" && cd "$BLD/wasm-binutils"
# configure sees a 32-bit Linux host, which is what wasm32 looks like to it;
# the tools it builds for itself stay native.
emconfigure "$SRC/binutils/configure" --target=avr \
  --host=i686-pc-linux-gnu --build=x86_64-pc-linux-gnu \
  --disable-nls --disable-doc --disable-werror --disable-gdb --disable-sim \
  --disable-libdecnumber --disable-readline --disable-plugins \
  --disable-shared --enable-static MAKEINFO=true \
  CC_FOR_BUILD=gcc CXX_FOR_BUILD=g++ CFLAGS="-w -O2 -g0"
emmake make -j"$JOBS" configure-host MAKEINFO=true
emmake make -j"$JOBS" all-gas all-ld all-binutils MAKEINFO=true \
  LDFLAGS="$EMCC_TOOL_FLAGS"
# objcopy calls some of its callbacks through pointers of another type, which
# wasm traps on. Relink it with the casts emulated, and with function names so
# a trap says where.
rm -f binutils/objcopy binutils/objcopy.wasm
emmake make -C binutils objcopy MAKEINFO=true \
  LDFLAGS="$EMCC_TOOL_FLAGS -sEMULATE_FUNCTION_POINTER_CASTS=1 --profiling-funcs"

mkdir -p "$DIST/tools"
# The loader names the .wasm after the build's file name; point it at the new one.
put() {
  sed "s/$(basename "$1")\.wasm/$2.wasm/g" "$1" > "$DIST/tools/$2.mjs"
  cp "$1.wasm" "$DIST/tools/$2.wasm"
}
put gas/as-new avr-as
put ld/ld-new avr-ld
put binutils/objcopy avr-objcopy
ls -l "$DIST/tools"
