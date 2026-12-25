import { expect, type Page, test } from "@playwright/test";
import {
  chooseFromMenu,
  copyElsewhere,
  engineInput,
  markedText,
  markFirstLine,
  markTitle,
  openWithClipboard,
  pdfTool,
} from "./clipboard";
import { pagePoint } from "./pdf-page";
import { formulaBar, goTo } from "./sheet";

/**
 * „Einfügen“ in den Menüs. Der Browser lehnt es ab, und die App verweist auf Strg+V; das Dokument darf sich dabei
 * nicht ändern, sonst steht der Inhalt nach Strg+V doppelt da. Auf einem Touchscreen hilft Strg+V niemandem: Dort
 * kommt das zuletzt im Editor Kopierte.
 */

/** Der ganze Text der Stelle mit dem Cursor; der steht danach an ihrem Ende. */
const wholeText = async (page: Page) => {
  await engineInput(page).focus();
  await page.keyboard.press("ControlOrMeta+a");
  const text = await markedText(page);
  await page.keyboard.press("ArrowRight");
  return text;
};

const emptyCell = async (page: Page) => {
  await goTo(page, "H20");
  return formulaBar(page).inputValue();
};

/** Beginnt mitten im sichtbaren Teil der Seite ein Textfeld, in dem „Feld“ steht. */
const beginTextBox = async (page: Page) => {
  await pdfTool(page, "Textfeld").click();
  // Dort legt die Engine es an (pdf/src/document.js AddFreeTextAnnot).
  const box = await page.getByTestId("engine-frame").boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const top = await pagePoint(page, 595 / 2, 842);
  await page.mouse.click(top.x, (top.y + box.y + box.height) / 2);
  await page.keyboard.type("Feld", { delay: 100 });
};

const copyHeadingIntoTextBox = async (page: Page) => {
  await pdfTool(page, "Auswählen").click();
  const heading = await pagePoint(page, 120, 766);
  await page.mouse.dblclick(heading.x, heading.y);
  await expect.poll(() => markedText(page)).toBe("Auftragsformular");
  await page.keyboard.press("ControlOrMeta+c");
  await beginTextBox(page);
};

const copyWith = (mark: (page: Page) => Promise<void>) => async (page: Page) => {
  await mark(page);
  await page.keyboard.press("ControlOrMeta+c");
};

const editors = [
  { name: "hello.docx", copied: "Hallo Schreibzeug", copy: copyWith(markFirstLine), read: wholeText },
  {
    name: "preise.xlsx",
    copied: "Barcode-Scanner",
    copy: copyWith((page) => goTo(page, "A2")),
    read: emptyCell,
  },
  { name: "vortrag.pptx", copied: "Lagerverwaltung", copy: copyWith(markTitle), read: wholeText },
  { name: "formular.pdf", copied: "Auftragsformular", copy: copyHeadingIntoTextBox, read: wholeText },
];

const timesIn = (text: string, part: string) => text.split(part).length - 1;

const expectHint = (page: Page) =>
  expect(page.getByText("Der Browser erlaubt das nur über die Tastatur")).toBeVisible();

for (const { name, copied, copy, read } of editors)
  test(`paste in the menu of ${name} leaves pasting to the keys it names`, async ({ page }, testInfo) => {
    await openWithClipboard(page, testInfo, name);
    await copy(page);
    const before = await read(page);

    await chooseFromMenu(page, "Einfügen");
    await expectHint(page);
    expect(await read(page), "the menu changes nothing").toBe(before);
    await page.keyboard.press("ControlOrMeta+v");
    await expect
      .poll(async () => timesIn(await read(page), copied), "the keys paste once")
      .toBe(timesIn(before, copied) + 1);

    await copyElsewhere(page, "FREMD");
    const between = await read(page);
    await chooseFromMenu(page, "Einfügen");
    expect(await read(page), "the menu does not paste what was copied before").toBe(between);
    await page.keyboard.press("ControlOrMeta+v");
    await expect.poll(async () => timesIn(await read(page), "FREMD"), "the keys paste what is new").toBe(1);
  });

test("paste in the context menu leaves pasting to the keys it names", async ({ page }, testInfo) => {
  await openWithClipboard(page, testInfo, "hello.docx");
  await copyWith(markFirstLine)(page);
  const before = await wholeText(page);
  await page.getByTestId("engine-frame").click({ button: "right", position: { x: 640, y: 300 } });
  await page
    .getByRole("menu")
    .getByRole("menuitem", { name: /^Einfügen/ })
    .click();
  await expectHint(page);
  expect(await wholeText(page)).toBe(before);
});

