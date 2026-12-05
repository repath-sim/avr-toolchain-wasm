// Toggle the Uno's L LED (PB5) every half second, with avr-libc alone.
#define F_CPU 16000000UL
#include <avr/io.h>
#include <util/delay.h>

int main(void)
{
	DDRB |= _BV(DDB5);
	for (;;) {
		PORTB ^= _BV(PORTB5);
		_delay_ms(500);
	}
}
