import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFRef, PDFString } from "pdf-lib";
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
type Add = (fields: Fields) => PDFRef;

/** Ein PDF mit einer Seite und diesen Anmerkungen, in dieser Reihenfolge oder umgekehrt. */
const pdfWith = async (annotate: (add: Add) => void, reversed = false) => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const refs: PDFRef[] = [];
  annotate((fields) => {
    const annotation = pdf.context.obj({ Type: "Annot", F: 4, T: PDFString.of("Berta"), ...fields } as never);
    const ref = pdf.context.register(annotation);
    refs.push(ref);
    return ref;
  });
  page.node.set(PDFName.of("Annots"), pdf.context.obj(reversed ? refs.reverse() : refs));
  return pdf.save();
};

const note = (text: string, y: number, more: Fields): Fields => ({
  Subtype: "Text",
  Rect: [400, y, 420, y + 20],
  Contents: PDFString.of(text),
  ...more,
});

/** Eine Notiz, eine Anmerkung mit zwei Antworten von Carl, noch eine Notiz; das Fragliche steht in der Mitte. */
const pdfWithReply = (answered: Fields, reply: Fields) =>
  pdfWith((add) => {
    add(note("Notiz davor", 760, DATES));
    const ref = add({ Rect: [72, 700, 240, 720], ...answered });
    add(note("Antwort von Carl", 700, { T: PDFString.of("Carl"), IRT: ref, ...reply }));
    add(note("Noch eine", 680, { T: PDFString.of("Carl"), IRT: ref, ...reply }));
    add(note("Notiz danach", 600, DATES));
  });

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
const cards = (page: Page) => comments(page).getByRole("article");
const count = (page: Page) => page.getByRole("button", { name: "Kommentare", exact: true });

/** Text und Änderungsdatum aller Anmerkungen in der gespeicherten Datei, ohne Popups. */
const storedNotes = async (page: Page, fileId: string) => {
  const pdf = await PDFDocument.load(await storedDocx(page, fileId));
  const annots = pdf.getPage(0).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [];
  const textIn = (dict: PDFDict, key: string) =>
    (dict.lookup(PDFName.of(key)) as PDFString | undefined)?.decodeText();
  return annots
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) !== PDFName.of("Popup"))
    .map((dict) => ({ text: textIn(dict, "Contents"), date: textIn(dict, "M") }));
};

/** Öffnet das PDF mit der Liste seiner Kommentare. */
const openForeign = async (page: Page, testInfo: TestInfo, pdf: Uint8Array) => {
  const errors = collectErrors(page);
  const path = testInfo.outputPath("fremd.pdf");
  await writeFile(path, pdf);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "fremd.pdf");
  await openDocument(page, "fremd.pdf", errors);
  await expectEditorReady(page, errors);
  await count(page).click();
  const problems = () => errors.filter((line) => line.includes("[engine]") || line.includes("same key"));
  return { problems, fileId: openFileId(page) };
};

const addNote = async (page: Page, text: string) => {
  await page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Notiz", exact: true })
    .click();
  await page.getByLabel("Notiz zur Seite").fill(text);
  await comments(page).getByRole("button", { name: "Kommentieren", exact: true }).click();
  await expect(cards(page).filter({ hasText: text })).toHaveCount(1);
};

for (const { missing, answered, reply } of FILES)
  test(`lists all notes of a PDF without ${missing}`, async ({ page }, testInfo) => {
    const { problems, fileId } = await openForeign(page, testInfo, await pdfWithReply(answered, reply));
    await expect(count(page)).toHaveText("3");
    await expect(cards(page).filter({ hasText: "Notiz danach" })).toHaveCount(1);
    const thread = cards(page).filter({ hasText: "Antwort von Carl" });
    await expect(thread.filter({ hasText: "Noch eine" })).toHaveCount(1);

    await addNote(page, "Neue Notiz");
    await save(page);
    const texts = (await storedNotes(page, fileId)).map(({ text }) => text);
    expect(texts).toHaveLength(6);
    expect(texts).toEqual(
      expect.arrayContaining(["Notiz davor", "Antwort von Carl", "Noch eine", "Notiz danach", "Neue Notiz"]),
    );
    expect(problems()).toEqual([]);
  });

