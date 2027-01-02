import { type DraftProblem, draftProblems, UNITS, type UncheckedDraft } from "@schreibzeug/einvoice/draft";
import { afterEach, describe, expect, it } from "vitest";
import { overwriteGetLocale } from "../paraglide/runtime";
import { MESSAGES, sayProblem, UNIT_NAMES } from "./e-invoice-words";

const nobody = { name: "", street: "", postcode: "", city: "", country: "", vatId: "123" };
const line = { description: "x", quantity: 1_000_000, unit: "H87" as const, unitPrice: 0, taxRate: 1900 };
const empty: UncheckedDraft = {
  number: "",
  issueDate: "",
  dueDate: "morgen",
  serviceFrom: "2026-10-02",
  serviceTo: "2026-10-01",
  currency: "",
  seller: { ...nobody, iban: "DE1" },
  buyer: nobody,
  taxMode: "regular",
  lines: [
    { ...line, description: "", quantity: 0, unitPrice: -1, taxRate: 20_000 },
    { ...line, quantity: undefined, unitPrice: undefined },
    { ...line, unitPrice: undefined, openPrice: { reason: "gross", unitPrice: undefined } },
    { ...line, unitPrice: undefined, openPrice: { reason: "gross", unitPrice: 59_500_000 } },
    {
      ...line,
      unitPrice: undefined,
      openPrice: { reason: "conflict", quantity: 250_500_000, unitPrice: 5_123_456, total: 1250 },
    },
  ],
};

/** Je Code eine Meldung, aus Entwürfen, denen zusammen alles fehlt. */
const problems: DraftProblem[] = [
  ...draftProblems(empty),
  ...draftProblems({
    ...empty,
    dueDate: undefined,
    serviceFrom: "gestern",
    seller: { ...nobody, vatId: undefined },
    lines: [],
  }),
  ...draftProblems({ ...empty, lines: [{ ...line, unitPrice: -1_000_000 }] }),
];
const byCode = [...new Map(problems.map((problem) => [problem.code, problem])).values()];

describe("what is wrong with an e-invoice", () => {
  afterEach(() => overwriteGetLocale(() => "de"));

  it.each(byCode.map((problem) => [problem.code, problem] as const))(
    "says %s in German as the agent tools do, and in English without a German word",
    (_, problem) => {
      overwriteGetLocale(() => "de");
      expect(sayProblem(problem)).toBe(problem.text);
      overwriteGetLocale(() => "en");
      const english = sayProblem(problem);
      expect(english).not.toMatch(/[äöüßÄÖÜ]|\b(?:Position|fehlt|hat|ist|des|kein\w*|Die|Der|Das)\b/);
      if ("position" in problem) expect(english).toContain(`Item ${problem.position}`);
    },
  );

  it("covers every message", () => {
    expect(byCode.map(({ code }) => code).sort()).toEqual(Object.keys(MESSAGES).sort());
  });

  it("carries the numbers of the document into the English message", () => {
    overwriteGetLocale(() => "en");
    const conflict = problems.find(({ code }) => code === "line_price_conflict");
    const text = conflict && sayProblem(conflict).replace(/\u00a0/g, " ");
    expect(text).toContain("a unit price of 5,123456 € and a total of 12,50 €");
    expect(text).toContain("250,5 × 5,123456 € is 1.283,43 €");
  });

  it("names every unit in both languages", () => {
    const names = () => Object.values(UNIT_NAMES).map((name) => name());
    // Auf Deutsch wie in den Agenten-Werkzeugen.
    expect(names()).toEqual(Object.values(UNITS));
    overwriteGetLocale(() => "en");
    expect(names()).toEqual(["Piece", "Unit", "Hour", "Day", "Month", "Lump sum", "Kilogram", "Meter"]);
  });
});
