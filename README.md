<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/repath-logo.svg">
    <img alt="repath" src=".github/repath-logo-day.svg" height="56">
  </picture>
</p>

# avr-toolchain-wasm

The compiler of the Arduino IDE for the Uno, built as WebAssembly, so a sketch compiles inside [repath](https://github.com/repath-sim/repath) with no server and nothing to install.

Every build compiles four sketches (Blink; Serial and String; Servo; Wire and LiquidCrystal_I2C) with arduino-cli and with this toolchain, and checks that the `.hex` files are identical, byte for byte.

## What a release holds

Each release (a `v*` tag) publishes:

- `avr-toolchain-wasm-<version>.tar.gz`:
  - `tools/`: `avr-gcc`, `avr-g++`, `avr-gcc-ar`, `cc1`, `cc1plus`, `lto1`, `collect2`, `lto-wrapper`, `avr-as`, `avr-ld`, `avr-ar`, `avr-nm` and `avr-objcopy`, an ES module and a `.wasm` each.
  - `install.tar`: what the tools read under `/usr/local` for the ATmega328P: avr-libc's headers and libraries, libgcc, the linker scripts and the device specs.
  - `arduino.tar`: the arduino:avr core with its libraries (Wire, SPI, EEPROM, SoftwareSerial, HID), and Servo.
  - `runtime/`: the JavaScript that runs them.
- `avr-toolchain-wasm-<version>-source.tar`: the corresponding source: every archive the build fetched, unchanged, and this repository's build scripts and patches.
- `SHA256SUMS`.

## Using it in a page

The tools start each other (avr-gcc starts cc1plus, ld starts lto-wrapper) and run synchronously, nested in their caller. A browser allows that only off the main thread, so run them in a worker:

```js
import { createToolchain, PREFIX, TOOLS } from './release/runtime/toolchain.mjs';
import { readTar } from './release/runtime/tar.mjs';
import { buildSketch, ARDUINO_ROOT } from './release/runtime/arduino.mjs';

const tools = {};
for (const name of TOOLS) {
  tools[name] = {
    factory: (await import(`./release/tools/${name}.mjs`)).default,
    module: await WebAssembly.compileStreaming(fetch(`./release/tools/${name}.wasm`))
  };
}
const bytes = async (path) => new Uint8Array(await (await fetch(path)).arrayBuffer());
const toolchain = createToolchain({ tools, install: readTar(await bytes('./release/install.tar'), PREFIX) });
const arduino = readTar(await bytes('./release/arduino.tar'), ARDUINO_ROOT);

const cache = new Map(); // core.a, kept for the next sketch
const { ok, hex, log } = buildSketch(toolchain, { sketch, arduino, cache });
```

`sketch` is C++: the `.ino` with `#include <Arduino.h>` and its prototypes added, as the Arduino IDE does before it compiles. `buildSketch` finds the libraries through the `#include` lines and runs the commands of arduino:avr's `platform.txt` for the Uno. Other libraries go in `options.libraries`, under `/libraries/<name>/`. `examples/browser/` is a page that does this.

In Chromium, the first sketch takes about 6 s, most of it compiling the core; later ones take about 0.5 s. The download is about 14 MB with gzip, nearly all of it `cc1plus`, `cc1` and `lto1`.

## Versions

The same ones the Arduino IDE ships for the Uno, so a sketch builds to the same `.hex`:

| Component | Version |
| --- | --- |
| GCC | 7.3.0 (Arduino `7.3.0-atmel3.6.1-arduino7`) |
| binutils | 2.26 |
| avr-libc | 2.0.0 |
| Arduino AVR core | 1.8.6 |

## Licence

GCC and binutils are GPL-3.0-or-later. A release is not published without its corresponding source: the workflow builds, tests and publishes both from the same run. A site that serves the tools should link to the release it serves, where the source is. The build scripts, the patches and `runtime/` are GPL-3.0-or-later too. The Arduino core and Servo are LGPL-2.1-or-later; `NOTICE.md` in each release lists every component.
