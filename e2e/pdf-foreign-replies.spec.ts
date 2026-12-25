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
    const replies = cards(page).filter({ hasText: "Antwort von Carl" });
    await expect(replies.filter({ hasText: "Noch eine" })).toHaveCount(1);

    await addNote(page, "Neue Notiz");
    await save(page);
    const texts = (await storedNotes(page, fileId)).map(({ text }) => text);
    expect(texts).toHaveLength(6);
    expect(texts).toEqual(
      expect.arrayContaining(["Notiz davor", "Antwort von Carl", "Noch eine", "Notiz danach", "Neue Notiz"]),
    );
    expect(problems()).toEqual([]);
  });

/** Die Texte eines Gesprächs in der Liste, von oben nach unten. */
const thread = (page: Page, text: string) => cards(page).filter({ hasText: text }).locator("p");

/** Drei Gespräche, in denen Antworten auf Antworten stehen, eine davon ohne Text. */
const nested = (add: Add) => {
  const converse = (y: number, answered: Fields, texts: string[]) =>
    texts.reduce(
      (ref, text) => add(note(text, y, { IRT: ref })),
      add({ Rect: [72, y, 240, y + 20], ...answered }),
    );
  const last = converse(700, { ...MARKED, ...COMMENT }, ["Erste Antwort", "Antwort darauf"]);
  // Ohne Text und mit einem Datum ohne die Minuten der Zeitzone, beides erlaubt (Tabelle 164, 7.9.4).
  add({ Subtype: "Text", Rect: [400, 660, 420, 680], IRT: last, M: PDFString.of("D:20260101120000+01'") });
  converse(500, TEXT_BOX, ["Am Feld", "Am Feld darauf"]);
  converse(300, { Subtype: "FileAttachment" }, ["Am Anhang", "Am Anhang darauf"]);
};

const NESTED = [
  "Erste Antwort",
  "Antwort darauf",
  "Am Feld",
  "Am Feld darauf",
  "Am Anhang",
  "Am Anhang darauf",
];

for (const order of ["in order", "in reverse order"])
  test(`keeps replies to replies in the list and in the file that has them ${order}`, async ({
    page,
  }, testInfo) => {
    const pdf = await pdfWith(nested, order === "in reverse order");
    const { problems, fileId } = await openForeign(page, testInfo, pdf);
    await expect(cards(page)).toHaveCount(3);
    await expect(thread(page, "Erste")).toHaveText([
      "Kommentar der Markierung",
      "Erste Antwort",
      "Antwort darauf",
      "",
    ]);
    await expect(thread(page, "Am Feld")).toHaveText(["Am Feld", "Am Feld darauf"]);
    await expect(thread(page, "Am Anhang")).toHaveText(["Am Anhang", "Am Anhang darauf"]);

    // Auch wenn jemand in jedem Gespräch antwortet, geht nichts verloren.
    for (const text of ["Erste", "Am Feld", "Am Anhang"]) {
      const card = cards(page).filter({ hasText: text });
      await card.getByRole("textbox").fill(`Dazu: ${text}`);
      await card.getByRole("button", { name: "Antworten", exact: true }).click();
      await expect(card).toContainText(`Dazu: ${text}`);
    }
    await save(page);
    const stored = await storedNotes(page, fileId);
    const texts = stored.map(({ text }) => text);
    expect(texts).toEqual(
      expect.arrayContaining([...NESTED, "Dazu: Erste", "Dazu: Am Feld", "Dazu: Am Anhang"]),
    );
    expect(stored.filter(({ text, date }) => !text && date).map(({ date }) => date)).toContainEqual(
      expect.stringMatching(/^D:20260101/),
    );
    expect(stored.map(({ date }) => date).join()).not.toContain("NaN");
    expect(problems()).toEqual([]);
  });

test("deleting a thread on an attachment removes what the list showed of it, and nothing else", async ({
  page,
}, testInfo) => {
  const { problems, fileId } = await openForeign(page, testInfo, await pdfWith(nested));
  const card = cards(page).filter({ hasText: "Am Anhang" });
  await card.getByRole("button", { name: "Kommentar löschen", exact: true }).click();
  await expect(cards(page)).toHaveCount(2);
  await save(page);
  const texts = (await storedNotes(page, fileId)).map(({ text }) => text);
  expect(texts).toEqual(expect.arrayContaining(NESTED.slice(0, 4)));
  expect(texts.filter((text) => text?.startsWith("Am Anhang"))).toEqual([]);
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
    const card = cards(page).filter({ hasText: "Antwort von Carl" });
    await card.getByRole("button", { name: "Als erledigt markieren", exact: true }).click();
    await expect(card).toHaveAttribute("data-resolved", "true");
    await card.getByRole("button", { name: "Kommentar löschen", exact: true }).click();
    await expect(card).toHaveCount(0);
    await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
    await expect(card).toHaveCount(1);
    await save(page);
    const dates = (await storedNotes(page, fileId)).filter(({ text }) => !text?.startsWith("Notiz"));
    expect(dates.length).toBeGreaterThan(2);
    for (const { date } of dates) expect(date ?? "D:2026").toMatch(/^D:2026/);
    expect(problems()).toEqual([]);
  });

/** Wo diese Anmerkung in der gespeicherten Datei steht: links, unten, rechts, oben. */
const storedPlace = async (page: Page, fileId: string, text: string) => {
  const pdf = await PDFDocument.load(await storedDocx(page, fileId));
  const annots = pdf.getPage(0).node.Annots()?.asArray() ?? [];
  const dict = annots
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .find((entry) => (entry.lookup(PDFName.of("Contents")) as PDFString | undefined)?.decodeText() === text);
  const { x, y, width, height } = dict?.lookup(PDFName.of("Rect"), PDFArray).asRectangle() ?? {};
  return [x, y, Number(x) + Number(width), Number(y) + Number(height)].map((side) =>
    Math.round(Number(side)),
  );
};

