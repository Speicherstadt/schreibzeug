import { describe, expect, it } from "vitest";
import { draftFromDocument } from "../src";

/** Was der Dialog aus diesen Zeilen und dieser Fußzeile liest. */
const read = (texts: string[], footer = "") => {
  const p = (text: string) => ({ type: "paragraph" as const, text });
  const { draft, statedTotal } = draftFromDocument({ body: texts.map(p), headers: [], footers: [p(footer)] });
  return {
    number: draft.number,
    issueDate: draft.issueDate,
    taxNumber: draft.seller.taxNumber,
    statedTotal,
  };
};

const FOUND = { number: "4711", issueDate: "2026-10-23", taxNumber: "12/345/67890", statedTotal: 11_900 };
const NOTHING = { number: "", issueDate: "", taxNumber: undefined, statedTotal: undefined };

/** Ein geschützter Bindestrich in der Beschriftung kommt seit #444 als „-“ an. */
describe("labels with a hyphen", () => {
  it("are read like those without", () => {
    const plain = ["Rechnungsnummer: 4711", "Rechnungsdatum: 23.10.2026", "Gesamtbetrag 119,00 €"];
    expect(read(plain, "Steuernummer: 12/345/67890")).toEqual(FOUND);
    const hyphenated = ["Rechnungs-Nummer: 4711", "Rechnungs-Datum: 23.10.2026", "Gesamt-Betrag 119,00 €"];
    expect(read(hyphenated, "Steuer-Nummer: 12/345/67890")).toEqual(FOUND);
  });

  it("are no others that only look like them", () => {
    const others = [
      "Rechnungs-Datei: 4711",
      "Berechnungs-Zeitraum: 23.10.2026",
      "Gesamt-Betrachtung 119,00 €",
    ];
    expect(read(others, "Steuer-Nummer des Kunden: 12/345/67890")).toEqual(NOTHING);
    expect(read(["Liefer-Datum: 23.10.2026"], "Steuer-Nummern-Bescheid 12/345/67890")).toEqual(NOTHING);
  });

  it.each(["Rechnungsnummer", "Rechnungs-Nummer", "Rechnungs-Nr."])(
    "take no word for the number after %j",
    (label) => {
      const please = `Bitte bei Zahlung die ${label} angeben.`;
      expect(read(["Rechnung 2026-17", please]).number).toBe("2026-17");
      expect(read([please, `${label}: RE-2026/17`]).number).toBe("RE-2026/17");
      expect(read(["Rechnungs-Nummern bitte angeben"]).number).toBe("");
    },
  );
});
