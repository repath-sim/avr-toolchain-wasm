#!/usr/bin/env bash
# The release: what a page needs to compile a sketch for the Uno or the Mega
# 2560, and the source it was built from.
#
#   dist/release/avr-toolchain-wasm-<version>/   (also as a .tar.gz)
#     tools/          the programs, an .mjs and a .wasm each
#     install.tar     what they read under /usr/local, for the ATmega328P
#     arduino.tar     the arduino:avr core, its libraries, and Servo
#     install-atmega2560.tar, arduino-atmega2560.tar
#                     what the Mega needs on top of those two, fetched only for it
#     runtime/        the JavaScript that runs them (toolchain.mjs, arduino.mjs, tar.mjs)
#     NOTICE.md, LICENSE
#   dist/release/avr-toolchain-wasm-<version>-source.tar
#     every source archive, as fetched, and this repository's build scripts and patches
#   dist/release/SHA256SUMS
source "$(dirname "$0")/common.sh"

VERSION="${RELEASE_VERSION:-dev-$(git -C "$ROOT" rev-parse --short HEAD)}"
NAME="avr-toolchain-wasm-$VERSION"
OUT="$DIST/release"
PKG="$OUT/$NAME"
STAGE="$BLD/package"
rm -rf "$OUT" "$STAGE"
mkdir -p "$PKG" "$STAGE"

# Reproducible tar files: the same input gives the same bytes.
pack() {
  tar --format=ustar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -cf "$1" -C "$2" .
}

step "The installation, for the ATmega328P"
I="$STAGE/install"
mkdir -p "$I"
cd "$NATIVE"
GCCLIB="lib/gcc/avr/$GCC_VERSION"
keep() {
  mkdir -p "$I/$(dirname "$1")"
  cp -L "$1" "$I/$1"
}
# A core's libraries, the chip's startup code and device library, and the
# core's linker scripts.
keep_chip() {
  local arch="$1" mcu="$2" file
  for file in libc.a libm.a libprintf_flt.a libprintf_min.a libscanf_flt.a libscanf_min.a \
    "crt$mcu.o" "lib$mcu.a"; do
    keep "avr/lib/$arch/$file"
  done
  for file in "avr/lib/ldscripts/$arch".*; do keep "$file"; done
  find "$GCCLIB/$arch" -type f | while read -r file; do keep "$file"; done
}
# Programs: an empty file at each path, which is all the drivers look for. The
# runtime starts the WebAssembly tool of the same name.
for program in bin/* avr/bin/* "libexec/gcc/avr/$GCC_VERSION"/*; do
  [ -f "$program" ] || continue
  mkdir -p "$I/$(dirname "$program")"
  : > "$I/$program"
done
# avr-libc's headers, less the register files of the other chips.
find avr/include -type f ! -path 'avr/include/avr/io*.h' | while read -r file; do keep "$file"; done
keep avr/include/avr/io.h
keep avr/include/avr/iom328p.h
keep_chip avr5 atmega328p
# GCC's own headers.
find "$GCCLIB/include" "$GCCLIB/include-fixed" -type f | while read -r file; do keep "$file"; done
# The chip's specs, and its family's: lto-wrapper runs the driver again with -mmcu=avr5.
keep "$GCCLIB/device-specs/specs-atmega328p"
keep "$GCCLIB/device-specs/specs-avr5"
pack "$PKG/install.tar" "$I"

# Apart from install.tar, so that an Uno build does not download it. It is
# unpacked over install.tar, and holds only what that one lacks.
step "The installation, on top of that, for the ATmega2560"
I="$STAGE/install-atmega2560"
mkdir -p "$I"
keep avr/include/avr/iom2560.h
keep avr/include/avr/iomxx0_1.h # which iom2560.h includes
keep_chip avr6 atmega2560
keep "$GCCLIB/device-specs/specs-atmega2560"
keep "$GCCLIB/device-specs/specs-avr6"
pack "$PKG/install-atmega2560.tar" "$I"

step "The Arduino core and libraries"
A="$STAGE/arduino"
CORE="$SRC/avr-$ARDUINO_AVR_VERSION"
mkdir -p "$A/cores" "$A/variants" "$A/libraries"
cp -r "$CORE/cores/arduino" "$A/cores/"
cp -r "$CORE/variants/standard" "$A/variants/"
for library in "$CORE"/libraries/*/ "$SRC/Servo-$SERVO_VERSION/"; do
  name="$(basename "$library")"
  name="${name%-"$SERVO_VERSION"}"
  cp -r "$library" "$A/libraries/$name"
  rm -rf "$A/libraries/$name/examples" "$A/libraries/$name/docs" "$A/libraries/$name/extras"
