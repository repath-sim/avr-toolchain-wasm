// A little C++: a class, a virtual call, a template and a static constructor,
// so the C++ front end and the startup code that runs constructors both run.
#include <avr/io.h>
#include <stdint.h>

struct Output {
	virtual void write(uint8_t value) = 0;
};

struct PortB : Output {
	void write(uint8_t value) override { PORTB = value; }
};

template <typename T> T step(T value) { return static_cast<T>(value + 1); }

static PortB port;
static Output &out = port;
static uint8_t seed = step<uint8_t>(41);

int main()
{
	DDRB = 0xff;
	uint8_t value = seed;
	for (;;) {
		out.write(value);
		value = step(value);
	}
}
