import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from "pdf-lib";
import {
  collectErrors,
  expectEditorReady,
  insertImageFromMenu,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { cuttableConnection } from "./connection";
import { pagePoint } from "./pdf-page";
import { solidPng } from "./png";
import { formulaBar, goTo, nameBox } from "./sheet";

/** Umschalt+F10 und Menütaste öffnen das Kontextmenü dort, wo gearbeitet wird (#327, WCAG 2.2, 2.1.1). */

const frame = (page: Page) => page.getByTestId("engine-frame");
const engineInput = (page: Page) => page.frameLocator('[data-testid="engine-frame"]').locator("#area_id");
const contextMenu = (page: Page) => page.getByRole("menu", { name: "Kontextmenü" });

const open = async (page: Page, testInfo: TestInfo, name: string) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files", name), name);
  await openDocument(page, name, errors);
  return () => errors.filter((line) => line.includes("[engine]"));
};

/** Wo das Menü mit der Taste aufgeht; danach ist es wieder zu und der Fokus im Dokument. */
const menuPlace = async (page: Page, key: string) => {
  await page.keyboard.press(key);
  await expect(contextMenu(page)).toBeVisible();
  await expect(contextMenu(page).getByRole("menuitem").first()).toBeFocused();
  const box = await contextMenu(page).boundingBox();
  if (!box) throw new Error("The context menu is not visible.");
  await page.keyboard.press("Escape");
  await expect(contextMenu(page)).toHaveCount(0);
  await expect(engineInput(page)).toBeFocused();
  return { x: box.x, y: box.y };
};

/** So breit ist die Seitenvorschau eines PDFs (engine/frame/editor/pdf/main/index.html). */
const THUMBNAILS = 180;

/** Das Menü hat innen einen Rand; so nah am Punkt ist es an ihm. */
const NEAR = 40;

const expectNear = (place: { x: number; y: number }, point: { x: number; y: number }) => {
  expect(Math.abs(place.x - point.x), `x ${place.x}, erwartet ${point.x}`).toBeLessThan(NEAR);
  expect(Math.abs(place.y - point.y), `y ${place.y}, erwartet ${point.y}`).toBeLessThan(NEAR);
};

for (const key of ["Shift+F10", "ContextMenu"])
  test.describe(key, () => {
    for (const { name, at } of [
      { name: "hello.docx", at: { x: 400, y: 170 } },
      { name: "vortrag.pptx", at: { x: 100, y: 80 } },
    ])
      test(`opens the context menu in ${name}`, async ({ page }, testInfo) => {
        const engineErrors = await open(page, testInfo, name);
        await frame(page).click({ position: at });
        await menuPlace(page, key);
        expect(engineErrors()).toEqual([]);
      });

    test("opens it at the active cell of a spreadsheet, also while typing into it", async ({
      page,
    }, testInfo) => {
      const engineErrors = await open(page, testInfo, "umsatz.xlsx");
      const box = await frame(page).boundingBox();
      if (!box) throw new Error("The engine frame is not visible.");
      for (const cell of [
        { x: 300, y: 200 },
        { x: 700, y: 400 },
      ]) {
        await frame(page).click({ position: cell });
        // Unter der Zelle: Sie ist breiter als hoch, der Klick lag irgendwo in ihr.
        const place = await menuPlace(page, key);
        expect(box.x + cell.x - place.x).toBeGreaterThan(-NEAR);
        expect(box.x + cell.x - place.x).toBeLessThan(120);
        expect(Math.abs(place.y - box.y - cell.y)).toBeLessThan(NEAR);
      }
      await page.keyboard.type("Neu");
      const typing = await menuPlace(page, key);
      expect(Math.abs(typing.y - box.y - 400)).toBeLessThan(NEAR);
      expect(engineErrors()).toEqual([]);
    });

    test("opens it in a PDF at the field, the marked text, the page or its thumbnail", async ({
      page,
    }, testInfo) => {
      const engineErrors = await open(page, testInfo, "formular.pdf");
      const box = await frame(page).boundingBox();
      if (!box) throw new Error("The engine frame is not visible.");
      // Nichts ist gewählt: die Mitte der Ansicht, neben der Vorschau.
      await engineInput(page).focus();
      expectNear(await menuPlace(page, key), {
        x: box.x + THUMBNAILS + (box.width - THUMBNAILS) / 2,
        y: box.y + box.height / 2,
      });

      // „Auftragsformular“ in der Überschrift, markiert mit Doppelklick.
      await page
        .getByRole("toolbar", { name: "PDF-Werkzeuge" })
        .getByRole("button", { name: "Auswählen", exact: true })
        .click();
      const word = await pagePoint(page, 120, 766);
      await page.mouse.dblclick(word.x, word.y);
      const marked = await menuPlace(page, key);
      expect(marked.x).toBeGreaterThan(word.x);
      expect(Math.abs(marked.y - word.y)).toBeLessThan(NEAR);

      const field = await pagePoint(page, 130, 708);
      const inField = await pagePoint(page, 240, 716);
      await page.mouse.click(inField.x, inField.y);
      expectNear(await menuPlace(page, key), field);

      await frame(page).click({ position: { x: 90, y: 100 } });
      await page.keyboard.press(key);
      await expect(contextMenu(page).getByRole("menuitem", { name: "Nach rechts drehen" })).toBeVisible();
      expect((await contextMenu(page).boundingBox())?.x).toBeLessThan(box.x + THUMBNAILS);
      expect(engineErrors()).toEqual([]);
    });
  });

