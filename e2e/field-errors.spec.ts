import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import {
  collectErrors,
  createFile,
  createFolder,
  credentialsFor,
  expectEditorReady,
  openDocument,
  openOwnFolder,
  signUp,
  upload,
} from "./app";

/**
 * Dialoge ohne Maus und ohne eigene Farben (#330): Wer in ein ungültiges Feld zurückkehrt, hört die Meldung
 * wieder, nicht nur einmal beim Erscheinen, und der Hauptknopf sieht auch im Kontrastmodus wie einer aus.
 */

const umsatz = join(import.meta.dirname, "../test-files/umsatz.xlsx");

/** Das Feld verweist auf die sichtbare Meldung, und nach der nächsten Eingabe ist beides weg. */
const expectDescribed = async (dialog: Locator, field: Locator, message: string) => {
  await expect(dialog.getByRole("alert")).toHaveText(message);
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveAccessibleDescription(message);
  await field.fill("Neu");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(field).toHaveAccessibleDescription("");
};

test("an invalid source of a pivot table is described by its message", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, umsatz, "umsatz.xlsx");
  await openDocument(page, "umsatz.xlsx", errors);
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Pivot-Tabelle …" }).click();
  const dialog = page.getByRole("dialog", { name: "Pivot-Tabelle einfügen" });
  const field = dialog.getByLabel("Datenbereich mit Überschriften");
  const message =
    "Den Bereich gibt es nicht, oder ihm fehlt eine Zeile mit Überschriften und Daten darunter, z. B. Tabelle1!A1:D20.";
  await field.fill("kein Bereich");
  await dialog.getByRole("button", { name: "Erstellen" }).click();
  await expectDescribed(dialog, field, message);
  // Spalte E hat keine Überschrift.
  await field.fill("Umsatz!$A$1:$E$7");
  await dialog.getByRole("button", { name: "Erstellen" }).click();
  await expectDescribed(dialog, field, message);
});

test("an address of a link that cannot be opened is described by its message", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Dokument", "Links");
  await expectEditorReady(page, errors);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Link einfügen" });
  const field = dialog.getByLabel("Adresse");
  const insert = dialog.getByRole("button", { name: "Einfügen", exact: true });
  for (const address of ["https://", "http://%zz"]) {
    await field.fill(address);
    await insert.click();
    await expectDescribed(
      dialog,
      field,
      "Bitte eine Web- oder E-Mail-Adresse angeben, z. B. https://example.org.",
    );
  }
  // Ein zweiter Versuch mit derselben Adresse sagt die Meldung noch einmal an: Sie ist ein neues Element.
  await field.fill("https://");
  await field.press("Enter");
  await dialog.getByRole("alert").evaluate((alert) => alert.setAttribute("data-heard", ""));
  await field.press("Enter");
  await expect(dialog.locator('[role="alert"]:not([data-heard])')).toHaveCount(1);
  await field.fill("example.org");
  await insert.click();
  await expect(dialog).toHaveCount(0);
});

test("an invalid sheet name is described by its message", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Blätter");
  await expectEditorReady(page, errors);
  await page.getByRole("button", { name: "Blatt bearbeiten" }).click();
  await page.getByRole("menuitem", { name: "Umbenennen" }).click();
  const dialog = page.getByRole("dialog", { name: "Blatt umbenennen" });
  const field = dialog.getByLabel("Name des Blatts");
  await field.fill("a/b");
  await dialog.getByRole("button", { name: "Umbenennen", exact: true }).click();
  await expectDescribed(
    dialog,
    field,
    "Den Namen gibt es schon, oder er enthält : \\ / ? * [ ] oder ist länger als 31 Zeichen.",
  );
});

test("an invalid name for a file from a template is described by its message", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await page.getByRole("button", { name: "Neu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Aus Vorlage …" }).click();
  const dialog = page.getByRole("dialog", { name: "Neu aus Vorlage" });
  await dialog.getByRole("radio", { name: /^Rechnung/ }).check({ force: true });
  const field = dialog.getByLabel("Name der neuen Datei");
  await field.fill("a/b");
  await dialog.getByRole("button", { name: "Anlegen und öffnen" }).click();
  await expectDescribed(dialog, field, "Der Name enthält ein unzulässiges Zeichen.");
});

