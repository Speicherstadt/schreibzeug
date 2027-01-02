import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { collectErrors, expectEditorReady } from "./app";
import { documentXml, paragraphTexts } from "./docx";
import { E2E_LOCAL_ROOT, E2E_LOCAL_TOKEN, E2E_LOCAL_URL } from "./local";

/**
 * Was die Desktop-App tut, bevor sie ein Fenster schließt, endet oder einen anderen Ordner zeigt
 * (apps/desktop src-tauri/src/asking.rs): Sie fragt die Seite, bis das Fenster zugehen darf.
 */
test.use({ baseURL: E2E_LOCAL_URL });

const openInApp = async (page: Page, name: string, bytes: Buffer | string) => {
  // Je Test einer: Zwei Tests mit derselben Datei laufen nebeneinander und schrieben sonst ineinander.
  const folder = `Beenden ${test.info().testId} ${test.info().retry}`;
  await mkdir(join(E2E_LOCAL_ROOT, folder), { recursive: true });
  await writeFile(join(E2E_LOCAL_ROOT, folder, name), bytes);
  await page.addInitScript(() => Object.assign(window, { schreibzeugDesktop: true }));
  await page.goto(`/api/local/unlock?token=${E2E_LOCAL_TOKEN}`);
  await page.getByRole("link", { name: folder, exact: true }).click();
  await page.getByRole("link", { name, exact: true }).click();
  await expectEditorReady(page, collectErrors(page));
  return join(E2E_LOCAL_ROOT, folder, name);
};

const mayClose = (page: Page) =>
  page.evaluate(() => (window as { schreibzeugMayClose?: () => unknown }).schreibzeugMayClose?.());

test("ein Dokument ist gespeichert, bevor sein Fenster zugeht, auch direkt nach dem Tippen (#728)", async ({
  page,
}) => {
  const hello = await readFile(join(import.meta.dirname, "../test-files/hello.docx"));
  const file = await openInApp(page, "hello.docx", hello);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("Zuletzt. ");
  expect(await mayClose(page)).toBe(false);
  await expect.poll(() => mayClose(page)).toBe(true);
  expect(paragraphTexts(documentXml(await readFile(file))).join("|")).toContain("Zuletzt. Hallo Schreibzeug");
});

test("auch eine Textdatei ist gespeichert, bevor ihr Fenster zugeht (#728)", async ({ page }) => {
  const file = await openInApp(page, "Notiz.txt", "alt");
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("Zuletzt. ");
  expect(await mayClose(page)).toBe(false);
  await expect.poll(() => mayClose(page)).toBe(true);
  expect(await readFile(file, "utf8")).toBe("Zuletzt. alt");
});

test("scheitert das Speichern, fragt das Fenster: bleiben oder ohne Speichern gehen (#744)", async ({
  page,
}) => {
  const hello = await readFile(join(import.meta.dirname, "../test-files/hello.docx"));
  const file = await openInApp(page, "hello.docx", hello);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("Zuletzt. ");
  // Wie eine volle Platte: Der Server lehnt jedes Speichern ab.
  await page.route("**/content", (route) =>
    route.request().method() === "PUT" ? route.fulfill({ status: 507, json: {} }) : route.continue(),
  );
  await expect.poll(() => mayClose(page)).toBe("asking");
  const dialog = page.getByRole("dialog", { name: "Noch nicht gespeichert" });
  await dialog.getByRole("button", { name: "Bleiben" }).click();
  expect(await mayClose(page)).toBe("stays");
  await expect(dialog).toBeHidden();

  await expect.poll(() => mayClose(page)).toBe("asking");
  await dialog.getByRole("button", { name: "Ohne Speichern schließen" }).click();
  await expect.poll(() => mayClose(page)).toBeUndefined();
  await expect(page.getByTestId("engine-frame")).toHaveCount(0);
  expect(await readFile(file)).toEqual(hello);
});
