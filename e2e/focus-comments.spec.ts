import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  storedXml,
  upload,
} from "./app";
import { paragraphTexts, partXml } from "./docx";

/**
 * Wo Cursor und Fokus nach einem Kommentar stehen (#306), dort, wo die Engine sich je nach Stelle
 * verschieden verhält. Der übliche Ablauf: focus-menus.spec.ts.
 */

const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);
const frame = (page: Page) => page.getByTestId("engine-frame");
const engineInput = (page: Page) => page.frameLocator('[data-testid="engine-frame"]').locator("#area_id");
const menuTitle = (page: Page, name: string) =>
  page.getByRole("menubar").getByRole("menuitem", { name, exact: true });
const panel = (page: Page) => page.getByRole("complementary");

const open = async (page: Page, testInfo: TestInfo, path: string, name = path): Promise<string> => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, testFile(path), name);
  await openDocument(page, name, errors);
  return openFileId(page);
};

/** Klickt in die Folie, `down` als Anteil der Höhe; links liegen die Miniaturen. */
const clickSlide = async (page: Page, down: number) => {
  const box = await frame(page).boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  await frame(page).click({ position: { x: 260 + (box.width - 260) / 2, y: box.height * down } });
};

const comment = async (page: Page) => {
  await menuTitle(page, "Einfügen").click();
  await page.getByRole("menuitem", { name: "Kommentar" }).click();
  await panel(page).getByRole("textbox").first().fill("Bitte prüfen");
  await page.keyboard.press("Control+Enter");
  await expect(panel(page).getByText("Bitte prüfen")).toBeVisible();
  await expect(engineInput(page)).toBeFocused();
};

const slideXml = async (page: Page, fileId: string) =>
  partXml(await storedDocx(page, fileId), "ppt/slides/slide1.xml");
const slideText = (xml: string) => [...xml.matchAll(/<a:t>([^<]*)/g)].map(([, text]) => text).join("");
/** Der Text der Tabellenzellen, die einen haben. */
const filledCells = (xml: string) =>
  [...xml.matchAll(/<a:tc[ >][\s\S]*?<\/a:tc>/g)]
    .map(([cell]) => slideText(cell))
    .filter((text) => text !== "");

test("typing after a comment stays in the slide's table cell", async ({ page }, testInfo) => {
  const file = "predefined-table-style.pptx";
  const fileId = await open(page, testInfo, `fidelity/${file}`, file);
  await clickSlide(page, 0.45);
  await page.keyboard.type("Eins");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Zwei");
  // Zurück in die Zelle; die Engine markiert dabei ihren Inhalt samt Absatzende.
  await page.keyboard.press("Shift+Tab");
  await comment(page);
  await page.keyboard.type("Neu");
  await save(page);
  expect(filledCells(await slideXml(page, fileId))).toEqual(["EinsNeu", "Zwei"]);
});

for (const { way, select } of [
  {
    way: "the mouse",
    select: async (page: Page) => {
      const box = await frame(page).boundingBox();
      if (!box) throw new Error("The engine frame is not visible.");
      // Von „Eins“ nach „Zwei“, die Zelle rechts daneben.
      await page.mouse.move(box.x + 780, box.y + box.height * 0.45);
      await page.mouse.down();
      await page.mouse.move(box.x + 900, box.y + box.height * 0.45, { steps: 10 });
      await page.mouse.up();
    },
  },
  {
    way: "the keyboard",
    select: async (page: Page) => {
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("ArrowLeft");
      // Vier Buchstaben und das Absatzende, dann die Zelle daneben.
      for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+ArrowRight");
    },
  },
])
  test(`typing after a comment on cells of a slide's table selected with ${way} keeps their text`, async ({
    page,
  }, testInfo) => {
    const file = "predefined-table-style.pptx";
    const fileId = await open(page, testInfo, `fidelity/${file}`, file);
    await clickSlide(page, 0.45);
    await page.keyboard.type("Eins");
    await page.keyboard.press("Tab");
    await page.keyboard.type("Zwei");
    await select(page);
    await comment(page);
    await page.keyboard.type("Neu");
    await save(page);
    // Am Ende der letzten markierten Zelle, wie in einer Tabelle im Textdokument.
    expect(filledCells(await slideXml(page, fileId))).toEqual(["Eins", "ZweiNeu"]);
  });

test("a comment on a selected frame leaves it in place", async ({ page }, testInfo) => {
  const fileId = await open(page, testInfo, "vortrag.pptx");
  await clickSlide(page, 0.4);
  await page.keyboard.press("Escape");
  await comment(page);
  await save(page);
  // Der Titel hat seinen Ort aus dem Layout; verschoben bekäme er einen eigenen.
  const offsets = [...(await slideXml(page, fileId)).matchAll(/<a:off x="(-?\d+)" y="(-?\d+)"/g)];
  expect(offsets.map(([, x, y]) => [x, y])).toEqual([["0", "0"]]);
});

test("typing after a comment on an empty line stays there", async ({ page }, testInfo) => {
  const fileId = await open(page, testInfo, "hello.docx");
  await frame(page).click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  await comment(page);
  await page.keyboard.type("Neu");
  await save(page);
  expect(paragraphTexts(await storedXml(page, fileId))).toEqual([
    "Neu",
    "Hallo Schreibzeug",
    "Zweiter Absatz mit kursivem Text.",
  ]);
});

test("comments opened and closed with the keyboard give the focus back to their button", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, "hello.docx");
  const button = page.getByRole("banner").getByRole("button", { name: /^Kommentare/ });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
  await panel(page).getByRole("button", { name: "Kommentare schließen" }).focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toHaveCount(0);
  await expect(button).toBeFocused();
});