/** Was in A2 bis A4 steht. */
const firstColumn = async (page: Page) => {
  const texts: string[] = [];
  for (const cell of ["A2", "A3", "A4"]) {
    await goTo(page, cell);
    texts.push(await formulaBar(page).inputValue());
  }
  return texts;
};

// Beim Rechtsklick verlässt schon der Klick die Zelle; mit der Taste ist sie noch offen, wenn das Menü handelt.
for (const { entry, after } of [
  { entry: "Zeile löschen", after: ["Etikettendrucker", "Regaletiketten", "Gesamt"] },
  { entry: "Zeile einfügen", after: ["", "Neu", "Etikettendrucker"] },
])
  test(`“${entry}” while typing into a cell overwrites no other row`, async ({ page }, testInfo) => {
    const engineErrors = await open(page, testInfo, "preise.xlsx");
    await goTo(page, "A2");
    await page.keyboard.type("Neu");
    await page.keyboard.press("Shift+F10");
    await contextMenu(page).getByRole("menuitem", { name: entry }).click();
    await expect(engineInput(page)).toBeFocused();
    await page.keyboard.press("Enter");
    expect(await firstColumn(page)).toEqual(after);
    expect(engineErrors()).toEqual([]);
  });

test("sorting from the context menu while typing into a cell loses no other row", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, "preise.xlsx");
  const before = await firstColumn(page);
  await goTo(page, "A2");
  await page.keyboard.type("Neu");
  await page.keyboard.press("Shift+F10");
  await contextMenu(page).getByRole("menuitem", { name: "Absteigend sortieren" }).click();
  await expect(engineInput(page)).toBeFocused();
  await page.keyboard.press("Enter");
  const after = await firstColumn(page);
  await goTo(page, "A5");
  const all = [...after, await formulaBar(page).inputValue()];
  expect(all).toEqual(expect.arrayContaining(["Neu", ...before.slice(1)]));
});

test("stays at the cell its context menu is open for when the connection comes back", async ({
  page,
}, testInfo) => {
  const connection = await cuttableConnection(page);
  await open(page, testInfo, "preise.xlsx");
  await goTo(page, "A2");
  await page.keyboard.type("Neu");
  await connection.cut();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+F10");
  await expect(contextMenu(page)).toBeVisible();
  await connection.restore();
  await contextMenu(page).getByRole("menuitem", { name: "Zeile löschen" }).click();
  await expect(engineInput(page)).toBeFocused();
  await expect(nameBox(page)).toHaveValue("A2");
  expect(await firstColumn(page)).toEqual(["Etikettendrucker", "Regaletiketten", "Gesamt"]);
});

test("leaves the name box and the formula bar of a spreadsheet alone", async ({ page }, testInfo) => {
  const engineErrors = await open(page, testInfo, "umsatz.xlsx");
  await goTo(page, "B3");
  const before = await formulaBar(page).inputValue();
  const nameBox = page.frameLocator('[data-testid="engine-frame"]').locator("#name-box");
  for (const key of ["Shift+F10", "ContextMenu"]) {
    await nameBox.fill("D1");
    await page.keyboard.press(key);
    await expect(nameBox).toBeFocused();
    // Getippt wird weiter der Zellbezug, nicht die Zelle.
    await page.keyboard.type("5");
    await expect(nameBox).toHaveValue("D15");
    await page.keyboard.press("Enter");
    await goTo(page, "B3");
    await expect(formulaBar(page)).toHaveValue(before);
  }
  await formulaBar(page).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+F10");
  await page.keyboard.type("7");
  await expect(formulaBar(page)).toHaveValue(`${before}7`);
  await expect(contextMenu(page)).toHaveCount(0);
  expect(engineErrors()).toEqual([]);
});

