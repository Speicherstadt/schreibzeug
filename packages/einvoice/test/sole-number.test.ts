import { describe, expect, it } from "vitest";
import { parseExact, parseMoney, parseRate } from "../src";
import { soleNumber } from "../src/german";

describe("soleNumber", () => {
  it.each(["4\n2", "4\t2", "12 34", "1,234,567", "1.234.56", "1.23,45", "1,2,3", "1.234,567.89"])(
    "leaves %j open: the marks do not make one number",
    (text) => {
      expect(soleNumber(text, parseMoney)).toBeUndefined();
    },
  );

  // Aus einem Rabatt darf kein Aufschlag werden.
  it.each([
    "50,00 €-",
    "50,00 € -",
    "50,00 EUR –",
    "50,00 –",
    "50,- €-",
    "– 50,00 €",
    "-€ 50,00",
    "\u201150,00 €",
    "—50,00 €",
    "50,00-€",
    "./. 50,00 €",
    "⁒ 50,00 €",
    "abzgl. 50,00 €",
    "Abzgl. 50,00 €",
    "abzüglich 50,00 €",
    "minus 50,00 €",
  ])("leaves %j open: its minus is not at the number", (text) => {
    expect(soleNumber(text, parseMoney)).toBeUndefined();
  });

  it.each([
    "35 ct",
    "35ct",
    "35 Cent/km",
    "100,00 USD",
    "$100.00",
    "100,00 CHF",
    "2 Mio. €",
    "5 T€",
    "5 k€",
    "100 SEK",
    "5 TEUR",
  ])("leaves %j open: it is not that many euros", (text) => {
    expect(soleNumber(text, parseMoney)).toBeUndefined();
  });

  it.each(["9".repeat(20), "9".repeat(400)])("leaves a number open that is too long to compute", (text) => {
    expect(soleNumber(text, parseMoney)).toBeUndefined();
  });

  it("takes a percentage for a rate, not for an amount or a quantity", () => {
    expect(soleNumber("10 %", parseMoney)).toBeUndefined();
    expect(soleNumber("30 %", parseExact)).toBeUndefined();
    expect(soleNumber("19 %", parseRate)).toBe(1900);
  });

  it.each([
    ["1.250.- €", 125_000],
    ["1\u2009234,56 €", 123_456],
    ["1,50 €/Sek.", 150],
    ["1.234", 123_400],
    ["1.234.567,89", 123_456_789],
    ["1,234,567.89", 123_456_789],
    ["1 234,56", 123_456],
    ["1\u00a0234,56\u00a0€", 123_456],
    ["1\u202f234,56 €", 123_456],
    ["1.234,- €", 123_400],
    ["50,-- €", 5000],
    ["50,– €", 5000],
    ["189,00 €\nnetto", 18_900],
    ["-50,00 €", -5000],
    ["80,00 € pro Std.", 8000],
  ])("reads the amount %j", (text, cents) => {
    expect(soleNumber(text, parseMoney)).toBe(cents);
  });

  it.each([
    ["30 Sek.", 30_000_000],
    ["1 Monteur", 1_000_000],
  ])("reads the quantity %j", (text, micros) => {
    expect(soleNumber(text, parseExact)).toBe(micros);
  });

  it.each(["12 m2", "12m2", "12 m3", "12 cm2"])("reads the 12 of %j", (text) => {
    expect(soleNumber(text, parseExact)).toBe(12_000_000);
  });
});
