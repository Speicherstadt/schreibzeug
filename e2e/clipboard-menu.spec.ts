import { expect, type Page, test } from "@playwright/test";
import { openFileId, save, storedXml } from "./app";
import {
  chooseFromMenu,
  engineInput,
  markedText,
  markFirstLine,
  markTitle,
  openWithClipboard as open,
  pasted,
  pdfTool,
} from "./clipboard";
import { pagePoint } from "./pdf-page";
import { formulaBar, goTo } from "./sheet";

/**
 * „Kopieren“ und „Ausschneiden“ in den Menüs. Gelesen wird die Zwischenablage durch Einfügen in ein eigenes Feld,
 * nicht mit `navigator.clipboard`, das dafür ein Recht bräuchte.
 */

/** Wie Firefox und Safari: Sie schreiben mit `navigator.clipboard`, lehnen aber die Frage nach dem Recht ab. */
const withoutClipboardPermission = (page: Page) =>
  page.addInitScript(() => {
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (asked) =>
      asked.name === ("clipboard-write" as PermissionName) ? Promise.reject(new TypeError()) : query(asked);
  });

const browsers = [
  { browser: "this browser", prepare: async () => {} },
  { browser: "a browser that does not know the permission", prepare: withoutClipboardPermission },
];

test("copy in the menu of a text document puts the marked text in the clipboard", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, "hello.docx");
  await markFirstLine(page);
  await chooseFromMenu(page, "Kopieren");
  await expect.poll(() => pasted(page)).toBe("Hallo Schreibzeug");
});

for (const { browser, prepare } of browsers)
  test(`cut in the menu keeps in the clipboard what it takes from the text, in ${browser}`, async ({
    page,
  }, testInfo) => {
    await prepare(page);
    await open(page, testInfo, "hello.docx");
    await markFirstLine(page);
    await chooseFromMenu(page, "Ausschneiden");
    await expect.poll(() => pasted(page)).toBe("Hallo Schreibzeug");
    await save(page);
    expect(await storedXml(page, openFileId(page))).not.toContain("Hallo Schreibzeug");
  });

/** Wie ein Browser, der das Schreiben selbst ablehnt, etwa Firefox mehr als fünf Sekunden nach dem Klick. */
const refusingToWrite = (page: Page) =>
  page.addInitScript(() => {
    navigator.clipboard.write = () => Promise.reject(new DOMException("", "NotAllowedError"));
  });

for (const { name, mark } of [
  { name: "hello.docx", mark: markFirstLine },
  { name: "vortrag.pptx", mark: markTitle },
])
  test(`cut in the menu leaves the text in ${name} when the browser refuses the clipboard`, async ({
    page,
  }, testInfo) => {
    await refusingToWrite(page);
    await open(page, testInfo, name);
    await mark(page);
    const marked = await markedText(page);
    await chooseFromMenu(page, "Ausschneiden");
    await expect(page.getByText("Der Browser erlaubt das nur über die Tastatur")).toBeVisible();
    expect(await markedText(page)).toBe(marked);
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "false");
  });

test("copy in the context menu puts the marked text in the clipboard", async ({ page }, testInfo) => {
  await open(page, testInfo, "hello.docx");
  await markFirstLine(page);
  await page.getByTestId("engine-frame").click({ button: "right", position: { x: 330, y: 135 } });
  expect(await markedText(page), "the right click keeps the marking").toBe("Hallo Schreibzeug");
  await page.getByRole("menuitem", { name: /^Kopieren/ }).click();
  await expect.poll(() => pasted(page)).toBe("Hallo Schreibzeug");
});

for (const { way, choose } of [
  { way: "the menu", choose: chooseFromMenu },
  {
    way: "the context menu",
    choose: async (page: Page, entry: string) => {
      await page.getByTestId("engine-frame").click({ button: "right", position: { x: 330, y: 135 } });
      await page.getByRole("menuitem", { name: new RegExp(`^${entry}`) }).click();
    },
  },
])
  test(`typing goes on in the text after cutting and copying with ${way}`, async ({ page }, testInfo) => {
    await open(page, testInfo, "hello.docx");
    await markFirstLine(page);
    await choose(page, "Ausschneiden");
    // Ohne auf etwas zu klicken: Wer ausschneidet, schreibt gleich weiter.
    await expect(engineInput(page)).toBeFocused();
    await page.keyboard.type("Neuer Anfang", { delay: 30 });
    await page.keyboard.press("Shift+Home");
    await expect.poll(() => markedText(page)).toBe("Neuer Anfang");
    await choose(page, "Kopieren");
    await expect(engineInput(page)).toBeFocused();
    await page.keyboard.type("Ersetzt", { delay: 30 });
    await save(page);
    const xml = await storedXml(page, openFileId(page));
    expect(xml).toContain("Ersetzt");
    expect(xml).not.toContain("Neuer Anfang");
  });

