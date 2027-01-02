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

test("woran das Hochladen scheitert, sagen die Rückfrage und danach die Liste (#784)", async ({ page }) => {
  const folder = `Hochladen ${test.info().testId} ${test.info().retry}`;
  await mkdir(join(E2E_LOCAL_ROOT, folder), { recursive: true });
  await page.addInitScript(() => Object.assign(window, { schreibzeugDesktop: true }));
  await page.goto(`/api/local/unlock?token=${E2E_LOCAL_TOKEN}`);
  await page.getByRole("link", { name: folder, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(folder);
  // Die Antworten des lokalen Servers nachgestellt: Im Container der CI gelten Rechte nicht (root).
  const refusals = [
    { status: 403, json: { error: { kind: "forbidden", code: "folder_read_only", message: "x" } } },
    { status: 500, json: { error: { kind: "internal", code: "disk_full", message: "x" } } },
  ];
  const gate = Promise.withResolvers<void>();
  await page.route("**/api/files", async (route) => {
    await gate.promise;
    await route.fulfill(refusals.shift() ?? { status: 500 });
  });
  await page
    .getByTestId("upload-input")
    .setInputFiles(
      ["eins.txt", "zwei.txt"].map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from(name) })),
    );
  await expect(page.getByText("2 Dateien werden hochgeladen …").first()).toBeVisible();
  expect(await mayClose(page)).toBe("asking");
  gate.resolve();
  const text =
    "Nicht hochgeladen: eins.txt: Der Ordner ist schreibgeschützt. Du darfst darin nichts ändern. zwei.txt: Auf dem Laufwerk ist kein Platz mehr.";
  await expect(page.getByRole("dialog")).toContainText(text);
  await page.getByRole("button", { name: "Bleiben" }).click();
  await expect(page.getByRole("alert")).toContainText(text);
});
