import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  collectErrors,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { click, clickMark, type Field, fieldState, openField, pagePoint, typeIntoField } from "./pdf-page";
import { test } from "./test";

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

/** Die Felder in formular.pdf (test-files/make.ts), in PDF-Punkten. */
const NAME: Field = { name: "name", at: [240, 716] };
/** Ein Punkt auf der ersten Zeile, die openMarked markiert. */
const FIRST_LINE = [150, 766] as const;

/** Markiert die letzten Zeichen im offenen Feld. */
const markLast = async (page: Page, { name }: Field, text: string) => {
  for (const _ of text) await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(async () => (await fieldState(page, name)).selected.trim()).toBe(text);
};

/** „Anna Berger“ steht im Feld, „Berger“ ist markiert. */
const markInField = async (page: Page, field: Field) => {
  await openField(page, field);
  await typeIntoField(page, field.name, "Anna Berger");
  await markLast(page, field, "Berger");
};

/**
 * Tippt hinter das, was schon im Feld steht. Beim Kopieren im `copy`-Ereignis gibt die Engine den Fokus
 * für einen Augenblick ab (common/clipboard_base.js CommonDiv_End); so schnell tippt nur ein Test.
 */
const typeAtEnd = async (page: Page, { name }: Field, before: string, text: string) => {
  await expect.poll(() => fieldState(page, name)).toMatchObject({ focused: true, waiting: false });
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

test("Strg+X cuts the text marked in a form field, and Strg+Z brings it back", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await markInField(page, NAME);
  await page.keyboard.press("Control+x");
  await expect.poll(() => clipboard(page)).toBe("Berger");
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await fieldState(page, "name")).text).toBe("Anna Berger");
  await typeAtEnd(page, NAME, "Anna Berger", "!");
  await save(page);
  expect(await storedName(page)).toBe("Anna Berger!");

  await openField(page, NAME);
  await page.keyboard.press("End");
  await markLast(page, NAME, "Berger!");
  await page.keyboard.press("Control+x");
  await expect.poll(() => clipboard(page)).toBe("Berger!");
  await save(page);
  expect(await storedName(page)).toBe("Anna ");
});

test("Strg+C copies from a field entered with the Tab key", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await click(page, NAME.at);
  await page.keyboard.press("Tab");
  await typeIntoField(page, "ort", "Hamburg");
  for (const _ of "burg") await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Control+c");
  await expect.poll(() => clipboard(page)).toBe("burg");
});

/** Ein Formular mit einem Kombifeld zum Tippen, einem Kennwortfeld und einem mehrzeiligen Feld. */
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
  const lines = form.createTextField("zeilen");
  lines.enableMultiline();
  lines.setText("eins\nzwei");
  lines.addToPage(sheet, { x: 150, y: 480, width: 250, height: 80 });
  await writeFile(path, await pdf.save());
};

const SECRET: Field = { name: "kennwort", at: [260, 615] };
const CITY: Field = { name: "stadt", at: [260, 715] };
const LINES: Field = { name: "zeilen", at: [260, 540] };

const openFields = async (page: Page, testInfo: TestInfo) => {
  const path = testInfo.outputPath("felder.pdf");
  await writeFields(path);
  await openOwnFolder(page, testInfo);
  await openPdf(page, path, "felder.pdf");
};

test("Strg+C and Strg+X work in a combo box, and never take from a password field", async ({
  page,
}, testInfo) => {
  await openFields(page, testInfo);
  await markInField(page, SECRET);
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+x");
  await typeAtEnd(page, SECRET, "Anna Berger", "!");
  expect(await clipboard(page)).toBe("vorher");

  await markInField(page, CITY);
  await page.keyboard.press("Control+c");
  await expect.poll(() => clipboard(page)).toBe("Berger");
  await typeAtEnd(page, CITY, "Anna Berger", " Test");
  await markLast(page, CITY, "Test");
  await page.keyboard.press("Control+x");
  await expect.poll(() => clipboard(page)).toBe("Test");
  await save(page);
  const form = await storedForm(page);
  expect(form.getDropdown("stadt").getSelected()).toEqual(["Anna Berger "]);
  expect(form.getTextField("kennwort").getText()).toBe("Anna Berger!");
});

test("Strg+C takes exactly the marked text, line by line", async ({ page }, testInfo) => {
  await openFields(page, testInfo);
  await openField(page, CITY);
  await typeIntoField(page, CITY.name, "Hamburg");
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.press("Control+c");
  await expect.poll(() => clipboard(page)).toBe("Hamburg");

  await openField(page, LINES);
  await page.keyboard.press("Control+a");
  await expect.poll(async () => (await fieldState(page, LINES.name)).selected).toContain("eins\rzwei");
  await page.keyboard.press("Control+c");
  await expect.poll(() => clipboard(page)).toBe("eins\nzwei");
});

const cutFromMenu = async (page: Page) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Bearbeiten", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Ausschneiden/ }).click();
};