test("a file name in the title that is taken is described by its message", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFolder(page, "Belegt.xlsx");
  await upload(page, umsatz, "umsatz.xlsx");
  await openDocument(page, "umsatz.xlsx", errors);
  const title = page.getByLabel("Dateiname");
  const says = "Nicht umbenannt: In diesem Ordner gibt es schon etwas mit diesem Namen.";
  await title.fill("Belegt");
  await title.press("Enter");
  await expect(page.locator("header").getByRole("alert")).toHaveText(says);
  // Der abgelehnte Name bleibt im Feld: Wer dorthin zurückkehrt, hört, warum er nicht gilt.
  await expect(title).toHaveValue("Belegt");
  await expect.soft(title).toHaveAttribute("aria-invalid", "true");
  await expect.soft(title).toHaveAccessibleDescription(says);
  await title.press("Escape");
  await expect(title).toHaveAccessibleDescription("");

  // Fällt der Server aus, liegt es nicht am Namen.
  await page.route("**/api/nodes/*", (route) => route.abort());
  await title.fill("Neu");
  await title.press("Enter");
  await expect(page.locator("header").getByRole("alert")).toBeVisible();
  await expect(title).not.toHaveAttribute("aria-invalid", "true");
});

/** Wie ein Knopf oder Link dasteht: ob man seinen Rand sieht, wie weit die Schrift davon weg ist, wie hoch er ist. */
const lookOf = (element: Locator) =>
  element.evaluate((node) => {
    const { borderLeftWidth, borderLeftColor, paddingLeft, backgroundColor } = getComputedStyle(node);
    const edge = Number.parseFloat(borderLeftWidth);
    return {
      // Durchsichtig oder in der Farbe der Fläche sieht man den Rand nicht.
      edgeSeen: edge > 0 && borderLeftColor !== "rgba(0, 0, 0, 0)" && borderLeftColor !== backgroundColor,
      inset: edge + Number.parseFloat(paddingLeft),
      height: node.getBoundingClientRect().height,
    };
  });

for (const colorScheme of ["light", "dark"] as const) {
  test(`the main button of a dialog has an edge in forced colours, and its size without (${colorScheme})`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme });
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await page.getByRole("button", { name: "Neuer Ordner" }).click();
    const button = page.getByRole("dialog").getByRole("button", { name: "Anlegen" });
    expect(await lookOf(button)).toEqual({ edgeSeen: false, inset: 16, height: 36 });
    await page.emulateMedia({ colorScheme, forcedColors: "active" });
    await expect.poll(() => lookOf(button)).toEqual({ edgeSeen: true, inset: 16, height: 36 });
  });

  test(`the current place in the navigation can be told in forced colours (${colorScheme})`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme });
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/recent");
    const current = page.getByRole("navigation").getByRole("link", { name: "Zuletzt" });
    const other = page.getByRole("navigation").getByRole("link", { name: "Papierkorb" });
    expect(await lookOf(current)).toEqual({ edgeSeen: false, inset: 10, height: 36 });
    await page.emulateMedia({ colorScheme, forcedColors: "active" });
    await expect.poll(() => lookOf(current)).toEqual({ edgeSeen: true, inset: 10, height: 36 });
    expect(await lookOf(other)).toEqual({ edgeSeen: false, inset: 10, height: 36 });
  });
}

test("the main link of an invitation has an edge in forced colours, and its size without", async ({
  page,
}, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  const folder = await page.request.post("/api/folders", { data: { parentId: null, name: "Projekt" } });
  const { id } = (await folder.json()) as { id: string };
  const invite = await page.request.post(`/api/nodes/${id}/invites`, { data: { role: "view", days: 7 } });
  expect(invite.ok(), await invite.text()).toBe(true);
  const { token } = (await invite.json()) as { token: string };
  await page.context().clearCookies();
  await page.goto(`/invite/${token}`);
  const link = page.getByRole("link", { name: "Konto anlegen" });
  expect(await lookOf(link)).toEqual({ edgeSeen: false, inset: 16, height: 36 });
  await page.emulateMedia({ forcedColors: "active" });
  await expect.poll(() => lookOf(link)).toEqual({ edgeSeen: true, inset: 16, height: 36 });
});
