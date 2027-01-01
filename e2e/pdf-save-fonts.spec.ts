import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFString } from "pdf-lib";
import { collectErrors, openAs, openDocument, openFileId, openOwnFolder, storedDocx, upload } from "./app";
import { copyElsewhere, pdfTool } from "./clipboard";
import { type Field, fieldState, openField } from "./pdf-page";
import { test } from "./test";

/**
 * Speichern, während die Schrift für eben Getipptes oder Eingefügtes noch lädt (#655): Die Engine trägt den Text
 * erst danach ein, und bis dahin war das Feld schon verlassen.
 */
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const formular = join(import.meta.dirname, "../test-files/formular.pdf");
const NAME: Field = { name: "name", at: [240, 716] };

const openFormular = async (page: Page, testInfo: TestInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", collectErrors(page));
};

/** Schriften kommen erst nach anderthalb Sekunden; danach wartet `enter`, bis eine angefordert ist. */
const enterWithSlowFont = async (page: Page, enter: (page: Page) => Promise<void>) => {
  await page.route(/fonts/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.continue();
  });
  const font = page.waitForRequest(/fonts/);
  await enter(page);
  await font;
};

const status = (page: Page) => page.getByTestId("editor-status");
/** Speichert und wartet auf die neue Version, nicht auf ein „Gespeichert“ von vorher. */
const saved = async (page: Page, start: () => Promise<void>) => {
  const stored = page.waitForResponse(
    (response) => response.request().method() === "PUT" && response.url().endsWith("/content"),
  );
  await start();
  expect((await stored).ok()).toBe(true);
  await expect(status(page)).toHaveText("Gespeichert");
};
const withKeys = (page: Page) => page.keyboard.press("Control+s");
const withButton = (page: Page) => page.getByRole("button", { name: "Speichern", exact: true }).click();

const storedPdf = async (page: Page) => PDFDocument.load(await storedDocx(page, openFileId(page)));
const storedName = async (page: Page) => (await storedPdf(page)).getForm().getTextField(NAME.name).getText();
const storedTextBoxes = async (page: Page) => {
  const pdf = await storedPdf(page);
  return pdf
    .getPage(0)
    .node.lookup(PDFName.of("Annots"), PDFArray)
    .asArray()
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) === PDFName.of("FreeText"))
    .map((dict) => (dict.lookup(PDFName.of("Contents")) as PDFString | undefined)?.decodeText());
};

const paste = async (page: Page) => page.keyboard.press("Control+v");
const type = async (page: Page) => page.keyboard.insertText("日本");
for (const [name, enter, save] of [
  ["pasted, saved with Ctrl+S", paste, withKeys],
  ["pasted, saved with the button", paste, withButton],
  ["typed, saved with Ctrl+S", type, withKeys],
] as const)
  test(`text in a form field reaches the file although its font still loads: ${name}`, async ({
    page,
  }, testInfo) => {
    await openFormular(page, testInfo);
    await copyElsewhere(page, "日本");
    await openField(page, NAME);
    await enterWithSlowFont(page, enter);
    await saved(page, () => save(page));
    expect(await storedName(page)).toBe("日本");
    expect((await fieldState(page, NAME.name)).text).toBe("日本");
  });

test("pasted text in a text box reaches the file although its font still loads", async ({
  page,
}, testInfo) => {
  await openFormular(page, testInfo);
  await copyElsewhere(page, "日本");
  await pdfTool(page, "Textfeld").click();
  await page.keyboard.type("Ort ", { delay: 60 });
  await enterWithSlowFont(page, paste);
  await saved(page, () => withKeys(page));
  expect(await storedTextBoxes(page)).toEqual(["Ort 日本"]);
});

test("with two people, text whose font still loads reaches the file and the other person", async ({
  page,
  browser,
}, testInfo) => {
  await openFormular(page, testInfo);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await copyElsewhere(page, "日本");
  await openField(page, NAME);
  await enterWithSlowFont(page, paste);
  await saved(page, () => withKeys(page));
  expect(await storedName(page)).toBe("日本");
  await expect.poll(async () => (await fieldState(ben.page, NAME.name)).text).toBe("日本");
});

test("with two people, pasted text in a text box reaches the file although its font still loads", async ({
  page,
  browser,
}, testInfo) => {
  await openFormular(page, testInfo);
  await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await copyElsewhere(page, "日本");
  await pdfTool(page, "Textfeld").click();
  await page.keyboard.type("Ort ", { delay: 250 });
  await expect.poll(async () => (await fieldState(page, "")).waiting).toBe(false);
  await enterWithSlowFont(page, paste);
  await saved(page, () => withKeys(page));
  expect(await storedTextBoxes(page)).toEqual(["Ort 日本"]);
});

test("a font that does not load neither keeps the text out of the file nor the save from ending", async ({
  page,
}, testInfo) => {
  await openFormular(page, testInfo);
  await copyElsewhere(page, "日本");
  await openField(page, NAME);
  await page.route(/fonts/, (route) => route.abort());
  const font = page.waitForRequest(/fonts/);
  await paste(page);
  await font;
  await saved(page, () => withKeys(page));
  expect(await storedName(page)).toBe("日本");
});

for (const [how, savesFirst] of [
  ["", true],
  [" without saving first", false],
] as const)
  test(`whoever leaves${how} while a font hangs keeps what the field already held`, async ({
    page,
  }, testInfo) => {
    await openFormular(page, testInfo);
    const fileId = openFileId(page);
    await openField(page, NAME);
    await page.keyboard.type("Ort ", { delay: 60 });
    // Diese Schriften kommen nie.
    await page.route(/fonts/, () => {});
    const font = page.waitForRequest(/fonts/);
    await type(page);
    await font;
    if (savesFirst) await withKeys(page);
    await page.getByRole("button", { name: "Zurück", exact: true }).click();
    // Ohne Rückfrage: Die käme nach zehn Sekunden, das Speichern wartet nur noch fünf.
    const question = page.getByRole("alertdialog").or(page.getByRole("dialog"));
    const outcome = await Promise.race([
      question.waitFor({ timeout: 40_000 }).then(
        () => "asked",
        () => "no question",
      ),
      page.waitForURL((url) => !url.pathname.includes("/edit/"), { timeout: 40_000 }).then(() => "left"),
    ]);
    expect(outcome).toBe("left");
    await expect
      .poll(async () =>
        (await PDFDocument.load(await storedDocx(page, fileId))).getForm().getTextField(NAME.name).getText(),
      )
      .toBe("Ort ");
  });

test("text pasted while the page is still being drawn reaches the file although its font still loads", async ({
  page,
}, testInfo) => {
  await openFormular(page, testInfo);
  await copyElsewhere(page, "日本");
  await openField(page, NAME);
  await page.route(/fonts/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.continue();
  });
  await page.keyboard.type("O");
  await paste(page);
  await saved(page, () => withKeys(page));
  expect(await storedName(page)).toBe("O日本");
});
