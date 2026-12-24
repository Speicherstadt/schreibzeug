import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  signIn,
  storedDocx,
  upload,
} from "./app";
import { fieldState, pagePoint, typeIntoField } from "./pdf-page";

/**
 * Kopieren und Ausschneiden im PDF (packages/editor-core/src/pdf-copy.ts, #406 und #426). Greift der
 * Eingriff nach einem Update der Engine nicht mehr, werden diese Tests rot.
 */
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

const tool = (page: Page, name: string) =>
  page.getByRole("toolbar", { name: "PDF-Werkzeuge" }).getByRole("button", { name, exact: true });

const openPdf = async (page: Page, path: string, name: string) => {
  await upload(page, path, name);
  await openDocument(page, name, collectErrors(page));
  await expect(page.getByTestId("pdf-position")).toHaveText(/^Seite 1 von/);
  await page.evaluate(() => navigator.clipboard.writeText("vorher"));
};

const openFormular = async (page: Page, testInfo: TestInfo) => {
  await openOwnFolder(page, testInfo);
  await openPdf(page, formular, "formular.pdf");
};

const openAs = async (browser: Browser, url: string, testInfo: TestInfo): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, credentialsFor(testInfo));
  await page.goto(url);
  await expectEditorReady(page, collectErrors(page));
  return page;
};

const click = async (page: Page, [x, y]: readonly [number, number]) => {
  const at = await pagePoint(page, x, y);
  await page.mouse.click(at.x, at.y);
};

type Field = { name: string; at: readonly [number, number] };

/** Die Felder in formular.pdf (test-files/make.ts), in PDF-Punkten. */
const NAME: Field = { name: "name", at: [240, 716] };

/** Markiert die letzten Zeichen im offenen Feld. */
const markLast = async (page: Page, { name }: Field, text: string) => {
  for (const _ of text) await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(async () => (await fieldState(page, name)).selected.trim()).toBe(text);
};

/** „Anna Berger“ steht im Feld, „Berger“ ist markiert. */
const markInField = async (page: Page, field: Field) => {
  await click(page, field.at);
  await typeIntoField(page, field.name, "Anna Berger");
  await markLast(page, field, "Berger");
};

/** Tippt hinter das, was schon im Feld steht. */
const typeAtEnd = async (page: Page, { name }: Field, before: string, text: string) => {
  await page.keyboard.press("End");
  await typeIntoField(page, name, text, before);
};

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

const storedForm = async (page: Page) =>
  (await PDFDocument.load(await storedDocx(page, openFileId(page)))).getForm();
const storedName = async (page: Page) => (await storedForm(page)).getTextField("name").getText();

const storedNotes = async (page: Page, fileId: string) => {
  const pdf = await PDFDocument.load(await storedDocx(page, fileId));
  const annots = pdf.getPage(0).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [];
  return annots
    .map((ref) => pdf.context.lookup(ref, PDFDict).lookup(PDFName.of("Contents")))
    .flatMap((contents) => (contents instanceof PDFString ? [contents.decodeText()] : []));
};

test("Strg+C copies the text marked in a form field, and typing goes on", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await markInField(page, NAME);
  await page.keyboard.press("Control+c");
  await expect.poll(() => clipboard(page)).toBe("Berger");
  await typeAtEnd(page, NAME, "Anna Berger", " Test");
  await save(page);
  expect(await storedName(page)).toBe("Anna Berger Test");
});

test("Strg+X cuts the text marked in a form field, and undo brings it back", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await markInField(page, NAME);
  await page.keyboard.press("Control+x");
  await expect.poll(() => clipboard(page)).toBe("Berger");
  // Der Knopf: Strg+Z nimmt im PDF noch nichts zurück (#221).
  await tool(page, "Rückgängig").click();
  await expect.poll(async () => (await fieldState(page, "name")).text).toBe("Anna Berger");
  await typeAtEnd(page, NAME, "Anna Berger", "!");
  await save(page);
  expect(await storedName(page)).toBe("Anna Berger!");

  await click(page, NAME.at);
  await page.keyboard.press("End");
  await markLast(page, NAME, "Berger!");
  await page.keyboard.press("Control+x");
  await expect.poll(() => clipboard(page)).toBe("Berger!");
  await save(page);
  expect(await storedName(page)).toBe("Anna ");
});

/** Ein Formular mit einem Kombifeld zum Tippen und einem Kennwortfeld. */
const writeFields = async (path: string) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const form = pdf.getForm();
  const city = form.createDropdown("stadt");
  city.addOptions(["Hamburg", "Bremen"]);
  city.enableEditing();
  city.addToPage(sheet, { x: 150, y: 700, width: 250, height: 30 });
  const secret = form.createTextField("kennwort");
  secret.enablePassword();
  secret.addToPage(sheet, { x: 150, y: 600, width: 250, height: 30 });
  await writeFile(path, await pdf.save());
};

