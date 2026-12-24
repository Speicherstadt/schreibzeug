import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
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
import { formulaBar, nameBox } from "./sheet";

/** Felder (apps/web/src/ui/input.tsx, select.tsx): Rand, Platzhalter, Fokusring und Höhe, wie sie der Browser zeigt. */
const FIELDS = 'input:not([type="checkbox"], [type="radio"], [type="file"]), textarea, select';

/** Kontrast nach WCAG 2.2 zweier Farben, wie getComputedStyle sie nennt: "rgb(9, 9, 11)". */
const contrast = (a: string, b: string): number => {
  const luminance = (color: string) => {
    const [red = 0, green = 0, blue = 0] = (color.match(/\d+/g) ?? [])
      .map((value) => Number(value) / 255)
      .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [low = 0, high = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

/** Was die sichtbaren Felder der Seite zeigen; `around` ist die Farbe der Seite um sie herum. */
const fieldsOf = (page: Page) =>
  page.locator(FIELDS).evaluateAll((fields) =>
    fields
      .filter((field) => (field as HTMLElement).checkVisibility())
      .map((field) => {
        const style = getComputedStyle(field);
        return {
          name: field.getAttribute("aria-label") ?? field.closest("label")?.textContent ?? field.id,
          border: style.borderTopColor,
          fill: style.backgroundColor,
          around: getComputedStyle(document.body).backgroundColor,
          height: field.getBoundingClientRect().height,
          fontSize: style.fontSize,
          readOnly: field.hasAttribute("readonly"),
        };
      }),
  );

const openShareDialog = async (page: Page) => {
  await page.request.post("/api/folders", { data: { parentId: null, name: "Felder" } });
  await page.goto("/");
  await page.getByRole("button", { name: "Felder teilen" }).click();
  await page.getByRole("button", { name: "Link erstellen" }).click();
  await expect(page.getByRole("textbox", { name: "Link", exact: true })).toBeVisible();
};

for (const scheme of ["light", "dark"] as const) {
  test(`fields stand out from the page and show the focus (${scheme})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme });
    await signUp(page, credentialsFor(testInfo));
    for (const open of [openShareDialog, (at: Page) => at.goto("/settings")]) {
      await open(page);
      await expect.poll(async () => (await fieldsOf(page)).length).toBeGreaterThan(3);
      for (const field of await fieldsOf(page)) {
        expect(contrast(field.border, field.around), `border of ${field.name}`).toBeGreaterThanOrEqual(3);
        expect(contrast(field.border, field.fill), `border of ${field.name}`).toBeGreaterThanOrEqual(3);
      }
    }
    const field = page.getByLabel("Aktuelles Passwort");
    await field.focus();
    // Wie der Ring eines Knopfs (DESIGN.md, „Bausteine“).
    await expect(field).toHaveCSS("outline-style", "solid");
    await expect(field).toHaveCSS("outline-width", "2px");
    await expect(field).toHaveCSS("outline-offset", "2px");
  });
}

test("fields are 44 px high on a phone", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signUp(page, credentialsFor(testInfo));
  for (const open of [openShareDialog, (at: Page) => at.goto("/settings")]) {
    await open(page);
    await expect.poll(async () => (await fieldsOf(page)).length).toBeGreaterThan(3);
    for (const { name, height, fontSize, readOnly } of await fieldsOf(page)) {
      expect(height, name).toBeGreaterThanOrEqual(44);
      // Unter 16 px zoomt Safari auf dem iPhone beim Antippen in die Seite; Felder zum Kopieren bleiben klein.
      if (!readOnly) expect(fontSize, name).toBe("16px");
    }
  }
});

test("the search in a note has fields as high as the others on a phone", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Suche");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("text-editor").locator(".cm-content").click();
  await page.keyboard.press("Control+KeyF");
  const field = page.locator(".cm-search input[name=search]");
  await expect(field).toBeVisible();
  expect((await field.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await expect(field).toHaveCSS("font-size", "16px");
});

test("an invalid field shows the focus, too", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await page.getByRole("button", { name: "Neuer Ordner" }).click();
  const field = page.getByLabel("Name des Ordners");
  await field.fill("a/b");
  await page.keyboard.press("Enter");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toBeFocused();
  await expect(field).toHaveCSS("outline-style", "solid");
  await expect(field).toHaveCSS("outline-width", "2px");
});

const openNote = async (page: Page, testInfo: Parameters<typeof openOwnFolder>[1]) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Suche");
  await page.getByTestId("text-editor").locator(".cm-content").click();
};

/** Die Farbe eines Platzhalters, wie sie auf dem Feld erscheint: halb durchsichtige mit der Fläche gemischt. */
const shownPlaceholder = (field: Locator) =>
  field.evaluate((element) => {
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("no canvas");
    const paint = (color: string) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return `rgb(${[...context.getImageData(0, 0, 1, 1).data].slice(0, 3).join(", ")})`;
    };
    const computed = getComputedStyle(element, "::placeholder").color;
    return { computed, fill: paint(getComputedStyle(element).backgroundColor), shown: paint(computed) };
  });

for (const scheme of ["light", "dark"] as const) {
  test(`a placeholder is readable, also a translucent one (${scheme})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme });
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    const { computed, fill, shown } = await shownPlaceholder(page.getByRole("searchbox"));
    expect(contrast(shown, fill), computed).toBeGreaterThanOrEqual(4.5);
  });

  test(`the line number in a note is a field like the others (${scheme})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openNote(page, testInfo);
    await page.keyboard.press("Control+Alt+KeyG");
    const field = page.getByRole("textbox", { name: "Gehe zu Zeile" });
    await expect(field).toBeFocused();
    const { border, fill, text } = await field.evaluate((element) => {
      const style = getComputedStyle(element);
      return { border: style.borderTopColor, fill: style.backgroundColor, text: style.color };
    });
    expect.soft(contrast(text, fill), "text").toBeGreaterThanOrEqual(4.5);
    expect.soft(contrast(border, fill), `border ${border} on ${fill}`).toBeGreaterThanOrEqual(3);
    await expect.soft(field).toHaveCSS("outline-style", "solid", { timeout: 1000 });
    await expect.soft(field).toHaveCSS("outline-width", "2px", { timeout: 1000 });
  });
}

/** Wie viele Pixel des Feldes samt Ring (4 px) links und rechts aus dem Rollbereich der Tabelle ragen. */
const cutOff = (field: Locator) =>
  field.evaluate((element) => {
    const area = element.closest("table")?.parentElement?.getBoundingClientRect();
    if (!area) throw new Error("no table");
    const { left, right } = element.getBoundingClientRect();
    return Math.max(0, area.left - (left - 4), right + 4 - area.right);
  });

test("the unit of an invoice line scrolls into view with the keyboard focus", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/rechnung.docx"), "rechnung.docx");
  await openDocument(page, "rechnung.docx", []);
  await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
  await page.getByRole("menuitem", { name: "Als E-Rechnung (ZUGFeRD) …" }).click();
  await expect(page.getByLabel("Menge, Position 1")).toBeVisible();
  // 320 px: so breit ist ein Fenster von 1280 px bei 400 % Zoom (WCAG 1.4.10).
  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByLabel("Menge, Position 1").focus();
  await page.keyboard.press("Tab");
  const unit = page.getByLabel("Einheit, Position 1");
  await expect(unit).toBeFocused();
  await expect.poll(() => cutOff(unit)).toBeLessThanOrEqual(1);
});

for (const scheme of ["light", "dark"] as const) {
  test(`the name box and the formula bar of a spreadsheet show the focus (${scheme})`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openOwnFolder(page, testInfo);
    const errors = collectErrors(page);
    await createFile(page, "Tabelle", "Fokus");
    await expectEditorReady(page, errors);
    const fields = [nameBox(page), formulaBar(page)];
    // Eine Zelle auswählen und in sie tippen: Der Fokus liegt im Blatt, die Leiste zeigt nur mit, was darin steht.
    await page.getByTestId("engine-frame").click({ position: { x: 300, y: 300 } });
    for (const field of fields) await expect(field).toHaveCSS("outline-style", "none");
    await page.keyboard.type("Hallo");
    await expect(formulaBar(page)).toHaveValue("Hallo");
    for (const field of fields) await expect(field).toHaveCSS("outline-style", "none");
    await page.keyboard.press("Enter");
    for (const field of fields) {
      await field.focus();
      await expect(field).toHaveCSS("outline-style", "solid");
      await expect(field).toHaveCSS("outline-width", "2px");
      // Innen, weil über der Leiste nichts und direkt darunter das Blatt ist: Außen wäre er abgeschnitten.
      await expect(field).toHaveCSS("outline-offset", "-2px");
      const { ring, fill } = await field.evaluate((element) => ({
        ring: getComputedStyle(element).outlineColor,
        fill: getComputedStyle(element.parentElement as Element).backgroundColor,
      }));
      expect(contrast(ring, fill), `${ring} on ${fill}`).toBeGreaterThanOrEqual(3);
    }
  });
}
