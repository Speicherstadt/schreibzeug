import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { collectErrors, createFolder, openDocument, openOwnFolder, row, rowAction, upload } from "./app";
import { violations } from "./axe";

/** Was ein Screenreader von Dateiseiten und Menüs erfährt (#190; WCAG 4.1.2, 4.1.3). */

const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);

/**
 * Merkt sich ab jetzt jeden Text der Zeile, die gerade im DOM steht. Käme eine Region erst mit ihrem
 * Text, stünde hier nichts: So hört es auch ein Screenreader.
 */
const listen = (page: Page) =>
  page.evaluate(() => {
    const line = document.querySelector('main [data-testid="page-status"][role="status"]');
    const heard: string[] = [];
    Object.assign(window, { heard });
    if (!line) return;
    new MutationObserver(() => line.textContent && heard.push(line.textContent)).observe(line, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
const heard = (page: Page) => page.evaluate(() => (window as unknown as { heard: string[] }).heard);

const EMPTY = "Dieser Ordner ist leer. Ziehe Dateien hierher oder lege ein Dokument an.";

test("loading, an empty folder and an upload are said in a line that is already there", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFolder(page, "Leer");
  await createFolder(page, "Auch leer");
  // Langsam genug, dass die Seite „Lädt …“ zeigt.
  await page.route("**/api/nodes**", async (route) => {
    await new Promise((done) => setTimeout(done, 400));
    await route.continue();
  });
  await listen(page);
  await page.getByRole("link", { name: "Leer", exact: true }).click();
  await expect(page.getByTestId("node-table-empty")).toBeVisible();
  await expect.poll(() => heard(page)).toEqual(["Lädt …", EMPTY]);

  await listen(page);
  await page.getByTestId("upload-input").setInputFiles([testFile("hello.docx"), testFile("preise.xlsx")]);
  await expect(row(page, "preise.xlsx")).toBeVisible();
  expect(await heard(page)).toEqual(["2 Dateien werden hochgeladen …", "Eine Datei wird hochgeladen …"]);
});

test("a folder that gets empty here is said once, by the focus", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, testFile("hello.docx"), "hello.docx");
  await listen(page);
  await rowAction(page, "hello.docx", "In den Papierkorb");
  await expect(page.getByTestId("node-table-empty")).toBeFocused();
  expect(await heard(page)).toEqual([]);
});

const area = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Bereiche" }).getByRole("link", { name, exact: true }).click();

/**
 * Lässt gelten, dass alles Geladene veraltet ist (main.tsx, `staleTime`), und die Antworten auf sich warten:
 * Eine Liste zeigt dann zuerst, was sie von vorher weiß.
 */
const withOldLists = async (page: Page) => {
  await page.route(/\/api\/(nodes|trash)/, async (route) => {
    await new Promise((done) => setTimeout(done, 400));
    await route.continue();
  });
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 60_000;
  });
};

const trashElsewhere = async (page: Page, folderUrl: string) => {
  const id = new URL(folderUrl).pathname.split("/").at(-1);
  const listing = await (await page.request.get(`/api/nodes?parent=${id}`)).json();
  const response = await page.request.post(`/api/nodes/${listing.children[0].id}/trash`);
  expect(response.ok()).toBe(true);
};

test("a list that was empty before is not called empty when it no longer is", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, testFile("hello.docx"), "hello.docx");
  const folderUrl = page.url();
  await area(page, "Papierkorb");
  await expect(page.getByTestId("node-table-empty")).toBeVisible();
  await area(page, "Zuletzt");
  await expect(row(page, "hello.docx")).toBeVisible();
  await trashElsewhere(page, folderUrl);
  await withOldLists(page);
  await listen(page);
  await area(page, "Papierkorb");
  await expect(row(page, "hello.docx")).toBeVisible();
  expect(await heard(page)).toEqual([]);
});

test("a list that became empty elsewhere is called empty", async ({ page }, testInfo) => {
  const folder = await openOwnFolder(page, testInfo);
  await upload(page, testFile("hello.docx"), "hello.docx");
  const folderUrl = page.url();
  await area(page, "Meine Dateien");
  await expect(row(page, folder)).toBeVisible();
  await trashElsewhere(page, folderUrl);
  await withOldLists(page);
  await listen(page);
  await page.getByRole("link", { name: folder, exact: true }).click();
  await expect(page.getByTestId("node-table-empty")).toBeVisible();
  await expect.poll(() => heard(page)).toEqual([EMPTY]);
});

test("a menu says which of its entries are a choice", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, testFile("formular.pdf"), "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  await page.getByRole("menubar").getByRole("menuitem", { name: "Ansicht", exact: true }).click();
  const menu = page.getByRole("menu", { name: "Ansicht" });
  const tool = menu.getByRole("group", { name: "Werkzeug" });
  await expect(tool.getByRole("menuitemradio", { name: "Auswählen", checked: true })).toBeVisible();
  await expect(tool.getByRole("menuitemradio", { checked: false })).toHaveCount(1);
  await expect(menu.getByRole("group", { name: "Zoom" }).getByRole("menuitemradio")).toHaveCount(6);
  await expect(menu.getByRole("menuitemcheckbox")).toHaveCount(0);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    expect(await violations(page, "header")).toEqual([]);
  }
});

test("a second upload during the first counts on", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  const waiting: (() => void)[] = [];
  await page.route("**/api/files", async (route) => {
    await new Promise<void>((done) => waiting.push(done));
    await route.continue();
  });
  const finishOne = async () => {
    await expect.poll(() => waiting.length).toBeGreaterThan(0);
    waiting.shift()?.();
  };
  await listen(page);
  const input = page.getByTestId("upload-input");
  await input.setInputFiles([testFile("hello.docx"), testFile("preise.xlsx")]);
  await input.setInputFiles([testFile("formular.pdf")]);
  const texts = [
    "2 Dateien werden hochgeladen …",
    "3 Dateien werden hochgeladen …",
    "2 Dateien werden hochgeladen …",
    "Eine Datei wird hochgeladen …",
  ];
  await expect.poll(() => heard(page)).toEqual(texts.slice(0, 2));
  await finishOne();
  await expect.poll(() => heard(page)).toEqual(texts.slice(0, 3));
  await finishOne();
  await expect.poll(() => heard(page)).toEqual(texts);
  await finishOne();
  for (const name of ["hello.docx", "preise.xlsx", "formular.pdf"])
    await expect(row(page, name)).toBeVisible();
  expect(await heard(page)).toEqual(texts);
  await expect(page.getByText(/hochgeladen …/)).toHaveCount(0);
});

test("a new account's lists say that they are empty", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  for (const [name, text] of [
    ["Zuletzt", "Noch keine Dateien. Lade etwas hoch oder lege ein Dokument an."],
    ["Für mich freigegeben", "Noch hat niemand etwas mit dir geteilt."],
    ["Papierkorb", "Der Papierkorb ist leer."],
  ] as const) {
    await listen(page);
    await area(page, name);
    await expect(page.getByTestId("node-table-empty")).toHaveText(text);
    await expect.poll(async () => (await heard(page)).filter((each) => each === text), name).toEqual([text]);
  }
});
