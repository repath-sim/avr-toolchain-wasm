// More than 128 KB of code, which only the Mega can hold: a pointer to a
// function up there goes through a trampoline and EIND, and the start-up code
// reads the initial values of .data from there with ELPM and RAMPZ.
#include <avr/pgmspace.h>

#define R4(x) x x x x
#define R256(x) R4(R4(R4(R4(x))))
#define R448(x) R256(x) R4(R4(R4(x))) R4(R4(R4(x))) R4(R4(R4(x)))

// N writes more in block N, so that no two LTO partitions are the same size:
// GCC 7 orders equal ones by the host's qsort, and the .hex then depends on
// which C library the compiler was built with.
template <uint8_t N> struct Pad {
  static inline __attribute__((always_inline)) void write() {
    OCR1BL = N;
    Pad<N - 1>::write();
  }
};
template <> struct Pad<0> {
  static void write() {}
};

// About 1 KB of code each.
template <uint8_t N> __attribute__((noinline)) void block() {
  R448(OCR1AL = N;)
  Pad<N>::write();
}

typedef void (*Block)();
#define B4(n) block<n>, block<n + 1>, block<n + 2>, block<n + 3>
#define B16(n) B4(n), B4(n + 4), B4(n + 8), B4(n + 12)
#define B64(n) B16(n), B16(n + 16), B16(n + 32), B16(n + 48)
const Block blocks[] PROGMEM = { B64(0), B64(64), B16(128) };

// A constructor and a virtual call: two more pointers to code.
struct Counter {
  Counter() : count(TCNT0) {}
  virtual void tick() { count++; }
  uint8_t count;
};
Counter counter;
Counter *volatile current = &counter;

const char farText[] PROGMEM = "read with ELPM";
char copiedText[] = "copied at start-up";

void setup() {
  Serial.begin(9600);
  for (uint8_t i = 0; i < sizeof blocks / sizeof blocks[0]; i++) ((Block)pgm_read_ptr(&blocks[i]))();
  current->tick();
  Serial.println(counter.count);
  Serial.println(copiedText);
  for (uint_farptr_t at = pgm_get_far_address(farText); pgm_read_byte_far(at); at++) Serial.write(pgm_read_byte_far(at));
}

void loop() {}
