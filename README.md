<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/repath-logo.svg">
    <img alt="repath" src=".github/repath-logo-day.svg" height="56">
  </picture>
</p>

# avr-toolchain-wasm

The compiler of the Arduino IDE for the Uno and the Mega 2560, built as WebAssembly, so a sketch compiles inside [repath](https://github.com/repath-sim/repath) with no server and nothing to install.

Every build compiles sketches with arduino-cli and with this toolchain, and checks that the `.hex` files are identical, byte for byte. For the Uno: Blink; Serial and String; Servo; Wire and LiquidCrystal_I2C. For the Mega: Blink; Serial and Serial1; Wire, SPI and Servo; and one of more than 128 KB, which needs trampolines, EIND, RAMPZ and ELPM.

## What a release holds

Each release (a `v*` tag) publishes:

- `avr-toolchain-wasm-<version>.tar.gz`:
  - `tools/`: `avr-gcc`, `avr-g++`, `avr-gcc-ar`, `cc1`, `cc1plus`, `lto1`, `collect2`, `lto-wrapper`, `avr-as`, `avr-ld`, `avr-ar`, `avr-nm` and `avr-objcopy`, an ES module and a `.wasm` each.
  - `install.tar`: what the tools read under `/usr/local` for the ATmega328P: avr-libc's headers and libraries, libgcc, the linker scripts and the device specs.
  - `arduino.tar`: the arduino:avr core with its libraries (Wire, SPI, EEPROM, SoftwareSerial, HID), and Servo.
  - `install-atmega2560.tar` and `arduino-atmega2560.tar`: what the Mega 2560 needs on top of those two: the avr6 libraries, the ATmega2560's header, start-up code, device library and specs, and the `mega` variant.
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

For the Mega 2560, add its two files to the first two, and pass its board:

```js
import { MEGA } from './release/runtime/arduino.mjs';

const install = new Map([
  ...readTar(await bytes('./release/install.tar'), PREFIX),
  ...readTar(await bytes('./release/install-atmega2560.tar'), PREFIX)
]);
const mega = createToolchain({ tools, install });
for (const [path, data] of readTar(await bytes('./release/arduino-atmega2560.tar'), ARDUINO_ROOT)) arduino.set(path, data);

const { ok, hex, log } = buildSketch(mega, { sketch, arduino, board: MEGA, cache });
```

They are apart so that a page fetches them only when it first builds for a Mega. Once loaded, the same toolchain and files build for the Uno too.

`sketch` is C++: the `.ino` with `#include <Arduino.h>` and its prototypes added, as the Arduino IDE does before it compiles. `buildSketch` finds the libraries through the `#include` lines and runs the commands of arduino:avr's `platform.txt` for the board, the Uno unless given. Other libraries go in `options.libraries`, under `/libraries/<name>/`. `examples/browser/` is a page that does this.

In Chromium, the first sketch takes about 6 s, most of it compiling the core; later ones take about 0.5 s. The download is about 14 MB with gzip, nearly all of it `cc1plus`, `cc1` and `lto1`; the Mega's two files add about 0.7 MB.

## Versions

The same ones the Arduino IDE ships for these boards, so a sketch builds to the same `.hex`. The one exception found: in a program large enough to be split into several LTO partitions, GCC 7.3.0 orders partitions of equal size with the host's `qsort`, so their functions can land in another order than in a build on another host.

| Component | Version |
| --- | --- |
| GCC | 7.3.0 (Arduino `7.3.0-atmel3.6.1-arduino7`) |
| binutils | 2.26 |
| avr-libc | 2.0.0 |
| Arduino AVR core | 1.8.6 |

## Licence

GCC and binutils are GPL-3.0-or-later. A release is not published without its corresponding source: the workflow builds, tests and publishes both from the same run. A site that serves the tools should link to the release it serves, where the source is. The build scripts, the patches and `runtime/` are GPL-3.0-or-later too. The Arduino core and Servo are LGPL-2.1-or-later; `NOTICE.md` in each release lists every component.
