#!/usr/bin/env bash
# Settings every build step shares. Sourced, not run.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=../versions.env
source "$ROOT/versions.env"

DL="$ROOT/work/downloads"   # the archives, as fetched
SRC="$ROOT/work/src"        # unpacked and patched
BLD="$ROOT/work/build"      # one build folder per component
NATIVE="$ROOT/work/native"  # the native AVR toolchain, installed
WASMLIBS="$ROOT/work/wasm-libs"
DIST="$ROOT/dist"
JOBS="$(nproc)"
mkdir -p "$DL" "$SRC" "$BLD" "$NATIVE" "$WASMLIBS" "$DIST"

export PATH="$NATIVE/bin:$PATH"

# Each tool is an ES module that the page starts with callMain(), on an
# in-memory file system the page fills before the call and reads after it.
EMCC_TOOL_FLAGS="-O2 -sMODULARIZE=1 -sEXPORT_ES6=1 -sINVOKE_RUN=0 \
-sEXPORTED_RUNTIME_METHODS=FS,ENV,callMain -sALLOW_MEMORY_GROWTH=1 \
-sINITIAL_MEMORY=33554432 -sSTACK_SIZE=8388608 -sFORCE_FILESYSTEM=1 \
-sENVIRONMENT=web,worker,node -sEXIT_RUNTIME=0"

# Emscripten's libc declares psignal(), but configure's link test for it fails,
# and libiberty then defines its own with a conflicting signature.
export ac_cv_func_psignal=yes

step() {
  echo
  echo "==== $* ===="
}
