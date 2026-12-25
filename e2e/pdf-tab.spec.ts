import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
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
import { fieldState, pagePoint } from "./pdf-page";
import { test } from "./test";

/** Ein PDF-Formular nur mit der Tastatur ausfüllen (#525, WCAG 2.2, 2.1.1). */

/** Ein Formular mit Feldern untereinander; Tab geht sie in dieser Reihenfolge durch. */
const openForm = async (page: Page, testInfo: TestInfo) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const form = pdf.getForm();
  const place = (row: number) => ({ x: 72, y: 700 - row * 50, width: 220, height: 26 });
  form.createTextField("name").addToPage(sheet, place(0));
  form.createTextField("ort").addToPage(sheet, place(1));
  const open = form.createDropdown("farbe");
  open.addOptions(["Rot", "Blau"]);
  open.enableEditing();
  open.addToPage(sheet, place(2));
  const fixed = form.createDropdown("anrede");
  fixed.addOptions(["Frau", "Herr"]);
  fixed.select("Frau");
  fixed.addToPage(sheet, place(3));
  form.createCheckBox("einverstanden").addToPage(sheet, { ...place(4), width: 26 });
  const locked = form.createTextField("nummer");
  locked.setText("4711");
  locked.enableReadOnly();
  locked.addToPage(sheet, place(5));
  const path = testInfo.outputPath("formular.pdf");
  await writeFile(path, await pdf.save());

  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  return () => errors.filter((line) => line.includes("[engine]"));
};

/** Das Feld, in dem man gerade ist, und was darin steht. */
const field = (page: Page) =>
  page.getByTestId("engine-frame").evaluate((element: HTMLIFrameElement) => {
    const { Asc } = element.contentWindow as unknown as {
      Asc: {
        editor: {
          getPDFDoc(): { activeForm: { GetFullName(): string; GetValue(): string | undefined } | null };
        };
      };
    };
    const { activeForm } = Asc.editor.getPDFDoc();
    return activeForm && [activeForm.GetFullName(), activeForm.GetValue() ?? ""];
  });

/** Tippt „Hallo“ in das Feld, in dem man ist, und löscht daraus mit jeder Taste ein Zeichen. */
const typeAndDelete = async (page: Page, name: string) => {
  await expect.poll(() => field(page)).toEqual([name, ""]);
  await page.keyboard.type("Hallo", { delay: 30 });
  await expect.poll(() => field(page)).toEqual([name, "Hallo"]);
  await page.keyboard.press("Backspace");
  await expect.poll(() => field(page)).toEqual([name, "Hall"]);
  await page.keyboard.press("Home");
  await page.keyboard.press("Delete");
  await expect.poll(() => field(page)).toEqual([name, "all"]);
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Backspace");
  await expect.poll(() => field(page)).toEqual([name, "al"]);
};

test("Delete and Backspace work in a form field reached with Tab", async ({ page }, testInfo) => {
  const engineErrors = await openForm(page, testInfo);
  const first = await pagePoint(page, 110, 713);
  await page.mouse.click(first.x, first.y);
  await typeAndDelete(page, "name");
  await page.keyboard.press("Tab");
  await typeAndDelete(page, "ort");
  await page.keyboard.press("Tab");
  await typeAndDelete(page, "farbe");
  await save(page);

  // Was man nicht ändern darf, bleibt. Erst gespeichert, dann weiter: Jedes Speichern, auch das von selbst,
  // verlässt das Feld, in dem man gerade ist.
  const third = await pagePoint(page, 110, 613);
  await page.mouse.click(third.x, third.y);
  await expect.poll(() => field(page)).toEqual(["farbe", "al"]);
  for (const [name, value] of [
    ["anrede", "Frau"],
    ["einverstanden", "Off"],
    ["nummer", "4711"],
  ]) {
    await page.keyboard.press("Tab");
    await expect.poll(() => field(page)).toEqual([name, value]);
    for (const key of ["x", "Backspace", "Delete"]) await page.keyboard.press(key);
    await expect.poll(() => field(page)).toEqual([name, value]);
  }

  const form = (await PDFDocument.load(await storedDocx(page, openFileId(page)))).getForm();
  expect(form.getTextField("name").getText()).toBe("al");
  expect(form.getTextField("ort").getText()).toBe("al");
  expect(form.getDropdown("farbe").getSelected()).toEqual(["al"]);
  expect(form.getDropdown("anrede").getSelected()).toEqual(["Frau"]);
  expect(form.getCheckBox("einverstanden").isChecked()).toBe(false);
  expect(form.getTextField("nummer").getText()).toBe("4711");
  expect(engineErrors()).toEqual([]);
});

test("a field that takes no typing leaves Ctrl+End and Ctrl+Home to the pages", async ({
  page,
}, testInfo) => {
  const engineErrors = await openForm(page, testInfo);
  const scrolled = () =>
    page.getByTestId("engine-frame").evaluate((element: HTMLIFrameElement) => {
      const { Asc } = element.contentWindow as unknown as {
        Asc: { editor: { getPDFDoc(): { Viewer: { scrollY: number } } } };
      };
      return Asc.editor.getPDFDoc().Viewer.scrollY;
    });
  const third = await pagePoint(page, 110, 613);
  await page.mouse.click(third.x, third.y);
  // Enter beendet das Feld, es bleibt aber das aktive.
  for (const [key, name] of [
    ["Enter", "farbe"],
    ["Tab", "anrede"],
    ["Tab", "einverstanden"],
    ["Tab", "nummer"],
  ] as const) {
    await page.keyboard.press(key);
    await expect.poll(() => field(page).then((at) => at?.[0])).toBe(name);
    await page.keyboard.press("Control+End");
    await expect.poll(scrolled, name).toBeGreaterThan(0);
    await page.keyboard.press("Control+Home");
    await expect.poll(scrolled, name).toBe(0);
  }
  expect(engineErrors()).toEqual([]);
});

