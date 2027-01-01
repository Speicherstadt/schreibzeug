import { expect, type Page, type TestInfo } from "@playwright/test";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openAs,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
} from "./app";
import { partXml } from "./docx";
import { formulaBar, goTo, nameBox } from "./sheet";
import { test } from "./test";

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

test("an emoji typed in several steps stays whole while its font loads", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  await slowFonts(page);
  // Je Zeichen ein Ereignis: Hand und Hautfarbe, die beiden Buchstaben der Flagge, die Personen der Familie.
  const emoji = ["👍🏽", "🇩🇪", "👨‍👩‍👧"];
  for (const text of emoji) {
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  }
  await expect(nameBox(page)).toHaveValue("B5");
  expect(await storedCells(page)).toEqual({ B2: emoji[0], B3: emoji[1], B4: emoji[2] });
});

test("the selection still moves after a cell was left while a font loads", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openNew(page, testInfo);
  await goTo(page, "D2");
  await page.keyboard.type("=B2*C2");
  await page.keyboard.press("Enter");
  await slowFonts(page);
  for (const [cell, write] of [
    ["A1", () => page.keyboard.type("漢字")],
    [
      "A3",
      () =>
        formulaBar(page)
          .click()
          .then(() => page.keyboard.type("한글")),
    ],
  ] as const) {
    await goTo(page, cell);
    await write();
    await page.keyboard.press("Enter");
    await goTo(page, "D2");
    await expect(formulaBar(page)).toHaveValue("=B2*C2");
    await goTo(page, "B5");
    await expect(nameBox(page)).toHaveValue("B5");
    await expect(formulaBar(page)).toHaveValue("");
  }
  expect(errors).toEqual([]);
  expect(await storedCells(page)).toMatchObject({ A1: "漢字", A3: "한글" });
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

test("undo comes after what was typed before, and a mistyped reference stays to be corrected", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo);
  await page.keyboard.type("vor");
  await page.keyboard.press("Enter");
  await goTo(page, "D5");
  await slowFonts(page);
  await page.keyboard.type("野ab");
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await nameBox(page).fill("quatsch!");
  await nameBox(page).press("Enter");
  await expect(nameBox(page)).toBeFocused();
  await expect(nameBox(page)).toHaveValue("quatsch!");
  expect((await storedCells(page)).B2).toBe("vor");
});

test("a sheet clicked shows once what was typed before is there", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  await page.getByRole("button", { name: "Blatt hinzufügen" }).click();
  await expect(page.getByRole("tab")).toHaveCount(2);
  await goTo(page, "B2");
  await slowFonts(page);
  await page.keyboard.type("野ab");
  await page.getByRole("tab").first().click();
  await expect(page.getByRole("tab").first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await page.getByRole("tab").last().click();
  await goTo(page, "B2");
  await expect(formulaBar(page)).toHaveValue("野ab");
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

test("a line break the engine drops does not get into a cell someone else is editing", async ({
  page,
  browser,
}, testInfo) => {
  await openNew(page, testInfo);
  const { page: ben } = await openAs(browser, page.url(), testInfo);
  await goTo(ben, "B2");
  await ben.keyboard.type("Ben");
  await page.bringToFront();
  await goTo(page, "B2");
  await page.keyboard.type("hallo", { delay: 50 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("unten");
  await page.keyboard.press("Enter");
  await goTo(page, "B3");
  await expect(formulaBar(page)).toHaveValue("unten");
});

test("a click into the formula bar after Enter goes on in the next cell, and does not replace it", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo);
  await goTo(page, "B3");
  await page.keyboard.type("steht schon da");
  await page.keyboard.press("Enter");
  await goTo(page, "B2");
  await slowFonts(page);
  await formulaBar(page).click();
  await page.keyboard.type("野");
  await page.keyboard.press("Enter");
  await formulaBar(page).click();
  await page.keyboard.type("X");
  await page.keyboard.press("Enter");
  await expect(nameBox(page)).toHaveValue("B4");
  expect(await storedCells(page)).toEqual({ B2: "野", B3: "steht schon daX" });
});
