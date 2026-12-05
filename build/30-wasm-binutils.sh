#!/usr/bin/env bash
# The assembler, the linker, ar, nm and objcopy for the AVR, built to
# WebAssembly, with GCC's LTO plugin linked in.
source "$(dirname "$0")/common.sh"

step "binutils to WebAssembly"
mkdir -p "$BLD/wasm-binutils" && cd "$BLD/wasm-binutils"

# There is no dlopen in WebAssembly: the LTO plugin is linked into every
# program, and bfd and ld find it through static-dlopen.c. The plugin runs
# lto-wrapper through libiberty, which hands the run to the page.
emcc -c -O2 -w -DHAVE_STDINT_H=1 -DHAVE_SYS_WAIT_H=1 \
  -I"$SRC/gcc-$GCC_VERSION/include" \
  "$SRC/gcc-$GCC_VERSION/lto-plugin/lto-plugin.c" -o lto-plugin.o
emcc -c -O2 -w "$ROOT/build/wasm/static-dlopen.c" -o static-dlopen.o
PLUGIN_OBJECTS="$PWD/lto-plugin.o $PWD/static-dlopen.o"
DLOPEN_RENAMED="-Ddlopen=wasm_dlopen -Ddlsym=wasm_dlsym -Ddlclose=wasm_dlclose -Ddlerror=wasm_dlerror"

# configure sees a 32-bit Linux host, which is what wasm32 looks like to it;
# the tools it builds for itself stay native.
emconfigure "$SRC/binutils/configure" --target=avr \
  --host=i686-pc-linux-gnu --build=x86_64-pc-linux-gnu \
  --disable-nls --disable-doc --disable-werror --disable-gdb --disable-sim \
  --disable-libdecnumber --disable-readline --enable-plugins \
  --disable-shared --enable-static MAKEINFO=true \
  CC_FOR_BUILD=gcc CXX_FOR_BUILD=g++ CFLAGS="-w -O2 -g0"
emmake make -j"$JOBS" configure-host MAKEINFO=true
# binutils calls some of its callbacks through pointers of another type, which
# wasm traps on: link with the casts emulated, and with function names so a
# trap says where. dlopen is renamed at make time, not at configure time, so
# configure still finds it and turns the plugins on.
emmake make -j"$JOBS" all-gas all-ld all-binutils MAKEINFO=true \
  CFLAGS="-w -O2 -g0 $DLOPEN_RENAMED" \
  LDFLAGS="$EMCC_TOOL_FLAGS -sEMULATE_FUNCTION_POINTER_CASTS=1 --profiling-funcs $PLUGIN_OBJECTS"

mkdir -p "$DIST/tools"
# The loader names the .wasm after the build's file name; point it at the new one.
put() {
  sed "s/$(basename "$1")\.wasm/$2.wasm/g" "$1" > "$DIST/tools/$2.mjs"
  cp "$1.wasm" "$DIST/tools/$2.wasm"
}
put gas/as-new avr-as
put ld/ld-new avr-ld
put binutils/ar avr-ar
put binutils/nm-new avr-nm
put binutils/objcopy avr-objcopy
ls -l "$DIST/tools"
