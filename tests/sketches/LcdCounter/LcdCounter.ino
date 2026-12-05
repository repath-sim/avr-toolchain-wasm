// Counts seconds on a 16x2 LCD behind an I2C backpack at 0x27: the Wire and
// LiquidCrystal_I2C libraries.
#include <Wire.h>
#include <LiquidCrystal_I2C.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);

void setup() {
  lcd.init();
  lcd.backlight();
  lcd.print("seconds:");
}

void loop() {
  lcd.setCursor(0, 1);
  lcd.print(millis() / 1000);
  delay(200);
}
