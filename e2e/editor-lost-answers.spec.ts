import { readFile } from "node:fs/promises";
import { expect, type Page, type Route, type TestInfo, test } from "@playwright/test";
import { collectErrors, openDocument, openOwnFolder, row, upload } from "./app";

/** Der Editor, wenn beim Umbenennen, Kopieren oder Anlegen nur die Antwort verloren geht (api/lost.ts). */

const alertOf = (page: Page) => page.locator("header").getByRole("alert");
const titleOf = (page: Page) => page.getByRole("textbox", { name: "Dateiname" });

const openHello = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/hello.docx", "hello.docx");
  const id = (await row(page, "hello.docx").getAttribute("data-id")) ?? "";
  await openDocument(page, "hello.docx", errors);
  return id;
};

const nameOnServer = async (page: Page, id: string) =>
  ((await (await page.request.get(`/api/nodes/${id}`)).json()) as { name: string }).name;

/** „Neu“ kommt beim Server an, aber keine Antwort und auch keine neue Liste. */
const renameUnheard = async (page: Page) => {
  const held = { isAway: true, sent: 0 };
  await page.route("**/api/nodes/*", async (route) => {
    const isRename = route.request().method() === "PATCH";
    if (isRename) held.sent++;
    if (!held.isAway) return route.fallback();
    if (isRename) await route.fetch();
    await route.abort("connectionreset");
  });
  await titleOf(page).fill("Neu");
  await titleOf(page).press("Enter");
  await expect(alertOf(page)).toBeVisible();
  return held;
};

for (const what of ["copy", "new file"] as const) {
  test(`after a lost answer to a ${what} in the editor the list shows it on the way back`, async ({
    page,
  }, testInfo) => {
    await openHello(page, testInfo);
    await page.getByRole("button", { name: "Zurück" }).click();
    await expect(row(page, "hello.docx")).toBeVisible();
    await page.reload();
    await page.getByRole("link", { name: "hello.docx", exact: true }).click();
    const lose = async (route: Route) => {
      await route.fetch();
      await route.abort("connectionreset");
    };
    await page.route("**/api/files/*/copy", lose);
    await page.route("**/api/files/blank", lose);
    await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
    if (what === "copy") {
      await page.getByRole("menuitem", { name: "Kopie erstellen" }).click();
      await expect(alertOf(page)).toBeVisible();
    } else {
      await page.getByRole("menuitem", { name: "Neue Notiz" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Anlegen und öffnen" }).click();
      await expect(dialog.getByRole("alert")).toBeVisible();
      await dialog.getByRole("button", { name: "Abbrechen" }).click();
    }
    await page.getByRole("button", { name: "Zurück" }).click();
    await expect(row(page, "hello.docx")).toBeVisible();
    await expect(page.locator("tr[data-node]")).toHaveCount(2);
  });
}

test("rename, the same name again without a network does not claim “Nicht umbenannt”", async ({
  page,
}, testInfo) => {
  const id = await openHello(page, testInfo);
  await page.route("**/api/nodes/*", async (route) => {
    if (route.request().method() !== "PATCH") return route.abort("connectionreset");
    await route.fetch();
    await route.abort("connectionreset");
  });
  await titleOf(page).fill("Neu");
  await titleOf(page).press("Enter");
  await expect(alertOf(page)).toBeVisible();
  await page.context().setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await titleOf(page).press("Enter");
  await page.waitForTimeout(1_000);
  const said = await alertOf(page).allTextContents();
  await page.context().setOffline(false);
  expect(await nameOnServer(page, id)).toBe("Neu.docx");
  expect(said.join()).not.toContain("Nicht umbenannt");
});

test("rename, back to the old name after a lost answer holds on the server", async ({ page }, testInfo) => {
  const id = await openHello(page, testInfo);
  const held = await renameUnheard(page);
  held.isAway = false;
  await titleOf(page).fill("hello");
  await titleOf(page).press("Enter");
  await page.waitForTimeout(3_000);
  const said = (await alertOf(page).allTextContents()).join();
  // Entweder heißt sie wieder so, oder die Oberfläche sagt, dass es offen ist.
  expect([await nameOnServer(page, id), said]).toEqual(["hello.docx", ""]);
});

test("going back to the old name after a lost answer says so when the server refuses it", async ({
  page,
}, testInfo) => {
  await openHello(page, testInfo);
  await renameUnheard(page);
  await page.unroute("**/api/nodes/*");
  await page.route("**/api/nodes/*", (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } })
      : route.abort("connectionreset"),
  );
  await titleOf(page).fill("hello");
  await titleOf(page).press("Enter");
  await expect(alertOf(page)).toHaveText("Nicht umbenannt: Gestört.");
});

test("Escape after a lost answer sends nothing", async ({ page }, testInfo) => {
  await openHello(page, testInfo);
  const held = await renameUnheard(page);
  await titleOf(page).press("Escape");
  await expect(alertOf(page)).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(held.sent).toBe(1);
});

test("a new file whose second place gives no answer may have been made", async ({ page }, testInfo) => {
  await openHello(page, testInfo);
  let tries = 0;
  await page.route("**/api/files/blank", (route) => {
    tries++;
    if (tries > 1) return route.abort("connectionreset");
    // Wie bei einer einzeln geteilten Datei: Neben sie darf man nichts legen.
    return route.fulfill({ status: 403, json: { error: { kind: "forbidden", message: "Nein." } } });
  });
  await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
  await page.getByRole("menuitem", { name: "Neue Notiz" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Anlegen und öffnen" }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "Vielleicht hat es trotzdem geklappt.",
  );
  expect(tries).toBe(2);
});

test("the lost answer to a rename in the editor names a long name in short", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  const name = `${"Rahmenvertrag_".repeat(6)}.docx`;
  await page.getByTestId("upload-input").setInputFiles({
    name,
    mimeType: "application/octet-stream",
    buffer: await readFile("test-files/hello.docx"),
  });
  await expect(row(page, name)).toBeVisible();
  await openDocument(page, name, errors);
  await page.route("**/api/nodes/*", (route) =>
    route.request().method() === "PATCH" ? route.abort("connectionreset") : route.fallback(),
  );
  await titleOf(page).fill("Neu");
  await titleOf(page).press("Enter");
  await expect(alertOf(page)).toHaveText(
    "Keine Antwort vom Server: „Rahmenvertrag_Rahm…rtrag_.docx“ ist vielleicht schon umbenannt.",
  );
});