const touchHint = (page: Page) => page.getByText("nur mit einer angeschlossenen Tastatur");

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });

  const tapInMenu = async (page: Page, entry: string) => {
    const tools = page.getByRole("button", { name: "Werkzeuge" });
    if ((await tools.getAttribute("aria-expanded")) !== "true") await tools.tap();
    await page.getByRole("menubar").getByRole("menuitem", { name: "Bearbeiten", exact: true }).tap();
    await page
      .getByRole("menu", { name: "Bearbeiten" })
      .getByRole("menuitem", { name: new RegExp(`^${entry}`) })
      .tap();
  };

  test("text cut in the menu can be pasted there, without a hint", async ({ page }, testInfo) => {
    await openWithClipboard(page, testInfo, "hello.docx");
    const before = await wholeText(page);
    await engineInput(page).focus();
    await page.keyboard.press("ControlOrMeta+a");
    await tapInMenu(page, "Ausschneiden");
    await expect.poll(() => wholeText(page)).toBe("");
    await tapInMenu(page, "Einfügen");
    await expect.poll(() => wholeText(page)).toBe(before);
    await expect(touchHint(page)).toBeHidden();
  });

  test("a cell copied in the menu can be pasted there, without a hint", async ({ page }, testInfo) => {
    await openWithClipboard(page, testInfo, "preise.xlsx");
    await goTo(page, "A2");
    await tapInMenu(page, "Kopieren");
    await goTo(page, "H20");
    await tapInMenu(page, "Einfügen");
    await expect.poll(() => emptyCell(page)).toBe("Barcode-Scanner");
    await expect(touchHint(page)).toBeHidden();
  });

  test("with nothing marked on a slide, paste says that it takes a keyboard", async ({ page }, testInfo) => {
    await openWithClipboard(page, testInfo, "vortrag.pptx");
    const box = await page.getByTestId("engine-frame").boundingBox();
    if (!box) throw new Error("The engine frame is not visible.");
    await page.getByTestId("engine-frame").tap({ position: { x: box.width / 2, y: box.height * 0.4 } });
    await tapInMenu(page, "Kopieren");
    await tapInMenu(page, "Einfügen");
    await expect(touchHint(page)).toBeVisible();
  });

  test("with nothing marked to copy, paste says that it takes a keyboard", async ({ page }, testInfo) => {
    await openWithClipboard(page, testInfo, "hello.docx");
    const before = await wholeText(page);
    await tapInMenu(page, "Kopieren");
    await tapInMenu(page, "Einfügen");
    await expect(touchHint(page)).toBeVisible();
    expect(await wholeText(page)).toBe(before);
  });
});

test.describe("on a tablet", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: true, hasTouch: true });

  test("text copied from a PDF page goes into a text box; without one, paste says that it takes a keyboard", async ({
    page,
  }, testInfo) => {
    await openWithClipboard(page, testInfo, "formular.pdf");
    await pdfTool(page, "Auswählen").click();
    const heading = await pagePoint(page, 120, 766);
    await page.mouse.dblclick(heading.x, heading.y);
    await expect.poll(() => markedText(page)).toBe("Auftragsformular");
    await chooseFromMenu(page, "Kopieren");
    await chooseFromMenu(page, "Einfügen");
    await expect(touchHint(page)).toBeVisible();
    await expect(touchHint(page)).toBeHidden();

    await beginTextBox(page);
    await chooseFromMenu(page, "Einfügen");
    await expect.poll(() => wholeText(page)).toContain("Auftragsformular");
    await expect(touchHint(page)).toBeHidden();
  });

  test("text copied from a text box of a PDF has no place to go once the box is closed", async ({
    page,
  }, testInfo) => {
    await openWithClipboard(page, testInfo, "formular.pdf");
    await beginTextBox(page);
    await page.keyboard.press("ControlOrMeta+a");
    await expect.poll(() => markedText(page)).toBe("Feld");
    await chooseFromMenu(page, "Kopieren");
    const besides = await pagePoint(page, 40, 800);
    await page.mouse.click(besides.x, besides.y);
    await chooseFromMenu(page, "Einfügen");
    await expect(touchHint(page)).toBeVisible();
  });
});
