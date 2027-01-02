import { draftProblems } from "@schreibzeug/einvoice/draft";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { loadEinvoiceWriter } from "./e-invoice";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const cell = (run: string) => `<w:tc><w:p><w:r>${run}</w:r></w:p></w:tc>`;
const text = (value: string) => cell(`<w:t>${value}</w:t>`);

const draftWithPrice = async (price: string) => {
  const { docxContent, draftFromDocument } = await loadEinvoiceWriter();
  const rows = [
    text("Beschreibung") + text("Menge") + text("Einzelpreis"),
    text("Rabatt") + text("1") + cell(price),
  ];
  const table = `<w:tbl>${rows.map((row) => `<w:tr>${row}</w:tr>`).join("")}</w:tbl>`;
  const xml = `<w:document ${W}><w:body>${table}</w:body></w:document>`;
  return draftFromDocument(docxContent(zipSync({ "word/document.xml": strToU8(xml) }))).draft;
};

describe("an invoice read from a .docx", () => {
  it.each([
    ["a non-breaking hyphen", "<w:noBreakHyphen/>"],
    ["the minus of the font Symbol", '<w:sym w:font="Symbol" w:char="F02D"/>'],
  ])("does not turn a discount with %s into a surcharge", async (_, minus) => {
    const draft = await draftWithPrice(`${minus}<w:t>50,00 €</w:t>`);
    expect(draft.lines[0]?.unitPrice).toBeLessThan(0);
    expect(JSON.stringify(draftProblems(draft))).toContain("Position 1 hat einen negativen Einzelpreis");
  });

  it("does not take a hyphen in the number format of a field for a sign", async () => {
    const char = (type: string) => `<w:fldChar w:fldCharType="${type}"/>`;
    const code = (value: string) => `<w:instrText>${value}</w:instrText>`;
    const format = `${code(' =2*25 \\# "#.##0,00 €;')}<w:noBreakHyphen/>${code('#.##0,00 €" ')}`;
    const field = `${char("begin")}${format}${char("separate")}<w:t>50,00 €</w:t>${char("end")}`;
    expect((await draftWithPrice(field)).lines[0]?.unitPrice).toBe(50_000_000);
  });

  it.each([
    ["-1", "<w:t>50,00 €</w:t>", "<w:t>-50,00 €</w:t>"],
    ["1", "<w:noBreakHyphen/><w:t>50,00 €</w:t>", "<w:noBreakHyphen/><w:t>50,00 €</w:t>"],
  ])("reads the result of a formula, not the field it multiplies by %s", async (factor, value, result) => {
    const char = (type: string) => `<w:fldChar w:fldCharType="${type}"/>`;
    const code = (text: string) => `<w:instrText>${text}</w:instrText>`;
    const inner = `${char("begin")}${code("MERGEFIELD Betrag")}${char("separate")}${value}${char("end")}`;
    const formula = `${char("begin")}${code("=")}${inner}${code(`* ${factor}`)}`;
    const field = `${formula}${char("separate")}${result}${char("end")}`;
    expect((await draftWithPrice(field)).lines[0]?.unitPrice).toBe(-50_000_000);
  });

  it("reads the invoice number beside a text box", async () => {
    const { docxContent, draftFromDocument } = await loadEinvoiceWriter();
    const box = `<w:txbxContent><w:p><w:r><w:t>Vielen Dank!</w:t></w:r></w:p></w:txbxContent>`;
    const xml = `<w:document ${W}><w:body><w:p><w:r>${box}</w:r><w:r><w:t>Rechnung Nr. 4711</w:t></w:r></w:p></w:body></w:document>`;
    const { draft } = draftFromDocument(docxContent(zipSync({ "word/document.xml": strToU8(xml) })));
    expect(draft.number).toBe("4711");
  });
});