test("opens it in the middle of the grid when the active cell is out of view", async ({ page }, testInfo) => {
  const engineErrors = await open(page, testInfo, "umsatz.xlsx");
  const box = await frame(page).boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  // Erst eine Zelle weit unten macht das Blatt lang genug zum Wegrollen.
  await goTo(page, "A150");
  await page.keyboard.type("Ende");
  await page.keyboard.press("Enter");
  await goTo(page, "B2");
  await page.mouse.move(box.x + 400, box.y + 300);
  // Je Ereignis rollt die Engine drei Zeilen.
  for (let turn = 0; turn < 8; turn++) await page.mouse.wheel(0, 100);
  const cellTop = () =>
    frame(page).evaluate((element: HTMLIFrameElement) => {
      const { Asc } = element.contentWindow as unknown as {
        Asc: { editor: { asc_getActiveCellCoord(): { asc_getY(): number } } };
      };
      return Asc.editor.asc_getActiveCellCoord().asc_getY();
    });
  await expect.poll(cellTop).toBeLessThan(-100);
  for (const key of ["Shift+F10", "ContextMenu", "Shift+ContextMenu"]) {
    const place = await menuPlace(page, key);
    expect(place.x).toBeGreaterThan(box.x + box.width / 4);
    expect(place.y).toBeGreaterThan(box.y + box.height / 4);
  }
  expect(engineErrors()).toEqual([]);
});

test("opens it at an image in the frozen rows, also after scrolling below them", async ({
  page,
}, testInfo) => {
  const engineErrors = await open(page, testInfo, "umsatz.xlsx");
  await goTo(page, "A150");
  await page.keyboard.type("Ende");
  await page.keyboard.press("Enter");
  await goTo(page, "A5");
  await page.getByRole("menuitem", { name: "Ansicht", exact: true }).click();
  await page.getByRole("menuitem", { name: "Fenster fixieren", exact: true }).click();
  await goTo(page, "B1");
  await insertImageFromMenu(page, solidPng(100, 40, [30, 160, 60]));
  const box = await frame(page).boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const firstRowBelow = () =>
    frame(page).evaluate((element: HTMLIFrameElement) => {
      const { Asc } = element.contentWindow as unknown as {
        Asc: { editor: { wb: { getWorksheet(): { getFirstVisibleRow(): number } } } };
      };
      return Asc.editor.wb.getWorksheet().getFirstVisibleRow();
    });
  await page.mouse.move(box.x + 400, box.y + 400);
  // Bis ganz nach oben: Dort ist der Ort des Bilds derselbe wie ohne Fixierung.
  for (let turn = 0; turn < 60; turn++) await page.mouse.wheel(0, -100);
  await expect.poll(firstRowBelow).toBe(4);
  const atTop = await menuPlace(page, "Shift+F10");
  expect(atTop.y).toBeLessThan(box.y + 100);

  await page.mouse.move(box.x + 400, box.y + 400);
  for (let turn = 0; turn < 8; turn++) await page.mouse.wheel(0, 100);
  await expect.poll(firstRowBelow).toBeGreaterThan(20);
  // Das Bild steht in den fixierten Zeilen, es rollt nicht mit.
  expectNear(await menuPlace(page, "Shift+F10"), atTop);
  expect(engineErrors()).toEqual([]);
});

for (const deviceScaleFactor of [1, 2])
  test.describe(`at ${deviceScaleFactor} device pixels per pixel`, () => {
    test.use({ deviceScaleFactor });

    test("opens it at the chosen image of a spreadsheet", async ({ page }, testInfo) => {
      const engineErrors = await open(page, testInfo, "umsatz.xlsx");
      await goTo(page, "D8");
      const cell = await menuPlace(page, "Shift+F10");
      // Das Bild kommt an die aktive Zelle, sein Menü geht also fast an derselben Stelle auf.
      await insertImageFromMenu(page, solidPng(200, 100, [30, 160, 60]));
      await expect
        .poll(() =>
          frame(page).evaluate((element: HTMLIFrameElement) => {
            const { Asc } = element.contentWindow as unknown as {
              Asc: { editor: { asc_getActiveCellCoord(): { asc_getWidth(): number } } };
            };
            return Asc.editor.asc_getActiveCellCoord().asc_getWidth();
          }),
        )
        .toBe(0);
      const image = await menuPlace(page, "Shift+F10");
      expectNear(image, cell);
      expect(engineErrors()).toEqual([]);
    });

    test("opens it below the chosen annotation of a PDF", async ({ page }, testInfo) => {
      const engineErrors = await open(page, testInfo, "formular.pdf");
      await page
        .getByRole("toolbar", { name: "PDF-Werkzeuge" })
        .getByRole("button", { name: "Rechteck", exact: true })
        .click();
      const from = await pagePoint(page, 40, 620);
      const to = await pagePoint(page, 140, 580);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 4 });
      await page.mouse.up();
      expectNear(await menuPlace(page, "Shift+F10"), { x: from.x, y: to.y });
      expect(engineErrors()).toEqual([]);
    });
  });