done
cp /usr/share/common-licenses/LGPL-2.1 "$A/LICENSE.LGPL-2.1"
pack "$PKG/arduino.tar" "$A"

M="$STAGE/arduino-atmega2560"
mkdir -p "$M/variants"
cp -r "$CORE/variants/mega" "$M/variants/"
pack "$PKG/arduino-atmega2560.tar" "$M"

step "The tools and the runtime"
cp -r "$DIST/tools" "$PKG/tools"
mkdir -p "$PKG/runtime"
cp "$ROOT"/runtime/*.mjs "$PKG/runtime/"
cp "$ROOT/LICENSE" "$PKG/LICENSE"
cat > "$PKG/NOTICE.md" <<EOF
# avr-toolchain-wasm $VERSION

Built by https://github.com/repath-sim/avr-toolchain-wasm from the sources in
\`$NAME-source.tar\`, published with this release, with Emscripten $EMSDK_VERSION.

| Component | Version | Licence | In |
| --- | --- | --- | --- |
| GCC, Arduino \`7.3.0-atmel3.6.1-arduino7\` | $GCC_VERSION, Atmel $ATMEL_TOOLCHAIN_VERSION | GPL-3.0-or-later; libgcc with the GCC Runtime Library Exception | tools/, install*.tar |
| GNU binutils, Atmel | 2.26, Atmel $ATMEL_TOOLCHAIN_VERSION | GPL-3.0-or-later | tools/ |
| avr-libc, Atmel | 2.0.0, Atmel $ATMEL_TOOLCHAIN_VERSION | BSD-3-Clause | install*.tar |
| GMP, MPFR, MPC | $GMP_VERSION, $MPFR_VERSION, $MPC_VERSION | LGPL-3.0-or-later | tools/ (linked in) |
| Arduino AVR core (arduino:avr) | $ARDUINO_AVR_VERSION | LGPL-2.1-or-later | arduino*.tar |
| Servo | $SERVO_VERSION | LGPL-2.1-or-later | arduino.tar |
| Build scripts, patches, runtime/ | $VERSION | GPL-3.0-or-later | runtime/, the source tar |

The source tar holds every archive the build fetched, unchanged (their
SHA-256 sums are in \`sources.sha256\`), and this repository at the commit the
release was built from: the build scripts and the patches applied.
EOF
tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -czf "$OUT/$NAME.tar.gz" -C "$OUT" "$NAME"

step "The source"
S="$STAGE/source"
mkdir -p "$S/downloads"
cp "$DL"/* "$S/downloads/"
git -C "$ROOT" archive --format=tar --prefix="avr-toolchain-wasm/" HEAD | tar -xf - -C "$S"
tar --format=ustar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -cf "$OUT/$NAME-source.tar" \
  -C "$S" --transform "s,^\./,$NAME-source/," .

(cd "$OUT" && sha256sum "$NAME.tar.gz" "$NAME-source.tar" > SHA256SUMS)
ls -l "$OUT" "$PKG"

# What a page downloads for each tar, from a server that compresses.
for tar in "$PKG"/*.tar; do
  echo "$(basename "$tar"): $(stat -c %s "$tar") bytes, $(gzip -9c "$tar" | wc -c) with gzip"
done
