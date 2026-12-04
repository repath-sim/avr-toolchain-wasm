<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/repath-sim/repath/main/brand/logo/repath-logo.svg">
    <img alt="repath" src="https://raw.githubusercontent.com/repath-sim/repath/main/brand/logo/repath-logo-day.svg" height="56">
  </picture>
</p>

# avr-toolchain-wasm

The compiler of the Arduino IDE for the Uno, built as WebAssembly, so a sketch compiles inside [repath](https://github.com/repath-sim/repath) with no server and nothing to install.

> **Status:** not built yet. This repository will hold the build; repath loads the files it publishes.

## What it will publish

- `cc1plus`, `cc1`, `avr-as`, `avr-ld` and `avr-objcopy` as `.wasm` modules.
- avr-libc and the Arduino AVR core, precompiled for the ATmega328P, with the Servo, Wire and LiquidCrystal_I2C libraries that repath simulates.
- The exact source of every component, the patches and the build scripts, next to the binaries in each release.

## Versions

The same ones the Arduino IDE ships for the Uno, so a sketch builds to the same `.hex`:

| Component | Version |
| --- | --- |
| GCC | 7.3.0 (Arduino `7.3.0-atmel3.6.1-arduino7`) |
| binutils | 2.26 |
| avr-libc | 2.0.0 |
| Arduino AVR core | 1.8.6 |

## Licence

GCC and binutils are GPL-3.0-or-later. A release is not published without its corresponding source. The build scripts in this repository are GPL-3.0-or-later too.
