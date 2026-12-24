import { expect, type Page, test } from "@playwright/test";
import { createFile, credentialsFor, openOwnFolder, signUp } from "./app";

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
          placeholder: getComputedStyle(field, "::placeholder").color,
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
        expect(contrast(field.placeholder, field.fill), field.name).toBeGreaterThanOrEqual(4.5);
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
