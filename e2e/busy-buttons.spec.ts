import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  createFolder,
  credentialsFor,
  openDocument,
  openOwnFolder,
  row,
  signUp,
  upload,
} from "./app";
import { violations } from "./axe";

/**
 * Knöpfe, die sich sperren, behalten den Tastaturfokus (WCAG 2.2, 2.4.3; #298): beim Senden, nach
 * einem Fehler, und wenn es nichts mehr rückgängig zu machen gibt.
 */

const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);

/** Hält die Antwort auf `method url` zurück, bis `fail` läuft; dann scheitert sie. Zählt die Anfragen. */
const holdAndFail = async (page: Page, method: string, url: string) => {
  const seen = { requests: 0 };
  let fail = () => {};
  const released = new Promise<void>((resolve) => {
    fail = resolve;
  });
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    seen.requests += 1;
    await released;
    await route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } });
  });
  return { seen, fail };
};

/** Sendet mit der Tastatur, drückt beim Warten alles, was sonst noch einmal sendete, und lässt es scheitern. */
const expectFocusKept = async (
  page: Page,
  { button, field, request }: { button: Locator; field: Locator; request: [method: string, url: string] },
) => {
  const { seen, fail } = await holdAndFail(page, ...request);
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toBeDisabled();
  await expect(button).toBeFocused();
  await expect(button).toHaveCSS("opacity", "0.4");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  // `force`: Playwright wartete sonst, bis der Knopf nicht mehr `aria-disabled` ist.
  await button.click({ force: true });
  await expect(button).toHaveCSS("opacity", "0.4");
  await field.press("Enter");
  await button.focus();
  fail();
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveText("Gestört.");
  await expect(button).toBeEnabled();
  await expect(button).toBeFocused();
  expect(seen.requests).toBe(1);
};

test("sharing keeps the focus on the button", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFolder(page, "Eins");
  await page.getByRole("button", { name: "Eins teilen" }).click();
  const dialog = page.getByRole("dialog");
  const field = dialog.getByLabel("E-Mail des Kontos");
  await field.fill("ben@example.org");
  const button = dialog.getByRole("button", { name: "Teilen", exact: true });
  await expectFocusKept(page, { button, field, request: ["PUT", "**/shares"] });
});

test("creating a folder keeps the focus on the button", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await page.getByRole("button", { name: "Neuer Ordner" }).click();
  const dialog = page.getByRole("dialog");
  const field = dialog.getByLabel("Name des Ordners");
  await field.fill("Eins");
  const button = dialog.getByRole("button", { name: "Anlegen", exact: true });
  await expectFocusKept(page, { button, field, request: ["POST", "**/api/folders"] });
  await expect(row(page, "Eins")).toHaveCount(0);
});

test("a held Enter creates one link, not one after the other", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFolder(page, "Eins");
  await page.getByRole("button", { name: "Eins teilen" }).click();
  const dialog = page.getByRole("dialog");
  const button = dialog.getByRole("button", { name: "Link erstellen" });
  const links = dialog.getByRole("list", { name: "Aktive Links" }).getByRole("listitem");
  await button.focus();
  await page.keyboard.down("Enter");
  await expect(links).toHaveCount(1);
  await expect(button).toBeEnabled();
  // Die Antwort ist da, die Taste noch unten: Jedes weitere `down` ist eine Wiederholung.
  for (const _ of Array(5)) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  // Neu gedrückt sendet sie wieder; mehr als diese zwei Links gibt es nicht.
  await expect(button).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect(links).toHaveCount(2);
  await expect(button).toBeEnabled();
  await page.waitForLoadState("networkidle");
  await expect(links).toHaveCount(2);
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    test("axe finds nothing while a button is sending", async ({ page }, testInfo) => {
      await openOwnFolder(page, testInfo);
      await page.getByRole("button", { name: "Neuer Ordner" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Name des Ordners").fill("Eins");
      const { fail } = await holdAndFail(page, "POST", "**/api/folders");
      const button = dialog.getByRole("button", { name: "Anlegen", exact: true });
      await button.click();
      await expect(button).toBeDisabled();
      await expect(button).toHaveCSS("opacity", "0.4");
      expect(await violations(page, "dialog")).toEqual([]);
      fail();
    });
  });
}

/** Ein Link zum Unterschreiben, in derselben Sitzung geöffnet; die Seite fragt nach keinem Konto. */
const openSignPage = async (page: Page, testInfo: TestInfo) => {
  await signUp(page, credentialsFor(testInfo));
  const uploaded = await page.request.post("/api/files", {
    multipart: {
      file: { name: "V.pdf", mimeType: "application/pdf", buffer: readFileSync(testFile("formular.pdf")) },
    },
  });
  const file = (await uploaded.json()) as { id: string; version: number };
  const fields = [{ page: 0, x: 0.5, y: 0.8, width: 0.3, height: 0.08 }];
  const created = await page.request.post(`/api/files/${file.id}/signature-requests`, {
    data: {
      version: file.version,
      days: 7,
      signers: [{ name: "Clara Diehl", email: "clara@example.org", fields }],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { signers } = (await created.json()) as { signers: [{ token: string }] };
  await page.goto(`/sign/${signers[0].token}`);
};

test("declining a signature keeps the focus on the button", async ({ page }, testInfo) => {
  await openSignPage(page, testInfo);
  await page.getByRole("button", { name: "Ablehnen …" }).click();
  const dialog = page.getByRole("dialog");
  const button = dialog.getByRole("button", { name: "Ablehnen", exact: true });
  // Im mehrzeiligen Grund macht Enter eine neue Zeile.
  const field = dialog.getByLabel("Grund (freiwillig)");
  await expectFocusKept(page, { button, field, request: ["POST", "**/api/sign/*/decline"] });
});

test("undo and redo keep the focus when there is nothing left to do", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, testFile("hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.type("a");
  const tool = (name: string) => page.getByRole("toolbar").getByRole("button", { name, exact: true });
  const undo = tool("Rückgängig");
  const redo = tool("Wiederholen");

  await expect(undo).toBeEnabled();
  await undo.focus();
  await page.keyboard.press("Enter");
  await expect(undo).toBeDisabled();
  await expect(undo).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(redo).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(redo).toBeDisabled();
  await expect(redo).toBeFocused();
  await expect(undo).toBeEnabled();
  // Ohne den Fokus sind sie wieder ganz gesperrt und kein Halt mehr für die Pfeiltasten.
  await page.keyboard.press("ArrowLeft");
  await expect(undo).toBeFocused();
  await expect(redo).toHaveJSProperty("disabled", true);

  // Mit der Maus geht der Fokus wie bisher ins Dokument (focus-menus.spec.ts).
  await undo.click();
  await expect(undo).toBeDisabled();
  await expect(page.frameLocator('[data-testid="engine-frame"]').locator("#area_id")).toBeFocused();
  expect(errors).toEqual([]);
});