describe("an invoice read from a .docx with text boxes", () => {
  const p = (...inner: string[]) => `<w:p>${inner.join("")}</w:p>`;
  const r = (value: string) => `<w:r><w:t>${value}</w:t></w:r>`;
  /** Wie Word ein Textfeld speichert: als Form und noch einmal im Fallback. */
  const box = (...lines: string[]) => {
    const content = `<w:txbxContent>${lines.map((line) => p(r(line))).join("")}</w:txbxContent>`;
    return `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing>${content}</w:drawing></mc:Choice><mc:Fallback><w:pict>${content}</w:pict></mc:Fallback></mc:AlternateContent></w:r>`;
  };
  const draftOf = async (...body: string[]) => {
    const { docxContent, draftFromDocument } = await loadEinvoiceWriter();
    const xml = `<w:document ${W}><w:body>${body.join("")}</w:body></w:document>`;
    return draftFromDocument(docxContent(zipSync({ "word/document.xml": strToU8(xml) }))).draft;
  };
  const sender = "Muster GmbH · Hauptstraße 1 · 20095 Hamburg";
  const buyer = ["Kunde AG", "Marktweg 5", "80331 München"].map((line) => p(r(line))).join("");
  const details = box("Rechnungsdatum: 01.10.2026", "Rechnungsnummer: 4711", "Kundennr. 123");

  it.each([
    ["in the empty line above the address", p(r(sender)) + p(details)],
    ["beside the sender's line", p(r(sender), details)],
    ["beside a box with the sender's line", p(box(sender), details)],
  ])("does not take the details %s for the buyer", async (_, top) => {
    expect((await draftOf(top, buyer, p())).buyer).toMatchObject({ name: "Kunde AG", city: "München" });
  });

  it.each([
    ["a space", '<w:r><w:t xml:space="preserve"> </w:t></w:r>'],
    ["a page break", '<w:r><w:br w:type="page"/></w:r>'],
  ])("does not take a box for the buyer when its paragraph has only %s", async (_, blank) => {
    const project = p(blank, box("Projekthalle Nord"));
    expect((await draftOf(p(r(sender)), project, buyer, p())).buyer.name).toBe("Kunde AG");
  });

  it.each([
    ["right after the sender's line", ""],
    ["after a box with the details", p(details)],
  ])("finds the buyer in a text box of their own %s", async (_, before) => {
    const own = p(box("Kunde AG", "Marktweg 5", "80331 München"));
    const site = ["Baustelle Nord", "Weg 3", "22222 Ort"].map((line) => p(r(line))).join("");
    expect((await draftOf(p(r(sender)), before, own, site, p())).buyer.name).toBe("Kunde AG");
  });

  const own = ["Muster GmbH", "Hauptstraße 1", "20095 Hamburg"];
  it.each([
    ["below the details", box("Rechnungsnummer: 4711", "", ...own)],
    ["in a box of its own", details + box(...own, "Tel. 040 1234")],
  ])("does not take the seller's address %s for the buyer", async (_, boxes) => {
    expect((await draftOf(p(r(sender)), p(boxes), buyer, p())).buyer.name).toBe("Kunde AG");
  });

  it.each([
    ["with nothing below", ["Rechnung"]],
    ["above another address", ["Leistungsort:", "Baustelle Nord", "Weg 3", "22222 Ort"]],
  ])("finds a buyer at the seller's own address in a text box %s", async (_, below) => {
    const field = p(box("Muster Holding GmbH", "Hauptstraße 1", "20095 Hamburg"));
    const rest = below.map((line) => p(r(line))).join("");
    expect((await draftOf(p(r(sender)), field, p(), rest, p())).buyer.name).toBe("Muster Holding GmbH");
  });

  it.each([
    ["postcode", "Marktweg 5", "20095 Hamburg"],
    ["street", "Hauptstraße 1", "80331 München"],
  ])("finds a branch of the seller with the same %s in a text box", async (_, street, place) => {
    const branch = p(box("Muster GmbH", street, place));
    const { buyer: found } = await draftOf(p(r(sender)), branch, p(), p(r("Rechnung")), p());
    expect(found).toMatchObject({ name: "Muster GmbH", street });
  });

  it("keeps two text boxes in one paragraph apart", async () => {
    const both = p(details, box("Kunde AG", "Marktweg 5", "80331 München"));
    expect((await draftOf(p(r(sender)), both, p(), p(r("Rechnung")))).buyer.name).toBe("Kunde AG");
  });

  it.each([0, 1])("reads the address around a text box at its line %i", async (at) => {
    const lines = ["Kunde AG", "Marktweg 5", "80331 München"].map((line, index) =>
      index === at ? p(r(line), details) : p(r(line)),
    );
    expect((await draftOf(p(r(sender)), p(), ...lines, p())).buyer.name).toBe("Kunde AG");
  });

  it("finds the buyer in a text box when no other text follows", async () => {
    const field = p(box("Kunde AG", "Marktweg 5", "80331 München"));
    expect((await draftOf(p(r(sender)), field)).buyer.name).toBe("Kunde AG");
  });

  it.each([
    [7, "Kunde AG"],
    [8, ""],
  ])("looks at eight lines, %i before the place", async (count, name) => {
    const more = Array.from({ length: count - 1 }, (_, index) => `Zusatz ${"abcdefgh"[index]}`);
    const lines = ["Kunde AG", ...more, "80331 München"];
    expect((await draftOf(p(r(sender)), ...lines.map((line) => p(r(line))), p())).buyer.name).toBe(name);
    expect((await draftOf(p(r(sender)), p(box(...lines)), p(r("Betreff")), p())).buyer.name).toBe(name);
  });

  it("counts empty lines to the eight, but not the lines of text boxes", async () => {
    const many = box(...Array.from({ length: 9 }, (_, index) => `Angabe ${index}`));
    expect((await draftOf(p(r(sender), many), buyer, p())).buyer.name).toBe("Kunde AG");
    expect((await draftOf(p(r(sender)), p().repeat(8), buyer, p())).buyer.name).toBe("");
  });

  it("does not look past the first block of text for the buyer", async () => {
    const site = ["Leistungsort:", "Baustelle Nord", "Weg 3", "22222 Ort"].map((line) => p(r(line))).join("");
    const { name } = (await draftOf(p(r(sender), details), p(r("Betreff")), p(), site)).buyer;
    expect(name).toBe("");
  });

  it("does not take the seller for the buyer when there is no sender's line", async () => {
    const seller = ["Muster GmbH", "Hauptstraße 1", "20095 Hamburg"].map((line) => p(r(line))).join("");
    expect((await draftOf(p(details), seller, p(), buyer, p())).buyer.name).toBe("");
  });

  it("finds the seller in the third line of a letterhead", async () => {
    const top = p(box("Muster GmbH", "Ihr Partner am Bau", sender));
    const { seller } = await draftOf(top, p(), buyer, "<w:p/>".repeat(9));
    expect(seller).toMatchObject({ name: "Muster GmbH", city: "Hamburg" });
  });

  describe("at a paragraph with text", () => {
    const address = ["Kunde AG", "Marktweg 5", "80331 München"];
    const customer = box(...address);
    const letter = p() + p(r("Sehr geehrte Damen und Herren,")) + p();
    const heading = (...boxes: string[]) => p(...boxes, r("Rechnung Nr. 4711")) + letter;
    const withHeader = async (body: string, header: string) => {
      const { docxContent, draftFromDocument } = await loadEinvoiceWriter();
      const part = (content: string) => strToU8(`<w:document ${W}><w:body>${content}</w:body></w:document>`);
      const parts = { "word/document.xml": part(body), "word/header1.xml": part(header) };
      return draftFromDocument(docxContent(zipSync(parts))).draft;
    };

    it.each([
      ["with the sender's line above", p(r(sender)), ""],
      ["with the sender's line in the page header", "", p(r(sender))],
      ["without a sender's line", "", ""],
      ["after a box with the details", p(details), ""],
    ])("finds the buyer %s, and the invoice number", async (_, above, header) => {
      const draft = await withHeader(above + heading(customer), header);
      expect(draft.buyer).toMatchObject({ name: "Kunde AG", street: "Marktweg 5", city: "München" });
      expect(draft.number).toBe("4711");
    });

    it.each([
      ["above", p(r(sender)), ""],
      ["in the page header", "", p(r(sender))],
    ])(
      "does not take the seller's address for the buyer, with the sender's line %s",
      async (_, above, header) => {
        expect((await withHeader(above + heading(box(...own)), header)).buyer.name).toBe("");
        expect((await withHeader(above + heading(box(...own), customer), header)).buyer.name).toBe(
          "Kunde AG",
        );
      },
    );

    const site = ["Baustelle Nord", "Weg 3", "22222 Ort"];
    const field = p(r("Kunde AG")) + p(r("Marktweg 5")) + p(r("80331 München")) + p();
    const table = (...cell: string[]) =>
      `<w:tbl><w:tr><w:tc>${cell.map((l) => p(r(l))).join("")}</w:tc></w:tr></w:tbl>`;
    const above = p(r(sender));

    it.each([
      ["in another box", heading(customer, box(...site))],
      ["in the text", heading(box(...site)) + field],
      [
        "in the text, from abroad",
        heading(box(...site)) + p(r("Wiener Kunde")) + p(r("Ring 1")) + p(r("1010 Wien")),
      ],
      ["in another box, from abroad", heading(box("Wiener Kunde", "Ring 1", "1010 Wien"), box(...site))],
      ["in a table", heading(box(...site)) + table("Kunde AG", "Marktweg 5", "80331 München")],
      ["in one line", heading(box(...site)) + p(r("Rechnung an: Kunde AG, Marktweg 5, 80331 München"))],
      ["in a table, from abroad", heading(box(...site)) + table("Wiener Kunde", "Ring 1", "1010 Wien")],
      ["with a D before the postcode", heading(box(...site)) + field.replace("80331", "D 80331")],
      ["with a label before the postcode", heading(box(...site)) + field.replace("80331", "PLZ/Ort: 80331")],
      ["from Poland", heading(box(...site)) + field.replace("80331 München", "00-001 Warszawa")],
      [
        "in one line, from abroad",
        heading(box(...site)) + p(r("Rechnung an: Wiener Kunde, Ring 1, 1010 Wien")),
      ],
      ["from Austria, with a door", heading(box(...site)) + table("Wiener Kunde", "Ring 12/3", "1060 Wien")],
      ["from Prague", heading(box(...site)) + field.replace("80331 München", "110 00 Praha")],
      ["from Lisbon", heading(box(...site)) + field.replace("80331 München", "1000-001 Lisboa")],
      [
        "in one line with dashes",
        heading(box(...site)) + p(r("Rechnung an Kunde AG – Marktweg 5 – 80331 München")),
      ],
    ])("leaves the buyer open when the letter has another address %s", async (_, body) => {
      expect((await draftOf(above, body)).buyer.name).toBe("");
      expect((await draftOf(body)).buyer.name).toBe("");
      expect((await withHeader(body, above)).buyer.name).toBe("");
    });

    it.each([
      ["a label", ["Leistungsort:", ...site]],
      ["a label without a colon", ["Lieferanschrift", ...site]],
      ["a label in the line of the name", ["Leistungsort: Baustelle Nord", "Weg 3", "22222 Ort"]],
      ["a label above an empty line", ["Lieferanschrift:", "", ...site]],
      ["an email address", [...own, "", "post@muster.example"]],
      ["a VAT ID", [...own, "USt-IdNr. DE123456789"]],
      [
        "the sender's line with dashes",
        ["Muster GmbH – Hauptstraße 1 – 20095 Hamburg", "Kunde AG", "Marktweg 5", "80331 München"],
      ],
      ["the sender's line with slashes", ["Muster GmbH / Hauptstraße 1 / 20095 Hamburg", ...address]],
      ["a customer number", ["Kundennr. 123", ...address]],
      ["a heading", ["Bauvorhaben", ...site]],
      ["a telephone number", ["Kunde AG", "Tel. 040 1234", ...address.slice(1)]],
    ])("does not take an address with %s for the buyer", async (_, lines) => {
      expect((await draftOf(above, heading(box(...lines)))).buyer.name).toBe("");
      expect((await draftOf(heading(box(...lines)))).buyer.name).toBe("");
    });

    it("knows the seller's address in another spelling, and in several lines of the page header or footer", async () => {
      const short = p(r("Muster GmbH · Hauptstr. 1 · 20095 Hamburg"));
      expect((await draftOf(short, heading(box(...own)))).buyer.name).toBe("");
      expect(
        (await draftOf(above, heading(box("Muster GmbH &amp; Co. KG", ...own.slice(1))))).buyer.name,
      ).toBe("");
      const lines = own.map((line) => p(r(line))).join("");
      expect((await withHeader(heading(box(...own)), lines)).buyer.name).toBe("");
      expect((await withHeader(heading(box(...own)), table(...own))).buyer.name).toBe("");
      const dots = p(r("Muster GmbH ∙ Hauptstraße 1 ∙ 20095 Hamburg"));
      expect((await withHeader(heading(box(...own)), dots)).buyer.name).toBe("");
      expect((await withHeader(heading(box(...own), customer), lines)).buyer.name).toBe("Kunde AG");
    });

    it("does not take an address in one line for the sender's, when the page header names the seller", async () => {
      const line = p(r("Rechnung an Kunde AG, Marktweg 5, 80331 München"));
      expect((await withHeader(line + heading(box(...site)), above)).buyer.name).toBe("");
    });

    it("finds the buyer with a person, and in the town and street of the seller", async () => {
      const person = box("Kunde AG", "Frau Beispiel", "Marktweg 5", "80331 München");
      expect((await draftOf(above, heading(person))).buyer).toMatchObject({
        name: "Kunde AG",
        street: "Marktweg 5",
      });
      const neighbour = box("Kunde AG", "Hauptstraße 12", "20095 Hamburg");
      expect((await draftOf(above, heading(neighbour))).buyer.name).toBe("Kunde AG");
    });

    it("finds the buyer beside table cells with quantities, and a number that looks like a postcode", async () => {
      const draft = await draftOf(
        above,
        p(customer, r("Rechnungsnummer: 10234 Kundennummer: 77")),
        letter,
        table("1000 Flyer"),
        table("12000 kWh"),
      );
      expect(draft.buyer.name).toBe("Kunde AG");
    });

    it("does not take another address of the seller for the buyer", async () => {
      const branch = heading(box("Muster GmbH", "Bergstraße 2", "70173 Stuttgart"));
      expect((await draftOf(above, branch)).buyer.name).toBe("");
      expect((await withHeader(branch, above)).buyer.name).toBe("");
    });

    it("leaves out the sender's line in the box of the buyer", async () => {
      const window = box(sender, "Kunde AG", "Marktweg 5", "80331 München");
      expect((await draftOf(above, heading(window))).buyer.name).toBe("Kunde AG");
      expect((await draftOf(heading(window))).buyer.name).toBe("Kunde AG");
    });

    it("takes only a box at the paragraph with the invoice number, when the letter starts with it", async () => {
      expect((await draftOf(above, p(r("Leistungsort:"), box(...site)) + letter)).buyer.name).toBe("");
      expect(
        (await draftOf(above, p(r("Hamburg, 1. Oktober 2026")), p(), heading(customer))).buyer.name,
      ).toBe("");
      const noGaps = p(r("Rechnung Nr. 4711")) + p(r("Mit freundlichen Grüßen"), box(...site));
      expect((await draftOf(above, noGaps)).buyer.name).toBe("");
    });

    it("keeps the buyer of the address field when another address is in a box beside it", async () => {
      const beside = p(r("Kunde AG"), box(...site)) + p(r("Marktweg 5")) + p(r("80331 München")) + p();
      expect((await draftOf(above, beside)).buyer.name).toBe("Kunde AG");
    });

    it("does not take a box further down for the buyer", async () => {
      const further = p(r("Betreff")) + p() + p(r("Leistung"), customer) + p();
      expect((await draftOf(above, further)).buyer.name).toBe("");
      expect((await draftOf(further)).buyer.name).toBe("");
    });
  });
});
