import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFPage, type PDFRef, PDFString } from "pdf-lib";
import { collectErrors, openDocument, openFileId, openOwnFolder, save, storedDocx, upload } from "./app";

/**
 * Notizen, die jemand in einem anderen Programm erledigt hat (#518). Der Status steht dort in einer
 * eigenen Textanmerkung, die auf die Notiz verweist (ISO 32000-1, 12.5.6.3, Tabelle 171).
 */

const day = (number: number) => PDFString.of(`D:202601${String(number).padStart(2, "0")}120000Z`);

const annotate = (pdf: PDFDocument, page: PDFPage, fields: Record<string, unknown>): PDFRef => {
  const ref = pdf.context.register(pdf.context.obj({ Type: "Annot", Subtype: "Text", ...fields } as never));
  page.node.addAnnot(ref);
  return ref;
};

/** Hängt an die Notiz oder den vorigen Status einen weiteren an, wie Acrobat: unsichtbar und mit Person. */
const setState = (pdf: PDFDocument, page: PDFPage, on: PDFRef, state: string, date: number, by = "Berta") =>
  annotate(pdf, page, {
    Rect: [400, 700, 420, 720],
    F: 30,
    T: PDFString.of(by),
    Contents: PDFString.of(`${state} set by ${by}`),
    M: day(date),
    CreationDate: day(date),
    IRT: on,
    StateModel: PDFString.of("Review"),
    State: PDFString.of(state),
  });

const comments = (page: Page) => page.getByRole("complementary");
const card = (page: Page, text: string) => comments(page).getByRole("article").filter({ hasText: text });

/** Baut ein PDF mit einer Seite, öffnet es und zeigt seine Kommentare. */
const openPdf = async (
  page: Page,
  testInfo: TestInfo,
  build: (note: (text: string) => PDFRef, pdf: PDFDocument, onPage: PDFPage) => void,
) => {
  const pdf = await PDFDocument.create();
  const onPage = pdf.addPage([595, 842]);
  let y = 780;
  const note = (text: string) => {
    y -= 40;
    const Rect = [400, y, 420, y + 20];
    const T = PDFString.of("Carl");
    return annotate(pdf, onPage, {
      Rect,
      F: 28,
      T,
      Contents: PDFString.of(text),
      M: day(1),
      CreationDate: day(1),
    });
  };
  build(note, pdf, onPage);
  await openOwnFolder(page, testInfo);
  const folder = page.url();
  const engineErrors = await openBytes(page, testInfo, await pdf.save(), "fremd.pdf");
  return { engineErrors, folder };
};

const openBytes = async (page: Page, testInfo: TestInfo, bytes: Uint8Array, name: string) => {
  const errors = collectErrors(page);
  const path = testInfo.outputPath(name);
  await writeFile(path, bytes);
  await upload(page, path, name);
  await openDocument(page, name, errors);
  await page.getByRole("button", { name: "Kommentare", exact: true }).click();
  return () => errors.filter((line) => line.includes("[engine]"));
};

/** Die Statusanmerkungen der gespeicherten Datei: der Status und worauf er sich bezieht. */
const storedStates = (pdf: PDFDocument) =>
  (pdf.getPage(0).node.lookup(PDFName.of("Annots"), PDFArray).asArray() as PDFRef[])
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.has(PDFName.of("IRT")) && dict.has(PDFName.of("State")))
    .map((dict) => (dict.lookup(PDFName.of("State")) as PDFString).decodeText());

const stored = async (page: Page) => PDFDocument.load(await storedDocx(page, openFileId(page)));

test("shows the latest state another program has set on a note", async ({ page }, testInfo) => {
  const { engineErrors } = await openPdf(page, testInfo, (note, pdf, onPage) => {
    for (const state of ["Completed", "Accepted", "Rejected", "Cancelled", "None"])
      setState(pdf, onPage, note(`Notiz ${state}`), state, 2);

    // Der spätere Status steht in der Datei zuerst.
    const twice = note("Doch offen");
    setState(pdf, onPage, twice, "None", 3);
    setState(pdf, onPage, twice, "Completed", 2);

    const chain = note("Doch erledigt");
    setState(pdf, onPage, setState(pdf, onPage, chain, "Rejected", 2), "Completed", 3);

    const byTwo = note("Von zweien");
    setState(pdf, onPage, byTwo, "Rejected", 2, "Berta");
    setState(pdf, onPage, byTwo, "Accepted", 3, "Dora");

    const answered = note("Mit Antwort");
    const answer = annotate(pdf, onPage, {
      Rect: [400, 400, 420, 420],
      F: 28,
      Contents: PDFString.of("Nur die Antwort"),
      M: day(2),
      CreationDate: day(2),
      IRT: answered,
    });
    setState(pdf, onPage, answer, "Completed", 3);
  });
  const resolved = comments(page).locator('article[data-resolved="true"]');
  await expect(comments(page).getByRole("article")).toHaveCount(9);
  await expect(resolved).toContainText(["Notiz Completed", "Notiz Accepted", "Doch erledigt", "Von zweien"]);
  expect(engineErrors()).toEqual([]);
});

test("a note reopened here stays open, until another program resolves it again", async ({
  page,
}, testInfo) => {
  const { engineErrors, folder } = await openPdf(page, testInfo, (note, pdf, onPage) => {
    setState(pdf, onPage, note("Erledigt in Acrobat"), "Completed", 2);
    setState(pdf, onPage, note("Abgelehnt in Acrobat"), "Rejected", 2);
  });
  const [completed, rejected] = [card(page, "Erledigt in Acrobat"), card(page, "Abgelehnt in Acrobat")];
  await completed.getByRole("button", { name: "Wieder öffnen", exact: true }).click();
  await rejected.getByRole("button", { name: "Als erledigt markieren", exact: true }).click();
  await expect(completed).toHaveAttribute("data-resolved", "false");
  await expect(rejected).toHaveAttribute("data-resolved", "true");
  await save(page);

  const pdf = await stored(page);
  expect(storedStates(pdf)).toEqual(["Completed", "Rejected"]);
  await page.goto(folder);
  await openBytes(page, testInfo, await pdf.save(), "gespeichert.pdf");
  await expect(completed).toHaveAttribute("data-resolved", "false");
  await expect(rejected).toHaveAttribute("data-resolved", "true");

  const onPage = pdf.getPage(0);
  const notes = onPage.node.lookup(PDFName.of("Annots"), PDFArray).asArray() as PDFRef[];
  const noteWith = (text: string) =>
    notes.find((ref) => {
      const dict = pdf.context.lookup(ref, PDFDict);
      return (dict.lookup(PDFName.of("Contents")) as PDFString | undefined)?.decodeText() === text;
    }) as PDFRef;
  setState(pdf, onPage, noteWith("Erledigt in Acrobat"), "Completed", 3);
  setState(pdf, onPage, noteWith("Abgelehnt in Acrobat"), "Cancelled", 3);
  await page.goto(folder);
  await openBytes(page, testInfo, await pdf.save(), "nochmal.pdf");
  await expect(completed).toHaveAttribute("data-resolved", "true");
  await expect(rejected).toHaveAttribute("data-resolved", "false");
  expect(engineErrors()).toEqual([]);
});
