import { writeFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import {
  collectErrors,
  expectEditorReady,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  storedXml,
  upload,
} from "./app";
import { paragraphTexts, partXml } from "./docx";

/**
 * Die Mobilansicht setzt den Text größer, das Dokument bleibt, wie es ist (word-mobile-view.ts). Was die
 * Werkzeugleiste zeigt und was man ändert, richtet sich nach dem Dokument, nicht nach dem Schirm (#418).
 */

const PHONE = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true };
const size = (page: Page) => page.getByTestId("font-size");
const larger = (page: Page) => page.getByRole("button", { name: "Schrift vergrößern" });
const smaller = (page: Page) => page.getByRole("button", { name: "Schrift verkleinern" });

const tapText = (page: Page) =>
  page
    .locator("iframe")
    .first()
    .click({ position: { x: 100, y: 60 } });

/** Alle Schriftgrade der gespeicherten Datei in Punkt. */
const storedSizes = async (page: Page) => {
  await save(page);
  const xml = await storedXml(page, openFileId(page));
  return [...new Set([...xml.matchAll(/<w:sz w:val="(\d+)"/g)].map(([, half]) => Number(half) / 2))];
};

const openHello = async (page: Page, errors: string[]) => {
  await upload(page, "test-files/hello.docx", "hello.docx");
  await page.getByRole("link", { name: "hello.docx", exact: true }).click();
  await expectEditorReady(page, errors);
};

for (const deviceScaleFactor of [1, 2, 3])
  test.describe(`on a phone at pixel density ${deviceScaleFactor}`, () => {
    test.use({ ...PHONE, deviceScaleFactor });

    test("the font size is the document's, and the buttons change it by 1 pt", async ({ page }, testInfo) => {
      const errors = collectErrors(page);
      await openOwnFolder(page, testInfo);
      await openHello(page, errors);
      await page.getByRole("button", { name: "Werkzeuge" }).click();
      await expect(size(page)).toHaveText("11");
      expect(await size(page).evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0);

      await tapText(page);
      await page.keyboard.press("Control+a");
      await larger(page).click();
      await expect(size(page)).toHaveText("12");
      expect(await storedSizes(page)).toEqual([12]);
      await smaller(page).click();
      await smaller(page).click();
      await expect(size(page)).toHaveText("10");
      expect(await storedSizes(page)).toEqual([10]);
    });
  });

test("switching the mobile view keeps the font size that is shown", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await openHello(page, errors);
  await expect(size(page)).toHaveText("11");
  const switchView = async () => {
    await page.getByRole("menubar").getByRole("menuitem", { name: "Ansicht", exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: "Mobilansicht" }).click();
  };
  for (const [button, wanted] of [
    [larger, 12],
    [smaller, 11],
  ] as const) {
    await switchView();
    await page
      .locator("iframe")
      .first()
      .click({ position: { x: 200, y: 60 } });
    await page.keyboard.press("Control+a");
    await expect(size(page)).toHaveText(String(wanted === 12 ? 11 : 12));
    await button(page).click();
    await expect(size(page)).toHaveText(String(wanted));
    expect(await storedSizes(page)).toEqual([wanted]);
  }
});

const NS = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
].join(" ");

/** Ein Textfeld, so breit wie der Text der Seite; die Mobilansicht verkleinert es auf den Schirm. */
const textBox = () => {
  const extent = 'cx="5760000" cy="2160000"';
  const part = (body: string) => strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${body}`);
  return zipSync({
    "[Content_Types].xml": part(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    "_rels/.rels": part(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    "word/document.xml": part(
      `<w:document ${NS}><w:body><w:p><w:r><w:drawing><wp:inline><wp:extent ${extent}/><wp:docPr id="1" name="Textfeld"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${extent}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></wps:spPr><wps:txbx><w:txbxContent><w:p><w:pPr><w:rPr><w:sz w:val="48"/></w:rPr></w:pPr><w:r><w:rPr><w:sz w:val="48"/></w:rPr><w:t>Text im Textfeld</w:t></w:r></w:p></w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1134" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    ),
  });
};

