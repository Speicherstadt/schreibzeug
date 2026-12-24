import { describe, expect, it } from "vitest";
import { fitToPad, typedSignature } from "./typed-signature";

/**
 * Der getippte Name als Striche (Hershey, „Script Simplex“). Die Höhen stehen in den Einheiten der
 * Schrift, y nach unten: Grundlinie bei 9, Versalhöhe bei −12 (script-simplex.jhf, „H“ und „a“).
 */

const strokesOf = (text: string) => {
  const { strokes, missing } = typedSignature(text);
  expect(missing).toEqual([]);
  return strokes;
};
const ys = (strokes: { y: number }[][]) => strokes.flat().map((point) => point.y);
const width = (strokes: { x: number }[][]) => {
  const xs = strokes.flat().map((point) => point.x);
  return Math.max(...xs) - Math.min(...xs);
};

describe("a typed name", () => {
  it("becomes strokes, letter after letter from left to right on one line", () => {
    const one = strokesOf("H");
    const two = strokesOf("HH");
    expect(two).toHaveLength(2 * one.length);
    expect(width(two)).toBeGreaterThan(1.5 * width(one));
    expect(Math.min(...ys(one))).toBe(-12);
    expect(Math.max(...ys(one))).toBe(9);
    expect(ys(two.slice(one.length))).toEqual(ys(one));
  });

  it("keeps the space between names, and spaces alone are no signature", () => {
    expect(width(strokesOf("A B"))).toBeGreaterThan(width(strokesOf("AB")));
    expect(strokesOf("   ")).toEqual([]);
    expect(strokesOf("")).toEqual([]);
  });

  it("puts two dots above the u of an umlaut, and leaves the u as it is", () => {
    const u = strokesOf("u");
    const umlaut = strokesOf("ü");
    expect(umlaut.slice(0, u.length)).toEqual(u);
    const dots = umlaut.slice(u.length);
    expect(dots).toHaveLength(2);
    expect(Math.max(...ys(dots))).toBeLessThan(Math.min(...ys(u)));
  });

  it("puts an accent higher on a capital than on a small letter", () => {
    const accent = (text: string, base: string) => strokesOf(text).slice(strokesOf(base).length);
    expect(Math.max(...ys(accent("É", "E")))).toBeLessThan(Math.min(...ys(accent("é", "e"))));
  });

  it("replaces the dot of an i by its accent", () => {
    // i: Bogen und Punkt; í: Bogen und Akzent; ı (türkisch): nur der Bogen.
    expect(strokesOf("í")).toHaveLength(strokesOf("i").length);
    expect(strokesOf("ı")).toHaveLength(strokesOf("i").length - 1);
  });

  it("draws a cedilla and an ogonek below the letter", () => {
    for (const [text, base] of [
      ["ç", "c"],
      ["ą", "a"],
      ["ș", "s"],
    ] as const) {
      const mark = strokesOf(text).slice(strokesOf(base).length);
      expect(Math.max(...ys(mark)), text).toBeGreaterThan(Math.max(...ys(strokesOf(base))));
    }
  });

  it("is the same whether an accent is typed as one character or as two (Unicode NFC, NFD)", () => {
    for (const name of ["Müller", "José", "Dvořák", "Nguyễn"]) {
      expect(strokesOf(name.normalize("NFD"))).toEqual(strokesOf(name.normalize("NFC")));
    }
  });

  it("knows the letters of the European languages written in Latin script", () => {
    // Die Buchstaben jenseits von A–Z nach CLDR (main exemplar characters) je Sprache.
    const letters = {
      Deutsch: "äöüß",
      Französisch: "àâæçéèêëîïôœùûüÿ",
      Spanisch: "áéíñóúü",
      Portugiesisch: "áàâãçéêíòóôõú",
      Italienisch: "àéèìóòù",
      Polnisch: "ąćęłńóśźż",
      Tschechisch: "áčďéěíňóřšťúůýž",
      Slowakisch: "áäčďéíĺľňóôŕšťúýž",
      Ungarisch: "áéíóöőúüű",
      Rumänisch: "ăâîșț",
      Kroatisch: "čćđšž",
      Türkisch: "çğıiöşü",
      Dänisch: "æøå",
      Schwedisch: "åäö",
      Isländisch: "áðéíóúýþæö",
      Estnisch: "šžõäöü",
      Lettisch: "āčēģīķļņšūž",
      Litauisch: "ąčęėįšųūž",
      Irisch: "áéíóú",
      Maltesisch: "ċġħż",
      Niederländisch: "áäéëíïóöúü",
    };
    for (const [language, small] of Object.entries(letters)) {
      const { missing } = typedSignature(
        small + small.toLocaleUpperCase(language === "Türkisch" ? "tr" : "de"),
      );
      expect(missing, language).toEqual([]);
    }
  });

  it("takes the signs a phone or word processor puts in for ' and -", () => {
    expect(strokesOf("O’Neill")).toEqual(strokesOf("O'Neill"));
    expect(strokesOf("Müller–Lüdenscheidt")).toEqual(strokesOf("Müller-Lüdenscheidt"));
  });

  it("names every character it has no strokes for, once, instead of leaving it out", () => {
    expect(typedSignature("王小明 Wang 王").missing).toEqual(["王", "小", "明"]);
    expect(typedSignature("Ольга").missing).toEqual(["О", "л", "ь", "г", "а"]);
    // Ein Zeichen aus mehreren Codepunkten bleibt eins; ein unbekannter Akzent zählt mit seinem Buchstaben.
    expect(typedSignature("Anna 👩‍💻").missing).toEqual(["👩‍💻"]);
    expect(typedSignature("u\u031b").missing).toEqual(["ư"]);
    expect(typedSignature("a\tb").missing).toEqual(["\t"]);
  });
});

describe("a typed name on the pad", () => {
  const pad = { width: 440, height: 160 };
  const box = (strokes: { x: number; y: number }[][]) => {
    const points = strokes.flat();
    return {
      left: Math.min(...points.map((p) => p.x)),
      right: Math.max(...points.map((p) => p.x)),
      top: Math.min(...points.map((p) => p.y)),
      bottom: Math.max(...points.map((p) => p.y)),
    };
  };

  it("lies in the middle, inside the pad, however long it is", () => {
    for (const name of ["Jo", "Anna Berger", "Maximiliane Freifrau von und zu Müller-Lüdenscheidt"]) {
      const { left, right, top, bottom } = box(fitToPad(strokesOf(name), pad));
      expect(left).toBeGreaterThanOrEqual(0);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(left + right).toBeCloseTo(pad.width, 6);
      expect(top + bottom).toBeCloseTo(pad.height, 6);
    }
  });

  it("keeps its proportions", () => {
    const strokes = strokesOf("Anna Berger");
    const before = box(strokes);
    const after = box(fitToPad(strokes, pad));
    expect((after.right - after.left) / (after.bottom - after.top)).toBeCloseTo(
      (before.right - before.left) / (before.bottom - before.top),
      6,
    );
  });
});
