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
 * nicht ändern, sonst steht der Inhalt nach Strg+V doppelt da.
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

/** Kopiert die Überschrift und beginnt ein Textfeld, in dem „Feld“ steht. */
const copyHeadingIntoTextBox = async (page: Page) => {
  await pdfTool(page, "Auswählen").click();
  const heading = await pagePoint(page, 120, 766);
  await page.mouse.dblclick(heading.x, heading.y);
  await expect.poll(() => markedText(page)).toBe("Auftragsformular");
  await page.keyboard.press("ControlOrMeta+c");
  await pdfTool(page, "Textfeld").click();
  // Es liegt mitten im sichtbaren Teil der Seite (pdf/src/document.js AddFreeTextAnnot).
  const box = await page.getByTestId("engine-frame").boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const top = await pagePoint(page, 595 / 2, 842);
  await page.mouse.click(top.x, (top.y + box.y + box.height) / 2);
  await page.keyboard.type("Feld", { delay: 100 });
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