test.describe("in a text box on a phone", () => {
  test.use({ ...PHONE, deviceScaleFactor: 2 });

  test("the font size is the document's, too", async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    const file = testInfo.outputPath("textfeld.docx");
    await writeFile(file, textBox());
    await upload(page, file, "textfeld.docx");
    await page.getByRole("link", { name: "textfeld.docx", exact: true }).click();
    await expectEditorReady(page, errors);
    await page.getByRole("button", { name: "Werkzeuge" }).click();
    const tap = (y: number) =>
      page
        .locator("iframe")
        .first()
        .click({ position: { x: 60, y } });

    await tap(48);
    await expect(size(page)).toHaveText("24");
    await page.keyboard.press("Control+a");
    await larger(page).click();
    await expect(size(page)).toHaveText("25");
    expect(await storedSizes(page)).toEqual([25]);

    // Auf dem Rand markiert der Tipp das Textfeld als Ganzes; dann ändert der Knopf allen Text darin.
    await tap(39);
    await expect(size(page)).toHaveText("25");
    await smaller(page).click();
    await expect(size(page)).toHaveText("24");
    expect(await storedSizes(page)).toEqual([24]);

    // Auf gedrehter Seite passt die Zeichnung anders auf den Schirm; ihr Text behält erst einmal seine Größe.
    await page.getByRole("menubar").getByRole("menuitem", { name: "Layout", exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: "Querformat" }).click();
    await tap(48);
    await larger(page).click();
    await expect(size(page)).toHaveText("25");
    expect(await storedSizes(page)).toContain(25);
  });
});

