// A servo on pin 9 sweeps from 0 to 180 degrees and back, at a speed set by
// a potentiometer on A0: the Servo library.
#include <Servo.h>

Servo servo;

void setup() {
  servo.attach(9);
}

void loop() {
  int pause = map(analogRead(A0), 0, 1023, 2, 20);
  for (int angle = 0; angle <= 180; angle++) {
    servo.write(angle);
    delay(pause);
  }
  for (int angle = 180; angle >= 0; angle--) {
    servo.write(angle);
    delay(pause);
  }
}
