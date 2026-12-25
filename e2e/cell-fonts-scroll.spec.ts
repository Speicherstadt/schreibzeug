import { expect } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openOwnFolder } from "./app";
import { formulaBar, goTo, nameBox } from "./sheet";
import { test } from "./test";

test("a click after scrolling selects the cell under the pointer, although a font still loads", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Neu");
  await expectEditorReady(page, errors);
  // So weit reicht das Blatt, damit es etwas zu rollen gibt.
  await goTo(page, "E60");
  await page.keyboard.type("Ende");
  await page.keyboard.press("Enter");
  const at = { x: 300, y: 300 };
  const frame = page.getByTestId("engine-frame");
  const scroll = async () => {
    await page.mouse.move(500, 500);
    for (const _ of Array(10)) {
      await page.mouse.wheel(0, 300);
      await page.waitForTimeout(60);
    }
    await page.waitForTimeout(300);
  };
  // Welche Zelle dort nach dem Rollen steht, sagt derselbe Klick, solange nichts lädt.
  await goTo(page, "B2");
  await scroll();
  await frame.click({ position: at });
  await expect(nameBox(page)).not.toHaveValue("B2");
  const cell = await nameBox(page).inputValue();

  await goTo(page, "B2");
  await page.route(/\/fonts\/\d+/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    await route.continue();
  });
  await page.keyboard.type("野ab");
  await page.keyboard.press("Enter");
  await scroll();
  await frame.click({ position: at });
  await page.keyboard.type("dort");
  await page.keyboard.press("Tab");
  await goTo(page, cell);
  await expect(formulaBar(page)).toHaveValue("dort");
});