for (const name of ["preise.xlsx", "vortrag.pptx", "formular.pdf"])
  test(`the keys go to ${name} again after copying in the menu`, async ({ page }, testInfo) => {
    await open(page, testInfo, name);
    await page.getByTestId("engine-frame").click({ position: { x: 640, y: 300 } });
    await chooseFromMenu(page, "Kopieren");
    await expect(engineInput(page)).toBeFocused();
  });

for (const { browser, prepare } of browsers)
  test(`copy in the menu of a spreadsheet puts the cell in the clipboard, and what is marked in the formula bar, in ${browser}`, async ({
    page,
  }, testInfo) => {
    await prepare(page);
    await open(page, testInfo, "preise.xlsx");
    await goTo(page, "A2");
    await chooseFromMenu(page, "Kopieren");
    await expect.poll(() => pasted(page)).toBe("Barcode-Scanner");
    await formulaBar(page).click();
    await page.keyboard.press("End");
    for (const _ of "Scanner") await page.keyboard.press("Shift+ArrowLeft");
    await chooseFromMenu(page, "Kopieren");
    await expect.poll(() => pasted(page)).toBe("Scanner");
  });

test("copy in the menu of a presentation puts the marked text in the clipboard", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, "vortrag.pptx");
  await markTitle(page);
  await chooseFromMenu(page, "Kopieren");
  await expect.poll(() => pasted(page)).toBe("Lagerverwaltung");
});

test("copy in the menu of a PDF puts text marked on the page in the clipboard", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, "formular.pdf");
  await pdfTool(page, "Auswählen").click();
  // Ein Doppelklick markiert das Wort: die Überschrift „Auftragsformular“ (test-files/make.ts).
  const title = await pagePoint(page, 120, 766);
  await page.mouse.dblclick(title.x, title.y);
  await chooseFromMenu(page, "Kopieren");
  await expect.poll(() => pasted(page)).toBe("Auftragsformular");
});

test("copy and cut in the menu work in a PDF's text box", async ({ page }, testInfo) => {
  await open(page, testInfo, "formular.pdf");
  await pdfTool(page, "Textfeld").click();
  // Es liegt mitten im sichtbaren Teil der Seite (pdf/src/document.js AddFreeTextAnnot).
  const box = await page.getByTestId("engine-frame").boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const top = await pagePoint(page, 595 / 2, 842);
  await page.mouse.click(top.x, (top.y + box.y + box.height) / 2);
  await page.keyboard.type("Anna Berger", { delay: 150 });
  for (const _ of "Berger") await page.keyboard.press("Shift+ArrowLeft");
  await chooseFromMenu(page, "Kopieren");
  await expect.poll(() => pasted(page)).toBe("Berger");
  await page.mouse.click(top.x, (top.y + box.y + box.height) / 2);
  // Die Engine stellt einen Klick zurück, solange sie zeichnet (pdf/src/document.js OnMouseDown), Tasten nicht:
  // Käme er erst nach ihnen an, wäre die neue Markierung wieder weg.
  await expect.poll(() => markedText(page)).toBe("");
  await page.keyboard.press("End");
  for (const _ of "erger") await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(() => markedText(page)).toBe("erger");
  await chooseFromMenu(page, "Ausschneiden");
  await expect.poll(() => pasted(page)).toBe("erger");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });

  test("copy in the menu puts no field in focus, which would open the keyboard", async ({
    page,
  }, testInfo) => {
    await open(page, testInfo, "preise.xlsx");
    await page.getByTestId("engine-frame").tap({ position: { x: 100, y: 100 } });
    await page.getByRole("button", { name: "Werkzeuge" }).tap();
    await page.getByRole("menubar").getByRole("menuitem", { name: "Bearbeiten", exact: true }).tap();
    await page.getByRole("menuitem", { name: /^Kopieren/ }).tap();
    const field = await formulaBar(page).evaluate((bar) => {
      const { ownerDocument: frame } = bar;
      return frame.hasFocus() && frame.activeElement?.matches("input, textarea, [contenteditable=true]");
    });
    expect(field).toBe(false);
    await expect.poll(() => pasted(page)).not.toBe("vorher");
  });

  test("paste in the menu says that it takes a keyboard", async ({ page }, testInfo) => {
    await open(page, testInfo, "preise.xlsx");
    await page.getByRole("button", { name: "Werkzeuge" }).tap();
    await page.getByRole("menubar").getByRole("menuitem", { name: "Bearbeiten", exact: true }).tap();
    await page
      .getByRole("menu", { name: "Bearbeiten" })
      .getByRole("menuitem", { name: /^Einfügen/ })
      .tap();
    await expect(page.getByText("nur mit einer angeschlossenen Tastatur")).toBeVisible();
  });
});