test("cut in the menu keeps in the clipboard what it takes from a form field", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await markInField(page, NAME);
  await cutFromMenu(page);
  await expect.poll(() => clipboard(page)).toBe("Berger");
  await expect.poll(async () => (await fieldState(page, "name")).text).toBe("Anna ");
  await typeAtEnd(page, NAME, "Anna ", "Test");
  await save(page);
  expect(await storedName(page)).toBe("Anna Test");
});

test("cut in the menu takes nothing out of a password field", async ({ page }, testInfo) => {
  await openFields(page, testInfo);
  await openField(page, SECRET);
  await typeIntoField(page, SECRET.name, "geheim");
  for (const _ of "heim") await page.keyboard.press("Shift+ArrowLeft");
  await cutFromMenu(page);
  await typeAtEnd(page, SECRET, "geheim", "!");
  expect(await clipboard(page)).toBe("vorher");
  await save(page);
  expect((await storedForm(page)).getTextField(SECRET.name).getText()).toBe("geheim!");
});

test("copying in a field while someone else fills in another keeps both", async ({
  page,
  browser,
}, testInfo) => {
  await openFormular(page, testInfo);
  const { page: other } = await openAs(browser, page.url(), testInfo);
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

test("Strg+C copies text marked from a highlight on, right after opening", async ({ page }, testInfo) => {
  await openMarked(page, testInfo, "Text hervorheben");
  // Der erste Klick trifft die Hervorhebung sicher; der zweite Zug beginnt am selben Punkt.
  await clickMark(page, FIRST_LINE);
  const from = await pagePoint(page, ...FIRST_LINE);
  const to = await pagePoint(page, 230, 766);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.press("Control+c");
  await expect.poll(() => clipboard(page)).toContain("ormular");
});

const writeNote = async (page: Page, text: string) => {
  await tool(page, "Notiz").click();
  await page.getByLabel("Notiz zur Seite").fill(text);
  await page.getByRole("complementary").getByRole("button", { name: "Kommentieren", exact: true }).click();
  await expect(page.getByRole("article").getByText(text)).toBeVisible();
};

const noteAfter = async (page: Page, key: "c" | "x") => {
  const fileId = openFileId(page);
  await clickMark(page, FIRST_LINE);
  await page.keyboard.press(`Control+${key}`);
  await writeNote(page, "Danach");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect.poll(() => storedNotes(page, fileId)).toContain("Danach");
};

for (const [marker, key] of [
  ["Text hervorheben", "c"],
  ["Text hervorheben", "x"],
  ["Text unterstreichen", "c"],
  ["Text durchstreichen", "c"],
] as const) {
  test(`a note written after Strg+${key.toUpperCase()} on a mark is saved: ${marker}`, async ({
    page,
  }, testInfo) => {
    await openMarked(page, testInfo, marker);
    await noteAfter(page, key);
  });
}

/**
 * Kennt ein Browser das Recht `clipboard-write` nicht beim Namen, wie Firefox und Safari, kopiert die
 * Engine im `copy`-Ereignis statt mit der Clipboard-API (common/clipboard_base.js Check_Copy_New,
 * _private_oncopy, _private_oncut). Hier in Chromium nachgestellt.
 */
test.describe("where the engine copies in the copy event", () => {
  test.beforeEach(({ page }) =>
    page.addInitScript(() => {
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (permission) =>
        (permission.name as string) === "clipboard-write"
          ? Promise.reject(new TypeError("clipboard-write"))
          : query(permission);
    }),
  );

  test("a note written after Strg+C on a mark is saved", async ({ page }, testInfo) => {
    await openMarked(page, testInfo, "Text hervorheben");
    await noteAfter(page, "c");
  });

  test("a note written after Strg+C on an area to black out is saved", async ({ page }, testInfo) => {
    await openFormular(page, testInfo);
    await tool(page, "Schwärzen").click();
    const from = await pagePoint(page, 66, 780);
    const to = await pagePoint(page, 240, 754);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await tool(page, "Auswählen").click();
    await noteAfter(page, "c");
  });

  test("Strg+X cuts from a field, but takes nothing out of a password field", async ({ page }, testInfo) => {
    await openFields(page, testInfo);
    await markInField(page, CITY);
    await page.keyboard.press("Control+x");
    await expect.poll(() => clipboard(page)).toBe("Berger");
    await expect.poll(async () => (await fieldState(page, CITY.name)).text).toBe("Anna ");

    await markInField(page, SECRET);
    await page.keyboard.press("Control+x");
    await typeAtEnd(page, SECRET, "Anna Berger", "!");
    expect(await clipboard(page)).not.toContain("Anna");
  });
});

test("a note written after copying a mark reaches the other person and can be undone", async ({
  page,
  browser,
}, testInfo) => {
  await openMarked(page, testInfo, "Text hervorheben");
  const { page: other } = await openAs(browser, page.url(), testInfo);
  await other.getByRole("button", { name: "Kommentare", exact: true }).click();
  await page.bringToFront();
  await clickMark(page, FIRST_LINE);
  await page.keyboard.press("Control+c");
  await writeNote(page, "Danach");
  await expect(other.getByRole("article").getByText("Danach")).toBeVisible();
  await tool(page, "Rückgängig").click();
  await expect(other.getByRole("article").getByText("Danach")).toHaveCount(0);
  await other.context().close();
});