/** Was die Textfelder der gespeicherten Datei enthalten. */
const textBoxes = async (page: Page) => {
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  const annots = pdf.getPage(0).node.Annots()?.asArray() ?? [];
  return annots
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((annot) => annot.get(PDFName.of("Subtype")) === PDFName.of("FreeText"))
    .map((annot) => annot.lookup(PDFName.of("Contents"), PDFString, PDFHexString).decodeText());
};

for (const { way, enter, text } of [
  // Nach Tab löscht Entf in der Engine kein Zeichen, auch ohne die Vorschau; die Seite bleibt aber stehen.
  { way: "Tab into a field", enter: (page: Page) => page.keyboard.press("Tab"), text: null },
  {
    way: "a new text box",
    enter: (page: Page) =>
      page
        .getByRole("toolbar", { name: "PDF-Werkzeuge" })
        .getByRole("button", { name: "Textfeld", exact: true })
        .click(),
    text: "allo",
  },
])
  test(`works on the page again after ${way}, not on the page chosen in the thumbnails`, async ({
    page,
  }, testInfo) => {
    const engineErrors = await open(page, testInfo, "formular.pdf");
    const view = await frame(page).boundingBox();
    if (!view) throw new Error("The engine frame is not visible.");
    await frame(page).click({ position: { x: 90, y: 100 } });
    await expect(engineInput(page)).toBeFocused();
    expect((await menuPlace(page, "Shift+F10")).x).toBeLessThan(view.x + THUMBNAILS);

    await enter(page);
    await expect(engineInput(page)).toBeFocused();
    await page.keyboard.type("Hallo");
    expect((await menuPlace(page, "Shift+F10")).x).toBeGreaterThan(view.x + THUMBNAILS);

    // Aus demselben Grund löschte Entf hier die ganze Seite.
    await page.keyboard.press("Home");
    await page.keyboard.press("Delete");
    await save(page);
    await expect(page.getByTestId("pdf-position")).toHaveText("Seite 1 von 2");
    if (text) expect(await textBoxes(page)).toEqual([text]);
    expect(engineErrors()).toEqual([]);
  });

test("works on the page again after a jump from the comments, not on the page chosen in the thumbnails", async ({
  page,
}, testInfo) => {
  const engineErrors = await open(page, testInfo, "formular.pdf");
  const view = await frame(page).boundingBox();
  if (!view) throw new Error("The engine frame is not visible.");
  await page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Notiz", exact: true })
    .click();
  await page.getByLabel("Notiz zur Seite").fill("Bitte prüfen");
  const comments = page.getByRole("complementary", { name: "Kommentare" });
  await comments.getByRole("button", { name: "Kommentieren", exact: true }).click();
  await expect(comments.getByRole("article")).toHaveCount(1);
  await frame(page).click({ position: { x: 90, y: 100 } });
  expect((await menuPlace(page, "Shift+F10")).x).toBeLessThan(view.x + THUMBNAILS);

  await comments.getByRole("button", { name: "Zur Seite springen" }).click();
  await expect(engineInput(page)).toBeFocused();
  expect((await menuPlace(page, "Shift+F10")).x).toBeGreaterThan(view.x + THUMBNAILS);
  await page.keyboard.press("Delete");
  await save(page);
  await expect(page.getByTestId("pdf-position")).toHaveText("Seite 1 von 2");
  expect(engineErrors()).toEqual([]);
});

/** Eine kleine Änderung je Editor, damit es eine Version davor gibt. */
const CHANGES: Array<{ name: string; change: (page: Page) => Promise<unknown> }> = [
  { name: "hello.docx", change: (page) => page.keyboard.type("Neu") },
  { name: "umsatz.xlsx", change: (page) => page.getByRole("button", { name: "Fett", exact: true }).click() },
  { name: "vortrag.pptx", change: (page) => page.getByRole("button", { name: "Folie duplizieren" }).click() },
  {
    name: "formular.pdf",
    change: (page) => page.getByRole("button", { name: "Seite nach rechts drehen" }).click(),
  },
];

for (const { name, change } of CHANGES)
  test(`does not open it in an older version of ${name}, which is only shown`, async ({ page }, testInfo) => {
    await open(page, testInfo, name);
    await frame(page).click({ position: { x: 400, y: 200 } });
    await change(page);
    await save(page);
    const errors = collectErrors(page);
    await page.goto(`${page.url()}?version=1`);
    await expectEditorReady(page, errors);
    await expect(page.getByTestId("editor-status")).toHaveText("Nur ansehen");
    await frame(page).click({ position: { x: 400, y: 200 } });
    for (const key of ["Shift+F10", "ContextMenu"]) await page.keyboard.press(key);
    // Ein Menü käme sofort; F6 danach zeigt, dass die Tasten ankommen.
    await page.keyboard.press("F6");
    await expect(engineInput(page)).not.toBeFocused();
    await expect(contextMenu(page)).toHaveCount(0);
  });