for (const reversed of [false, true])
  test(`keeps replies to replies and to an attachment${reversed ? ", listed before what they answer," : ""} in the list and the file`, async ({
    page,
  }, testInfo) => {
    const pdf = await pdfWith((add) => {
      const marker = add({ ...MARKED, ...COMMENT, Rect: [72, 700, 240, 720] });
      const first = add(note("Erste Antwort", 700, { IRT: marker }));
      const second = add(note("Antwort darauf", 680, { IRT: first, ...DATES }));
      add(note("Und darauf", 660, { IRT: second }));
      const attachment = add({ Subtype: "FileAttachment", Rect: [72, 600, 92, 620] });
      add(note("Zum Anhang", 600, { IRT: attachment, ...DATES }));
    }, reversed);
    const { problems, fileId } = await openForeign(page, testInfo, pdf);
    const thread = cards(page).filter({ hasText: "Kommentar der Markierung" });
    for (const text of ["Erste Antwort", "Antwort darauf", "Und darauf"])
      await expect(thread).toContainText(text);
    await expect(cards(page).filter({ hasText: "Zum Anhang" })).toHaveCount(1);

    await addNote(page, "Neue Notiz");
    await save(page);
    const texts = (await storedNotes(page, fileId)).map(({ text }) => text);
    expect(texts).toEqual(
      expect.arrayContaining(["Erste Antwort", "Antwort darauf", "Und darauf", "Zum Anhang", "Neue Notiz"]),
    );
    expect(problems()).toEqual([]);
  });

for (const { on, answered } of [
  { on: "a marker", answered: { ...MARKED, ...COMMENT } },
  { on: "a text box", answered: TEXT_BOX },
])
  test(`invents no date for the replies to ${on} when the comment is resolved, deleted and restored`, async ({
    page,
  }, testInfo) => {
    const { problems, fileId } = await openForeign(page, testInfo, await pdfWithReply(answered, {}));
    const thread = cards(page).filter({ hasText: "Antwort von Carl" });
    await thread.getByRole("button", { name: "Als erledigt markieren", exact: true }).click();
    await expect(thread).toHaveAttribute("data-resolved", "true");
    await thread.getByRole("button", { name: "Kommentar löschen", exact: true }).click();
    await expect(thread).toHaveCount(0);
    await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
    await expect(thread).toHaveCount(1);
    await save(page);
    const dates = (await storedNotes(page, fileId)).filter(({ text }) => !text?.startsWith("Notiz"));
    expect(dates.length).toBeGreaterThan(2);
    for (const { date } of dates) expect(date ?? "D:2026").toMatch(/^D:2026/);
    expect(problems()).toEqual([]);
  });

test("opens a PDF with text boxes and a reply to a marker without a text", async ({ page }, testInfo) => {
  // Der Abbruch beim Einlesen ließ die Engine danach auch beim Zeichnen abstürzen, je nach Lauf.
  const pdf = await pdfWith((add) => {
    add(note("Notiz davor", 760, DATES));
    for (const y of [540, 480, 420]) {
      const box = add({ ...TEXT_BOX, ...DATES, Rect: [50, y, 200, y + 40] });
      add(note("Am Feld", y, { IRT: box, ...DATES }));
    }
    const marker = add({ ...MARKED, ...DATES, Rect: [72, 700, 240, 720] });
    add(note("Antwort", 700, { IRT: marker, ...DATES }));
  });
  const { problems } = await openForeign(page, testInfo, pdf);
  await expect(page.getByTestId("pdf-position")).toHaveText("Seite 1 von 1");
  await expect(count(page)).toHaveText("5");
  expect(problems()).toEqual([]);
});
