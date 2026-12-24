import { writeFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  collectErrors,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";

/**
 * Anmerkungen mit Antworten aus anderen Programmen (#344): Datum und Text einer Anmerkung sind
 * freiwillig (ISO 32000-1, Tabellen 164 und 170). Fehlte eins davon an einer Antwort oder an der
 * beantworteten Anmerkung, brach die Engine das Einlesen ab, und die Liste blieb leer.
 */

const DATE = PDFString.of("D:20260101120000Z");
const DATES = { CreationDate: DATE, M: DATE };

type Fields = Record<string, unknown>;

/** Eine Notiz, eine Anmerkung mit zwei Antworten von Carl, noch eine Notiz; das Fragliche steht in der Mitte. */
const pdfWithReply = async (answered: Fields, reply: Fields) => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const add = (fields: Fields) => {
    const annotation = pdf.context.obj({ Type: "Annot", F: 4, T: PDFString.of("Berta"), ...fields } as never);
    const ref = pdf.context.register(annotation);
    page.node.addAnnot(ref);
    return ref;
  };
  const note = (text: string, y: number, more: Fields) =>
    add({ Subtype: "Text", Rect: [400, y, 420, y + 20], Contents: PDFString.of(text), ...more });
  note("Notiz davor", 760, DATES);
  const ref = add({ Rect: [72, 700, 240, 720], ...answered });
  note("Antwort von Carl", 700, { T: PDFString.of("Carl"), IRT: ref, ...reply });
  note("Noch eine", 680, { T: PDFString.of("Carl"), IRT: ref, ...reply });
  note("Notiz danach", 600, DATES);
  return pdf.save();
};

const MARKED = { Subtype: "Highlight", QuadPoints: [72, 720, 240, 720, 72, 700, 240, 700], C: [1, 1, 0] };
const TEXT_BOX = {
  Subtype: "FreeText",
  Contents: PDFString.of("Textfeld"),
  DA: PDFString.of("0 g /Helv 12 Tf"),
};
const COMMENT = { Contents: PDFString.of("Kommentar der Markierung") };

const FILES = [
  { missing: "the reply's creation date", answered: { ...MARKED, ...COMMENT, ...DATES }, reply: { M: DATE } },
  {
    missing: "the reply's date of change",
    answered: { ...MARKED, ...COMMENT, ...DATES },
    reply: { CreationDate: DATE },
  },
  { missing: "the text of the answered marker", answered: { ...MARKED, ...DATES }, reply: DATES },
  { missing: "all dates of a reply to a text box", answered: TEXT_BOX, reply: {} },
];

const comments = (page: Page) => page.getByRole("complementary");

/** Die Texte aller Anmerkungen in der gespeicherten Datei. */
const storedTexts = async (page: Page, fileId: string) => {
  const pdf = await PDFDocument.load(await storedDocx(page, fileId));
  const annots = pdf.getPage(0).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [];
  return annots
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) !== PDFName.of("Popup"))
    .map((dict) => (dict.lookup(PDFName.of("Contents")) as PDFString | undefined)?.decodeText());
};

for (const { missing, answered, reply } of FILES)
  test(`lists all notes of a PDF without ${missing}`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    const path = testInfo.outputPath("fremd.pdf");
    await writeFile(path, await pdfWithReply(answered, reply));
    await openOwnFolder(page, testInfo);
    await upload(page, path, "fremd.pdf");
    await openDocument(page, "fremd.pdf", errors);
    await expectEditorReady(page, errors);
    const fileId = openFileId(page);
    const count = page.getByRole("button", { name: "Kommentare", exact: true });
    await expect(count).toHaveText("3");
    await count.click();
    const cards = comments(page).getByRole("article");
    await expect(cards.filter({ hasText: "Notiz danach" })).toHaveCount(1);
    await expect(cards.filter({ hasText: "Antwort von Carl" }).filter({ hasText: "Noch eine" })).toHaveCount(
      1,
    );

    await page
      .getByRole("toolbar", { name: "PDF-Werkzeuge" })
      .getByRole("button", { name: "Notiz", exact: true })
      .click();
    await page.getByLabel("Notiz zur Seite").fill("Neue Notiz");
    await comments(page).getByRole("button", { name: "Kommentieren", exact: true }).click();
    await expect(cards.filter({ hasText: "Neue Notiz" })).toHaveCount(1);
    await save(page);
    const texts = await storedTexts(page, fileId);
    expect(texts).toHaveLength(6);
    expect(texts).toEqual(
      expect.arrayContaining(["Notiz davor", "Antwort von Carl", "Noch eine", "Notiz danach", "Neue Notiz"]),
    );
    expect(errors.filter((line) => line.includes("[engine]") || line.includes("same key"))).toEqual([]);
  });
