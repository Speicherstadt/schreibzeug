import { expect } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openOwnFolder } from "./app";
import { cuttableConnection } from "./connection";
import { formulaBar, goTo, nameBox } from "./sheet";
import { test } from "./test";

/**
 * Eine offene Zelle nimmt auch ohne Verbindung Text an (cell-focus.ts lockFormulaBarWhileViewing). Was nur auf seine
 * Schrift wartet, gehört noch hinein, wenn die Verbindung in der Zeit abreißt (#544).
 */
test("text waiting for its font gets into the open cell although the connection drops", async ({
  page,
}, testInfo) => {
  const connection = await cuttableConnection(page);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Neu");
  await expectEditorReady(page, errors);
  const fonts = Promise.withResolvers<void>();
  await page.route(/\/fonts\/\d+/, async (route) => {
    await fonts.promise;
    await route.continue();
  });
  await goTo(page, "B8");
  await page.keyboard.type("Ort 漢字");
  await page.keyboard.press("Enter");
  await connection.cut();
  fonts.resolve();
  await expect(formulaBar(page)).toHaveValue("Ort 漢字");
  await expect(nameBox(page)).toHaveValue("B8");
  await connection.restore();
  await page.getByTestId("engine-frame").click({ position: { x: 300, y: 300 } });
  await goTo(page, "B8");
  await expect(formulaBar(page)).toHaveValue("Ort 漢字");
});

test("the formula bar still takes text after the connection drops while Enter waits for a font", async ({
  page,
}, testInfo) => {
  const connection = await cuttableConnection(page);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Neu");
  await expectEditorReady(page, errors);
  const fonts = Promise.withResolvers<void>();
  await page.route(/\/fonts\/\d+/, async (route) => {
    await fonts.promise;
    await route.continue();
  });
  await goTo(page, "B8");
  await formulaBar(page).click();
  await page.keyboard.type("Ort 野");
  await page.keyboard.press("Enter");
  await connection.cut();
  fonts.resolve();
  // Das Enter fällt ohne Verbindung weg, die Zelle bleibt in der Leiste offen.
  await page.keyboard.type(" neu");
  await expect(formulaBar(page)).toHaveValue("Ort 野 neu");
  await connection.restore();
  await page.keyboard.press("Enter");
  await expect(nameBox(page)).toHaveValue("B9");
  await goTo(page, "B8");
  await expect(formulaBar(page)).toHaveValue("Ort 野 neu");
});
