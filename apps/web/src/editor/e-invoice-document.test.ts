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
