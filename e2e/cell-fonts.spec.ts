import { expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
} from "./app";
import { partXml } from "./docx";
import { formulaBar, goTo, nameBox } from "./sheet";

/**
 * Für das erste 野 in einer Tabelle lädt die Engine eine Schrift und nimmt so lange nichts an (#544). Was man
 * in der Zeit tippt und klickt, wartet (held-input.ts).
 */

const openNew = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Neu");
  await expectEditorReady(page, errors);
  await goTo(page, "B2");
};

/** Jede Schrift kommt erst nach einer halben Sekunde: Alles danach fällt sicher in die Ladezeit. */
const slowFonts = (page: Page) =>
  page.route(/\/fonts\//, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });

/** Die Texte der gespeicherten Tabelle mit ihren Zellen. */
const storedCells = async (page: Page) => {
  await save(page);
  const file = await storedDocx(page, openFileId(page));
  const texts = [...partXml(file, "xl/sharedStrings.xml").matchAll(/<si>(.*?)<\/si>/g)].map(([, si = ""]) =>
    [...si.matchAll(/<t[^>]*>([^<]*)/g)].map(([, text]) => text).join(""),
  );
  const cells = partXml(file, "xl/worksheets/sheet1.xml").matchAll(/<c r="(\w+)"[^>]*t="s"[^>]*><v>(\d+)/g);
  return Object.fromEntries([...cells].map(([, cell, index]) => [cell, texts[Number(index)]]));
};

for (const delay of [0, 80])
  test(`cells keep what is typed while a font loads, ${delay} ms a key`, async ({ page }, testInfo) => {
    await openNew(page, testInfo);
    for (const text of ["Ort 野 neu", "unten"]) {
      await page.keyboard.type(text, { delay });
      await page.keyboard.press("Enter");
    }
    expect(await storedCells(page)).toEqual({ B2: "Ort 野 neu", B3: "unten" });
  });

test("Backspace, Tab, arrows and Escape keep their order", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  await slowFonts(page);
  await page.keyboard.type("野ab");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Tab");
  await page.keyboard.type("rechts");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("weg");
  await page.keyboard.press("Escape");
  await page.keyboard.type("unten");
  await page.keyboard.press("Enter");
  await expect(nameBox(page)).toHaveValue("C4");
  expect(await storedCells(page)).toEqual({ B2: "野a", C2: "rechts", C3: "unten" });
});

test("a click on another cell comes after what was typed before it", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  await slowFonts(page);
  await page.keyboard.type("野ab");
  await page.getByTestId("engine-frame").click({ position: { x: 300, y: 300 } });
  await page.keyboard.type("dort");
  await page.keyboard.press("Enter");
  await expect(nameBox(page)).not.toHaveValue("B2");
  const { B2, ...rest } = await storedCells(page);
  expect(B2).toBe("野ab");
  expect(Object.values(rest)).toEqual(["dort"]);
});

test("the name box and another sheet wait for what was typed before", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  await slowFonts(page);
  await page.keyboard.type("野ab");
  await goTo(page, "D5");
  await page.keyboard.type("dort");
  await page.keyboard.press("Enter");
  await expect(nameBox(page)).toHaveValue("D6");
  await page.keyboard.type("か");
  await page.getByRole("button", { name: "Blatt hinzufügen" }).click();
  await expect(page.getByRole("tab")).toHaveCount(2);
  expect(await storedCells(page)).toEqual({ B2: "野ab", D5: "dort", D6: "か" });
});

test("the formula bar keeps what is typed while a font loads", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  await slowFonts(page);
  await formulaBar(page).click();
  await page.keyboard.type("Ort 野 neu", { delay: 80 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("unten");
  await page.keyboard.press("Enter");
  await expect(nameBox(page)).toHaveValue("B4");
  expect(await storedCells(page)).toEqual({ B2: "Ort 野 neu", B3: "unten" });
});
