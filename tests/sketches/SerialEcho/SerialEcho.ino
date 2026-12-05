// Reads lines from the serial port and sends them back with their length:
// Serial, String and printf-style formatting from the core.
String line;

void setup() {
  Serial.begin(9600);
  Serial.println(F("ready"));
}

void loop() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n') {
      Serial.print(line);
      Serial.print(F(" ("));
      Serial.print(line.length());
      Serial.println(F(" chars)"));
      Serial.println(analogRead(A0) * 5.0 / 1023.0, 3);
      line = "";
    } else {
      line += c;
    }
  }
}
