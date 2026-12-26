// Wire, SPI and Servo together, on pins only the Mega has: a servo on pin 44
// follows A15.
#include <SPI.h>
#include <Servo.h>
#include <Wire.h>

Servo servo;

void setup() {
  Wire.begin();
  SPI.begin();
  servo.attach(44);
}

void loop() {
  Wire.beginTransmission(0x3c);
  Wire.write(SPI.transfer(0x55));
  Wire.endTransmission();
  servo.write(analogRead(A15) % 181);
}
