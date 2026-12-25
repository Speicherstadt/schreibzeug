import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test, type WebSocketRoute } from "@playwright/test";
import { expectEditorReady, openDocument, openFileId, openOwnFolder, save, upload } from "./app";
import { secondPerson, shareWith } from "./share";
import { formulaBar, goTo } from "./sheet";

/** Wer eine Tabelle nur ansieht, liest und kopiert in der Formelleiste, tippt dort aber nichts (#483). */

const preise = join(import.meta.dirname, "../test-files/preise.xlsx");

const openPreise = async (page: Page, testInfo: TestInfo): Promise<string> => {
  await openOwnFolder(page, testInfo);
  await upload(page, preise, "preise.xlsx");
  await openDocument(page, "preise.xlsx", []);
  return openFileId(page);
};

const typeIntoBar = async (page: Page) => {
  await goTo(page, "A1");
  await expect(formulaBar(page)).toHaveValue("Artikel");
  await formulaBar(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type("xyz");
};

test("a viewer reads and copies in the formula bar but types nothing, until they may edit", async ({
  page,
  browser,
}, testInfo) => {
  const fileId = await openPreise(page, testInfo);
  const ben = await secondPerson(browser, testInfo);
  await shareWith(page, ben.email, "Darf ansehen");
  await ben.page.goto(`/edit/${fileId}`);
  await expectEditorReady(ben.page, []);
  await typeIntoBar(ben.page);
  await expect(formulaBar(ben.page)).toHaveValue("Artikel");
  await expect(formulaBar(ben.page)).not.toBeEditable();
  await formulaBar(ben.page).selectText();
  await ben.page.keyboard.press("Control+c");
  await ben.page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  expect(await ben.page.evaluate(() => navigator.clipboard.readText())).toBe("Artikel");

  await shareWith(page, ben.email, "Darf bearbeiten");
  await ben.page.reload();
  await expectEditorReady(ben.page, []);
  await typeIntoBar(ben.page);
  await ben.page.keyboard.press("Enter");
  await goTo(ben.page, "A1");
  await expect(formulaBar(ben.page)).toHaveValue("Artikelxyz");
  await ben.page.context().close();
});

test("in an older version nothing can be typed into the formula bar", async ({ page }, testInfo) => {
  const fileId = await openPreise(page, testInfo);
  await goTo(page, "F9");
  await page.keyboard.type("Neu");
  await page.keyboard.press("Enter");
  await save(page);
  await page.goto(`/edit/${fileId}?version=1`);
  await expectEditorReady(page, []);
  await typeIntoBar(page);
  await expect(formulaBar(page)).toHaveValue("Artikel");
  await expect(formulaBar(page)).not.toBeEditable();
});

/** Führt die Verbindung zum Relay durch den Test, der sie trennt und erst auf Wunsch wieder zulässt. */
const cuttableConnection = async (page: Page) => {
  const links: WebSocketRoute[] = [];
  const network = { up: true };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    if (!network.up) return void socket.close();
    socket.connectToServer();
    links.push(socket);
  });
  const status = page.getByTestId("editor-status");
  const allow = () => {
    network.up = true;
  };
  return {
    allow,
    cut: async () => {
      network.up = false;
      await links.at(-1)?.close();
      await expect(status).toHaveAttribute("data-connected", "false");
    },
    restore: async () => {
      allow();
      await expect(status).toHaveAttribute("data-connected", "true", { timeout: 40_000 });
    },
  };
};

test("without a connection the formula bar takes nothing, and once it is back everything", async ({
  page,
}, testInfo) => {
  const connection = await cuttableConnection(page);
  await openPreise(page, testInfo);
  await goTo(page, "A1");
  await connection.cut();
  await formulaBar(page).click();
  await page.keyboard.type("xyz");
  await expect(formulaBar(page)).toHaveValue("Artikel");

  // Der Fokus steht noch in der Leiste: Die nächste Eingabe gehört der Zelle.
  await connection.restore();
  await page.keyboard.press("End");
  await page.keyboard.type("abc");
  await page.keyboard.press("Enter");
  await goTo(page, "A1");
  await expect(formulaBar(page)).toHaveValue("Artikelabc");
});

