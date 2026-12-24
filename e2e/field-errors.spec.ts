import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import {
  collectErrors,
  createFile,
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
  await field.fill("kein Bereich");
  await dialog.getByRole("button", { name: "Erstellen" }).click();
  await expectDescribed(
    dialog,
    field,
    "Der Bereich braucht eine Zeile mit Überschriften und Daten darunter, z. B. Tabelle1!A1:D20.",
  );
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

for (const scheme of ["light", "dark"] as const)
  test(`the main button of a dialog has an edge in forced colours, and its size without (${scheme})`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme });
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await page.getByRole("button", { name: "Neuer Ordner" }).click();
    const button = page.getByRole("dialog").getByRole("button", { name: "Anlegen" });
    const look = () =>
      button.evaluate((node) => {
        const { borderLeftWidth, borderLeftColor, paddingLeft, backgroundColor } = getComputedStyle(node);
        const edge = Number.parseFloat(borderLeftWidth);
        return {
          // Durchsichtig oder in der Farbe der Fläche sieht man den Rand nicht.
          edgeSeen: edge > 0 && borderLeftColor !== "rgba(0, 0, 0, 0)" && borderLeftColor !== backgroundColor,
          // Vom Rand des Knopfs bis zur Schrift.
          inset: edge + Number.parseFloat(paddingLeft),
          height: node.getBoundingClientRect().height,
        };
      });
    expect(await look()).toEqual({ edgeSeen: false, inset: 16, height: 36 });
    await page.emulateMedia({ colorScheme: scheme, forcedColors: "active" });
    await expect.poll(look).toEqual({ edgeSeen: true, inset: 16, height: 36 });
  });
