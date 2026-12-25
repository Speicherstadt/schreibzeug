import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { collectErrors, openDocument, openFileId, openOwnFolder, storedDocx, upload } from "./app";
import { pagePoint } from "./pdf-page";

/** Speichern lässt einen in dem Formularfeld, in dem man ist (#586, WCAG 2.2, 2.4.3). */

/** Ein Formular mit fünf Feldern untereinander; Tab geht sie in dieser Reihenfolge durch. */
const openForm = async (page: Page, testInfo: TestInfo) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  pdf.addPage([595, 842]);
  const form = pdf.getForm();
  const place = (row: number) => ({ x: 72, y: 700 - row * 50, width: 220, height: 26 });
  form.createTextField("name").addToPage(sheet, place(0));
  const fixed = form.createDropdown("anrede");
  fixed.addOptions(["Frau", "Herr"]);
  fixed.select("Frau");
  fixed.addToPage(sheet, place(1));
  form.createCheckBox("einverstanden").addToPage(sheet, { ...place(2), width: 26 });
  form.createTextField("ort").addToPage(sheet, place(3));
  const path = testInfo.outputPath("formular.pdf");
  await writeFile(path, await pdf.save());

  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const first = await pagePoint(page, 110, 713);
  await page.mouse.click(first.x, first.y);
  await expect.poll(() => field(page)).toEqual(["name", ""]);
  return () => errors.filter((line) => line.includes("[engine]"));
};

type EngineWindow = {
  Asc: {
    editor: {
      getPDFDoc(): { activeForm: { GetFullName(): string; GetValue(): string | undefined } | null };
      getDocumentRenderer(): { scrollY: number };
    };
  };
};

/** Das Feld, in dem man gerade ist, und was darin steht. */
const field = (page: Page) =>
  page.getByTestId("engine-frame").evaluate((element: HTMLIFrameElement) => {
    const { activeForm } = (element.contentWindow as unknown as EngineWindow).Asc.editor.getPDFDoc();
    return activeForm && [activeForm.GetFullName(), activeForm.GetValue() ?? ""];
  });

const scrolled = (page: Page) =>
  page
    .getByTestId("engine-frame")
    .evaluate(
      (element: HTMLIFrameElement) =>
        (element.contentWindow as unknown as EngineWindow).Asc.editor.getDocumentRenderer().scrollY,
    );

const saved = (page: Page) => expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");
const saveWithKeys = async (page: Page) => {
  await page.keyboard.press("Control+s");
  await saved(page);
};

test("after Ctrl+S one goes on typing at the same place", async ({ page }, testInfo) => {
  const engineErrors = await openForm(page, testInfo);
  await page.keyboard.type("Hallo", { delay: 30 });
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await saveWithKeys(page);
  await expect.poll(() => field(page)).toEqual(["name", "Hallo"]);
  await page.keyboard.type("XY", { delay: 30 });
  await expect.poll(() => field(page)).toEqual(["name", "HalXYlo"]);
  await page.keyboard.press("Tab");
  await expect.poll(() => field(page)).toEqual(["anrede", "Frau"]);
  await saveWithKeys(page);
  await expect.poll(() => field(page)).toEqual(["anrede", "Frau"]);

  const form = (await PDFDocument.load(await storedDocx(page, openFileId(page)))).getForm();
  expect(form.getTextField("name").getText()).toBe("HalXYlo");
  expect(engineErrors()).toEqual([]);
});

test("saving on its own keeps one's place in the form", async ({ page }, testInfo) => {
  const engineErrors = await openForm(page, testInfo);
  await page.keyboard.type("Hallo", { delay: 30 });
  for (const name of ["anrede", "einverstanden"]) {
    await page.keyboard.press("Tab");
    await expect.poll(async () => (await field(page))?.[0]).toBe(name);
  }
  await saved(page);
  await expect.poll(async () => (await field(page))?.[0]).toBe("einverstanden");
  await page.keyboard.press("Tab");
  await expect.poll(() => field(page)).toEqual(["ort", ""]);
  expect(engineErrors()).toEqual([]);
});

test("saving neither scrolls back to the field nor returns to one that was left", async ({
  page,
}, testInfo) => {
  const engineErrors = await openForm(page, testInfo);
  await page.keyboard.type("Hallo", { delay: 30 });
  const beside = await pagePoint(page, 500, 600);
  await page.mouse.move(beside.x, beside.y);
  // Je Raste blättert die Engine ein kleines Stück, egal wie weit.
  for (let notch = 0; notch < 20; notch++) await page.mouse.wheel(0, 100);
  await expect.poll(() => scrolled(page)).toBeGreaterThan(600);
  const before = await scrolled(page);
  await saveWithKeys(page);
  await expect.poll(() => field(page)).toEqual(["name", "Hallo"]);
  expect(await scrolled(page)).toBe(before);

  for (let notch = 0; notch < 25; notch++) await page.mouse.wheel(0, -100);
  await expect.poll(() => scrolled(page)).toBe(0);
  await page.keyboard.type("!");
  await page.mouse.click(beside.x, beside.y);
  await expect.poll(() => field(page)).toBeNull();
  await saveWithKeys(page);
  expect(await field(page)).toBeNull();
  expect(engineErrors()).toEqual([]);
});
