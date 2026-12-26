// The Mega's second serial port, bridged to the first: Serial and Serial1.
void setup() {
  Serial.begin(9600);
  Serial1.begin(115200);
  Serial.println(F("ready"));
}

void loop() {
  while (Serial.available()) Serial1.write(Serial.read());
  while (Serial1.available()) Serial.write(Serial1.read());
}