test.describe("what is changed on a phone is stored as from the pages", () => {
  test.use({ ...PHONE, deviceScaleFactor: 2 });

  test.beforeEach(async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await openHello(page, errors);
    await page.getByRole("button", { name: "Werkzeuge" }).click();
    await tapText(page);
    await page.keyboard.press("Control+a");
  });

  /** Die Zahlen, die das Muster in der gespeicherten Datei findet; Abstände in Zwanzigstel Punkt. */
  const stored = async (page: Page, pattern: RegExp) => {
    await save(page);
    return [...(await storedXml(page, openFileId(page))).matchAll(pattern)].map(([, value]) => Number(value));
  };
  const indent = async (page: Page, entry: string) => {
    await page.getByRole("menubar").getByRole("menuitem", { name: "Format", exact: true }).click();
    await page.getByRole("menuitem", { name: entry, exact: true }).click();
  };
  const COLUMN = /<w:gridCol w:w="(\d+)"/g;
  const INDENT = /<w:ind [^>]*w:left="(\d+)"/g;

  test("an indent, by 12.5 mm a step", async ({ page }) => {
    for (let times = 0; times < 3; times += 1) await indent(page, "Einzug vergrößern");
    expect(await stored(page, INDENT)).toEqual([2126, 2126]);
    await indent(page, "Einzug verkleinern");
    expect(await stored(page, INDENT)).toEqual([1417, 1417]);
  });

  test("the font size with Ctrl+] and Ctrl+[", async ({ page }) => {
    await page.keyboard.press("Control+BracketRight");
    await expect(size(page)).toHaveText("12");
    await page.keyboard.press("Control+BracketLeft");
    await expect(size(page)).toHaveText("11");
    await page.keyboard.press("Control+BracketRight");
    await expect(size(page)).toHaveText("12");
    expect(await stored(page, /<w:sz w:val="(\d+)"/g)).toContain(24);
  });

  test("the font size of a list's number", async ({ page }) => {
    await page.getByRole("button", { name: "Nummerierung", exact: true }).click();
    // Der Tipp auf die Ziffer markiert die Nummerierung; ihre Größe meldet die Engine auch hier ohne Maßstab.
    await page
      .locator("iframe")
      .first()
      .click({ position: { x: 24, y: 28 } });
    await expect(size(page)).toHaveText("11");
    await larger(page).click();
    await expect(size(page)).toHaveText("12");
    await save(page);
    const numbering = partXml(await storedDocx(page, openFileId(page)), "word/numbering.xml");
    expect([...numbering.matchAll(/<w:sz w:val="(\d+)"/g)].map(([, half]) => half)).toContain("24");
  });

  test("the indent that stays when Backspace ends a list", async ({ page }) => {
    const numbering = page.getByRole("button", { name: "Nummerierung", exact: true });
    await numbering.click();
    await expect(numbering).toHaveAttribute("aria-pressed", "true");
    // Am Handy holt erst ein Tipp in den Text die Tasten zurück.
    await tapText(page);
    await page.keyboard.press("Control+Home");
    await page.keyboard.press("Backspace");
    await expect(numbering).toHaveAttribute("aria-pressed", "false");
    expect(await stored(page, INDENT)).toEqual([720]);
  });

  test("a new table, as wide as the text", async ({ page }) => {
    await page.keyboard.press("Control+End");
    await page.getByRole("toolbar").getByRole("button", { name: "Tabelle", exact: true }).click();
    await page.getByRole("button", { name: "Tabelle 2 × 2", exact: true }).click();
    expect(await stored(page, COLUMN)).toEqual([4644, 4644]);
  });

  test("the columns of a table, added and removed", async ({ page }) => {
    const table = page.getByRole("toolbar").getByRole("button", { name: "Tabelle", exact: true });
    await page.keyboard.press("Control+End");
    await table.click();
    await page.getByRole("button", { name: "Tabelle 2 × 2", exact: true }).click();
    await table.click();
    await page.getByRole("menuitem", { name: "Spalte rechts einfügen" }).click();
    expect(await stored(page, COLUMN)).toEqual([4644, 4644, 4644]);
    await table.click();
    await page.getByRole("menuitem", { name: "Spalte löschen" }).click();
    expect(await stored(page, COLUMN)).toEqual([3096, 3096]);
  });

  test("the indent with Tab", async ({ page }) => {
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    expect(await stored(page, INDENT)).toEqual([1417, 1417]);
  });

  // 7 × 12,5 mm; auf der Seite geht Tab bis 1,5 Schritte vor den rechten Rand (sdkjs Paragraph.js Add_Tab).
  test("the indent with Tab, also where it is wider than the screen", async ({ page }) => {
    for (let times = 0; times < 7; times += 1) await indent(page, "Einzug vergrößern");
    await tapText(page);
    await page.keyboard.press("Control+Home");
    for (let times = 0; times < 3; times += 1) await page.keyboard.press("Tab");
    // Erst rückt die erste Zeile um 12,5 mm ein, dann der Absatz zweimal: 112,5 mm.
    expect((await stored(page, INDENT))[0]).toBe(6378);
    expect(await stored(page, /<w:ind [^>]*w:firstLine="(\d+)"/g)).toEqual([709]);
  });

  test("the indent of a selected table, by 12.5 mm a step like the text around it", async ({ page }) => {
    const TABLE_INDENT = /<w:tblInd w:w="(\d+)"/g;
    await page.keyboard.press("Control+End");
    await page.getByRole("toolbar").getByRole("button", { name: "Tabelle", exact: true }).click();
    await page.getByRole("button", { name: "Tabelle 2 × 2", exact: true }).click();
    await tapText(page);
    await page.keyboard.press("Control+a");
    for (let times = 0; times < 3; times += 1) await indent(page, "Einzug vergrößern");
    expect(await stored(page, TABLE_INDENT)).toEqual([2126]);
    expect(new Set(await stored(page, INDENT))).toEqual(new Set([2126]));
    await indent(page, "Einzug verkleinern");
    expect(await stored(page, TABLE_INDENT)).toEqual([1417]);
  });

  test("the indent that stays when a list ends on its second level", async ({ page }) => {
    const numbering = page.getByRole("button", { name: "Nummerierung", exact: true });
    await numbering.click();
    await expect(numbering).toHaveAttribute("aria-pressed", "true");
    await indent(page, "Einzug vergrößern");
    await numbering.click();
    await expect(numbering).toHaveAttribute("aria-pressed", "false");
    expect(await stored(page, INDENT)).toEqual([720, 720]);
  });

  test("the page numbers of a table of contents", async ({ page }) => {
    await page.getByRole("combobox", { name: "Absatzvorlage" }).selectOption({ label: "Überschrift 1" });
    await tapText(page);
    await page.keyboard.press("Control+Home");
    for (const entry of ["Inhaltsverzeichnis", "Inhaltsverzeichnis aktualisieren"]) {
      await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
      await page.getByRole("menuitem", { name: entry, exact: true }).click();
      await save(page);
      const [first, second] = paragraphTexts(await storedXml(page, openFileId(page)));
      expect([first, second], entry).toEqual(["Hallo Schreibzeug1", "Zweiter Absatz mit kursivem Text.1"]);
    }
  });

  test("what a table replaced comes back at its size", async ({ page }) => {
    const sizes = async () => {
      const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
      return frame?.evaluate(() => {
        type Paragraph = { Content: { Get_CompiledPr?(copy: boolean): { FontSize: number } }[] };
        const { editor } = window as unknown as {
          editor: { WordControl: { m_oLogicDocument: { GetAllParagraphs(): Paragraph[] } } };
        };
        return editor.WordControl.m_oLogicDocument
          .GetAllParagraphs()
          .flatMap(({ Content }) => Content.map((run) => run.Get_CompiledPr?.(false).FontSize));
      });
    };
    const before = await sizes();
    await page.getByRole("toolbar").getByRole("button", { name: "Tabelle", exact: true }).click();
    await page.getByRole("button", { name: "Tabelle 2 × 2", exact: true }).click();
    await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
    expect(await sizes()).toEqual(before);
  });
});
