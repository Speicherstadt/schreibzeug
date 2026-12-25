import { writeFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { collectErrors, openDocument, openFileId, openOwnFolder, save, storedDocx, upload } from "./app";
import { pagePoint } from "./pdf-page";

/** Kästchen und Optionsfelder in einem PDF-Formular mit der Tastatur (#587, WCAG 2.2, 2.1.1). */

type Field = {
  GetFullName(): string;
  GetValue(): string | undefined;
  IsChecked?(): boolean;
};

/** Das Feld, in dem man gerade ist; bei Kästchen und Optionsfeld, ob es angehakt ist, sonst der Text. */
const field = (page: Page) =>
  page.getByTestId("engine-frame").evaluate((element: HTMLIFrameElement) => {
    const { Asc } = element.contentWindow as unknown as {
      Asc: { editor: { getPDFDoc(): { activeForm: Field | null } } };
    };
    const { activeForm } = Asc.editor.getPDFDoc();
    return activeForm && [activeForm.GetFullName(), activeForm.IsChecked?.() ?? activeForm.GetValue() ?? ""];
  });

test("Space and Enter check and uncheck a box and choose an option, as a click does", async ({
  page,
}, testInfo) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const form = pdf.getForm();
  const place = (row: number, width = 26) => ({ x: 72, y: 700 - row * 50, width, height: 26 });
  form.createTextField("name").addToPage(sheet, place(0, 220));
  form.createCheckBox("leertaste").addToPage(sheet, place(1));
  form.createCheckBox("eingabe").addToPage(sheet, place(2));
  const options = form.createRadioGroup("wahl");
  options.addOptionToPage("eins", sheet, place(3));
  options.addOptionToPage("zwei", sheet, place(4));
  const locked = form.createCheckBox("gesperrt");
  locked.addToPage(sheet, place(5));
  locked.enableReadOnly();
  const path = testInfo.outputPath("formular.pdf");
  await writeFile(path, await pdf.save());
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);

  const first = await pagePoint(page, 110, 713);
  await page.mouse.click(first.x, first.y);
  await expect.poll(() => field(page)).toEqual(["name", ""]);
  // Im Textfeld bleibt die Leertaste ein Leerzeichen.
  await page.keyboard.type("Anna Berg", { delay: 30 });
  await expect.poll(() => field(page)).toEqual(["name", "Anna Berg"]);

  for (const [name, key] of [
    ["leertaste", "Space"],
    ["eingabe", "Enter"],
  ] as const) {
    await page.keyboard.press("Tab");
    await expect.poll(() => field(page)).toEqual([name, false]);
    for (const checked of [true, false, true]) {
      await page.keyboard.press(key);
      await expect.poll(() => field(page)).toEqual([name, checked]);
    }
  }
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await expect.poll(() => field(page)).toEqual(["wahl", true]);
  await page.keyboard.press("Tab");
  await expect.poll(() => field(page)).toEqual(["wahl", false]);
  await page.keyboard.press("Space");
  await expect.poll(() => field(page)).toEqual(["wahl", true]);
  await page.keyboard.press("Tab");
  for (const key of ["Space", "Enter"]) await page.keyboard.press(key);
  await expect.poll(() => field(page)).toEqual(["gesperrt", false]);

  await save(page);
  const stored = (await PDFDocument.load(await storedDocx(page, openFileId(page)))).getForm();
  expect(stored.getTextField("name").getText()).toBe("Anna Berg");
  expect(stored.getCheckBox("leertaste").isChecked()).toBe(true);
  expect(stored.getCheckBox("eingabe").isChecked()).toBe(true);
  expect(stored.getRadioGroup("wahl").getSelected()).toBe("zwei");
  expect(stored.getCheckBox("gesperrt").isChecked()).toBe(false);
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});