test("they take a whole word with Ctrl, and everything marked", async ({ page }, testInfo) => {
  const engineErrors = await openForm(page, testInfo);
  const first = await pagePoint(page, 110, 713);
  await page.mouse.click(first.x, first.y);
  await page.keyboard.press("Tab");
  await expect.poll(() => field(page)).toEqual(["ort", ""]);
  await page.keyboard.type("Bad Homburg Nord", { delay: 30 });
  await expect.poll(() => field(page)).toEqual(["ort", "Bad Homburg Nord"]);
  await page.keyboard.press("Control+Backspace");
  await expect.poll(() => field(page)).toEqual(["ort", "Bad Homburg "]);
  await page.keyboard.press("Home");
  await page.keyboard.press("Control+Delete");
  await expect.poll(() => field(page)).toEqual(["ort", "Homburg "]);
  await page.keyboard.press("End");
  for (const _ of "burg ") await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(async () => (await fieldState(page, "ort")).selected).toBe("burg ");
  await page.keyboard.press("Backspace");
  await expect.poll(() => field(page)).toEqual(["ort", "Hom"]);
  expect(engineErrors()).toEqual([]);
});

test("they work with Shift+Tab as well, and Undo brings the text back", async ({ page }, testInfo) => {
  const engineErrors = await openForm(page, testInfo);
  const second = await pagePoint(page, 110, 663);
  await page.mouse.click(second.x, second.y);
  await expect.poll(() => field(page)).toEqual(["ort", ""]);
  await page.keyboard.press("Shift+Tab");
  await typeAndDelete(page, "name");
  await page.keyboard.press("Control+z");
  await expect.poll(() => field(page)).toEqual(["name", "all"]);
  expect(engineErrors()).toEqual([]);
});

test("Delete and Backspace do nothing where there is nothing to delete, after a click and after Tab", async ({
  page,
}, testInfo) => {
  const engineErrors = await openForm(page, testInfo);
  const deleteNothing = async (name: string) => {
    await expect.poll(() => field(page)).toEqual([name, ""]);
    for (const mark of ["End", "Shift+Home", "Control+a"])
      for (const key of ["Control+Backspace", "Control+Delete", "Backspace", "Delete"]) {
        await page.keyboard.press(mark);
        await page.keyboard.press(key);
      }
  };
  const first = await pagePoint(page, 110, 713);
  await page.mouse.click(first.x, first.y);
  for (const name of ["name", "ort", "farbe"]) {
    await deleteNothing(name);
    await page.keyboard.type("Rot", { delay: 30 });
    await expect.poll(() => field(page)).toEqual([name, "Rot"]);
    await page.keyboard.press("Tab");
  }
  expect(engineErrors()).toEqual([]);
});

test("a shortcut for bold text does nothing in a field reached with Tab, and typing goes on", async ({
  page,
}, testInfo) => {
  const engineErrors = await openForm(page, testInfo);
  const first = await pagePoint(page, 110, 713);
  await page.mouse.click(first.x, first.y);
  await page.keyboard.press("Tab");
  await expect.poll(() => field(page)).toEqual(["ort", ""]);
  await page.keyboard.type("Ham", { delay: 30 });
  await page.keyboard.press("Control+b");
  await page.keyboard.type("burg", { delay: 30 });
  await expect.poll(() => field(page)).toEqual(["ort", "Hamburg"]);
  await save(page);
  expect(engineErrors()).toEqual([]);
});

test("no key gets lost after Tab when someone else has the form open, however slow the network", async ({
  page,
  browser,
}, testInfo) => {
  // 200 ms zum Relay und zurück, wie in #335 gemessen.
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      setTimeout(() => server.send(message), 100);
    });
    server.onMessage((message) => {
      setTimeout(() => socket.send(message), 100);
    });
  });
  const engineErrors = await openForm(page, testInfo);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  const first = await pagePoint(page, 110, 713);
  await page.mouse.click(first.x, first.y);
  await page.keyboard.press("Tab");
  await expect.poll(() => field(page)).toEqual(["ort", ""]);
  await page.keyboard.type("Hamburg-Altona Nord", { delay: 120 });
  await expect.poll(() => field(page)).toEqual(["ort", "Hamburg-Altona Nord"]);
  await page.keyboard.press("Backspace");
  await expect.poll(() => field(page)).toEqual(["ort", "Hamburg-Altona Nor"]);
  // Rückgängig stellt auch die Auswahl von vorher wieder her.
  await page.keyboard.press("Control+z");
  await expect.poll(() => field(page)).toEqual(["ort", "Hamburg-Altona Nord"]);
  await page.keyboard.press("End");
  await page.keyboard.type("bahnhof", { delay: 120 });
  await expect.poll(() => field(page)).toEqual(["ort", "Hamburg-Altona Nordbahnhof"]);
  await ben.page.context().close();
  expect(engineErrors()).toEqual([]);
});