test("what is typed into a cell while the connection drops is not lost", async ({ page }, testInfo) => {
  const connection = await cuttableConnection(page);
  await openPreise(page, testInfo);
  await goTo(page, "A1");
  await formulaBar(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type("eins");
  await connection.cut();
  await page.keyboard.type("zwei");
  await connection.restore();
  await page.keyboard.type("drei");
  await page.keyboard.press("Enter");
  await goTo(page, "A1");
  await expect(formulaBar(page)).toHaveValue("Artikeleinszweidrei");
});

test("the formula bar stays locked when editing is over after the connection was down", async ({
  page,
}, testInfo) => {
  const connection = await cuttableConnection(page);
  const fileId = await openPreise(page, testInfo);
  await goTo(page, "A1");
  await connection.cut();
  await formulaBar(page).click();
  // Eine neue Version von außen: Die Sitzung lässt sich nicht fortsetzen, die Engine bleibt beim Ansehen.
  const stored = await page.request.put(`/api/files/${fileId}/content`, {
    multipart: {
      file: { name: "preise.xlsx", mimeType: "application/octet-stream", buffer: readFileSync(preise) },
    },
  });
  expect(stored.ok(), await stored.text()).toBe(true);
  connection.allow();
  await expect(page.getByTestId("editor-status")).toContainText("Bearbeiten beendet", { timeout: 40_000 });
  await page.keyboard.type("xyz");
  await expect(formulaBar(page)).toHaveValue("Artikel");
  await expect(formulaBar(page)).not.toBeEditable();
});

test("what is typed while the connection is down counts, even if nothing follows once it is back", async ({
  page,
}, testInfo) => {
  const connection = await cuttableConnection(page);
  await openPreise(page, testInfo);
  await goTo(page, "A1");
  await formulaBar(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type("eins");
  await connection.cut();
  await page.keyboard.type("zwei");
  await connection.restore();
  await page.keyboard.press("Enter");
  await goTo(page, "A1");
  await expect(formulaBar(page)).toHaveValue("Artikeleinszwei");
});

test("once the connection is back, a focused formula bar does not hold the cell for others", async ({
  page,
  browser,
}, testInfo) => {
  const connection = await cuttableConnection(page);
  const fileId = await openPreise(page, testInfo);
  const ben = await secondPerson(browser, testInfo);
  await shareWith(page, ben.email, "Darf bearbeiten");
  await ben.page.goto(`/edit/${fileId}`);
  await expectEditorReady(ben.page, []);
  await goTo(page, "A1");
  await connection.cut();
  await formulaBar(page).click();
  await connection.restore();
  await expect(formulaBar(page)).toBeEditable();

  // Ben schreibt in dieselbe Zelle, in der Anna nur den Fokus hat.
  await typeIntoBar(ben.page);
  await ben.page.keyboard.press("Enter");
  await goTo(ben.page, "A1");
  await expect(formulaBar(ben.page)).toHaveValue("Artikelxyz");
  await expect(formulaBar(page)).toHaveValue("Artikelxyz");
  await ben.page.context().close();
});

test("once the connection is back, typing replaces what is selected in the formula bar", async ({
  page,
}, testInfo) => {
  const connection = await cuttableConnection(page);
  await openPreise(page, testInfo);
  await goTo(page, "A1");
  await connection.cut();
  await formulaBar(page).click();
  await formulaBar(page).selectText();
  await connection.restore();
  await page.keyboard.type("Ware");
  await page.keyboard.press("Enter");
  await goTo(page, "A1");
  await expect(formulaBar(page)).toHaveValue("Ware");
});

for (const isSelected of [false, true]) {
  const what = isSelected ? "with its text selected" : "with only the caret in it";
  test(`once the connection is back, Enter in the formula bar ${what} leaves the cell as it is`, async ({
    page,
  }, testInfo) => {
    const connection = await cuttableConnection(page);
    await openPreise(page, testInfo);
    await goTo(page, "A1");
    await connection.cut();
    await formulaBar(page).click();
    if (isSelected) await formulaBar(page).selectText();
    await connection.restore();
    await expect(formulaBar(page)).toBeEditable();
    await page.keyboard.press("Enter");
    // Eine andere Zelle: Was bis dahin offen ist, übernimmt die Engine.
    await goTo(page, "J30");
    await expect(formulaBar(page)).toHaveValue("");
    await goTo(page, "A1");
    await expect(formulaBar(page)).toHaveValue("Artikel");
  });
}