test("Strg+C copies from a combo box, and never from a password field", async ({ page }, testInfo) => {
  const path = testInfo.outputPath("felder.pdf");
  await writeFields(path);
  await openOwnFolder(page, testInfo);
  await openPdf(page, path, "felder.pdf");

  const secret: Field = { name: "kennwort", at: [260, 615] };
  await markInField(page, secret);
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+x");
  await typeAtEnd(page, secret, "Anna Berger", "!");
  expect(await clipboard(page)).toBe("vorher");

  const city: Field = { name: "stadt", at: [260, 715] };
  await markInField(page, city);
  await page.keyboard.press("Control+c");
  await expect.poll(() => clipboard(page)).toBe("Berger");
  await typeAtEnd(page, city, "Anna Berger", " Test");
  await save(page);
  const form = await storedForm(page);
  expect(form.getDropdown("stadt").getSelected()).toEqual(["Anna Berger Test"]);
  expect(form.getTextField("kennwort").getText()).toBe("Anna Berger!");
});

test("copying in a field while someone else fills in another keeps both", async ({
  page,
  browser,
}, testInfo) => {
  await openFormular(page, testInfo);
  const other = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await markInField(page, NAME);

  await other.bringToFront();
  await click(other, NAME.at);
  await other.keyboard.press("Tab");
  await typeIntoField(other, "ort", "Hamburg");
  await other.keyboard.press("Tab");

  await page.bringToFront();
  await page.keyboard.press("Control+c");
  await expect.poll(() => clipboard(page)).toBe("Berger");
  await typeAtEnd(page, NAME, "Anna Berger", " Test");
  await page.keyboard.press("Tab");
  await expect
    .poll(async () => {
      await save(page);
      const form = await storedForm(page);
      return [form.getTextField("name").getText(), form.getTextField("ort").getText()];
    })
    .toEqual(["Anna Berger Test", "Hamburg"]);
  await other.context().close();
});

test("Strg+C in a text box on the page still copies its text", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await tool(page, "Textfeld").click();
  await page.keyboard.type("Anna Berger", { delay: 30 });
  for (const _ of "Berger") await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Control+c");
  await expect.poll(() => clipboard(page)).toBe("Berger");
});

test("Strg+C in the page list copies the page, though a field is still open", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await markInField(page, NAME);
  // Die erste Seite in der Vorschau links (180 px breit, siehe pdf-page.ts).
  await page.getByTestId("engine-frame").click({ position: { x: 90, y: 100 } });
  await page.keyboard.press("Control+c");
  // Seiten legt die Engine als HTML ab, nicht als Text (pdf/api.js asc_CheckCopy).
  const types = () =>
    page.evaluate(async () => (await navigator.clipboard.read()).flatMap((item) => [...item.types]));
  await expect.poll(types).toEqual(["text/html"]);
});

/** Eine Datei, in der die erste Zeile markiert ist, frisch geöffnet und sonst unverändert. */
const openMarked = async (page: Page, testInfo: TestInfo, marker: string) => {
  await openFormular(page, testInfo);
  await tool(page, marker).click();
  const from = await pagePoint(page, 70, 766);
  const to = await pagePoint(page, 230, 766);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await save(page);
  const marked = testInfo.outputPath("markiert.pdf");
  await writeFile(marked, await storedDocx(page, openFileId(page)));
  await page.getByRole("button", { name: "Zurück" }).click();
  await openPdf(page, marked, "markiert.pdf");
};

const writeNote = async (page: Page, text: string) => {
  await tool(page, "Notiz").click();
  await page.getByLabel("Notiz zur Seite").fill(text);
  await page.getByRole("complementary").getByRole("button", { name: "Kommentieren", exact: true }).click();
  await expect(page.getByRole("article").getByText(text)).toBeVisible();
};

for (const marker of ["Text hervorheben", "Text unterstreichen", "Text durchstreichen"]) {
  test(`a note written after copying a mark is saved: ${marker}`, async ({ page }, testInfo) => {
    await openMarked(page, testInfo, marker);
    const fileId = openFileId(page);
    for (const key of ["c", "x"]) {
      await click(page, [150, 766]);
      await page.keyboard.press(`Control+${key}`);
      await writeNote(page, `Nach Strg+${key}`);
      await page.getByRole("button", { name: "Speichern", exact: true }).click();
      await expect.poll(() => storedNotes(page, fileId)).toContain(`Nach Strg+${key}`);
    }
  });
}

test("a note written after copying a mark reaches the other person and can be undone", async ({
  page,
  browser,
}, testInfo) => {
  await openMarked(page, testInfo, "Text hervorheben");
  const other = await openAs(browser, page.url(), testInfo);
  await other.getByRole("button", { name: "Kommentare", exact: true }).click();
  await page.bringToFront();
  await click(page, [150, 766]);
  await page.keyboard.press("Control+c");
  await writeNote(page, "Danach");
  await expect(other.getByRole("article").getByText("Danach")).toBeVisible();
  await tool(page, "Rückgängig").click();
  await expect(other.getByRole("article").getByText("Danach")).toHaveCount(0);
  await other.context().close();
});