// Immer aus der Datei gelesen, anders als nach „Speichern“ und neuem Öffnen (pdf-answers.spec.ts): Schickt
// die Engine ihre Änderungen erst nach dem Speichern, spielt das Relay sie dem Nächsten vor.
for (const { on, answered } of [
  { on: "a note", answered: { Subtype: "Text", Contents: PDFString.of("Frage") } },
  { on: "a marker", answered: { ...MARKED, ...COMMENT } },
  { on: "a text box", answered: TEXT_BOX },
])
  test(`keeps the replies to ${on} at their own place when the comment is resolved`, async ({
    page,
  }, testInfo) => {
    const pdf = await pdfWithReply({ ...answered, ...DATES }, DATES);
    const { problems, fileId } = await openForeign(page, testInfo, pdf);
    const card = cards(page).filter({ hasText: "Antwort von Carl" });
    await card.getByRole("button", { name: "Als erledigt markieren", exact: true }).click();
    await expect(card).toHaveAttribute("data-resolved", "true");
    await save(page);
    expect(await storedPlace(page, fileId, "Antwort von Carl")).toEqual([400, 700, 420, 720]);
    expect(await storedPlace(page, fileId, "Noch eine")).toEqual([400, 680, 420, 700]);
    expect(problems()).toEqual([]);
  });

const CAPTIONED_LINE = {
  Subtype: "Line",
  Rect: [72, 600, 240, 720],
  L: [80, 610, 230, 710],
  C: [1, 0, 0],
  Cap: true,
  Contents: PDFString.of("Beschriftung"),
};

for (const { on, answered, own } of [
  { on: "a marker", answered: { ...MARKED, ...COMMENT }, own: ["Kommentar der Markierung"] },
  // Ihr Text ist die Beschriftung, der Kommentar ist die erste Antwort.
  { on: "a captioned line", answered: CAPTIONED_LINE, own: ["Beschriftung"] },
])
  test(`shows a resolved comment on ${on} as resolved and keeps new replies in order`, async ({
    page,
  }, testInfo) => {
    const pdf = await pdfWith((add) => {
      const ref = add({ Rect: [72, 700, 240, 720], ...answered, ...DATES });
      add(note("Antwort von Carl", 700, { IRT: ref, State: PDFString.of("Accepted"), ...DATES }));
    });
    const { problems, fileId } = await openForeign(page, testInfo, pdf);
    const card = cards(page).first();
    await expect(card).toHaveAttribute("data-resolved", "true");
    await card.getByRole("button", { name: "Wieder öffnen", exact: true }).click();
    for (const text of ["Danach", "Zuletzt"]) {
      await card.getByRole("textbox").fill(text);
      await card.getByRole("button", { name: "Antworten", exact: true }).click();
      await expect(card).toContainText(text);
    }
    await save(page);
    const texts = (await storedNotes(page, fileId)).map(({ text }) => text);
    expect(texts).toEqual([...own, "Antwort von Carl", "Danach", "Zuletzt"]);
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

test("keeps the replies at a note with a state of its own and hides a mark without a text", async ({
  page,
}, testInfo) => {
  const pdf = await pdfWith((add) => {
    const state = { State: PDFString.of("Accepted"), StateModel: PDFString.of("Review") };
    const ref = add(note("Frage", 700, { ...DATES, ...state }));
    add(note("Antwort", 700, { ...DATES, IRT: ref }));
    const marked = { State: PDFString.of("Marked"), StateModel: PDFString.of("Marked") };
    add({ Subtype: "Text", Rect: [400, 700, 420, 720], F: 30, IRT: ref, ...DATES, ...marked });
  });
  const { problems } = await openForeign(page, testInfo, pdf);
  await expect(cards(page)).toHaveCount(1);
  await expect(thread(page, "Frage")).toHaveText(["Erledigt", "Frage", "Antwort"]);
  expect(problems()).toEqual([]);
});

for (const how of ["opening", "appending"])
  test(`lists all notes and new ones after ${how} a PDF with broken data of the engine`, async ({
    page,
  }, testInfo) => {
    const broken = await pdfWith((add) => {
      add(note("Notiz davor", 760, DATES));
      add(note("Kaputte Notiz", 680, { ...DATES, OMetadata: PDFString.of("{kaputt") }));
      add(note("Notiz danach", 600, DATES));
    });
    const first = how === "opening" ? broken : await pdfWith((add) => add(note("Schon da", 760, DATES)));
    const { problems, fileId } = await openForeign(page, testInfo, first);
    if (how === "appending") {
      const path = testInfo.outputPath("kaputt.pdf");
      await writeFile(path, broken);
      await page.getByTestId("append-pdf-input").setInputFiles(path);
      await expect(page.getByTestId("pdf-position")).toHaveText(/von 2$/);
    }
    await expect(cards(page).filter({ hasText: "Notiz danach" })).toHaveCount(1);
    await addNote(page, "Neue Notiz");
    await save(page);
    const pdf = await PDFDocument.load(await storedDocx(page, fileId));
    const annots = pdf.getPages().flatMap(({ node }) => node.Annots()?.asArray() ?? []);
    const texts = annots.map((ref) =>
      (
        pdf.context.lookup(ref, PDFDict).lookup(PDFName.of("Contents")) as PDFString | undefined
      )?.decodeText(),
    );
    expect(texts).toEqual(
      expect.arrayContaining(["Notiz davor", "Kaputte Notiz", "Notiz danach", "Neue Notiz"]),
    );
    expect(problems()).toEqual([]);
  });
