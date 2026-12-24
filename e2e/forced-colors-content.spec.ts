import { expect, type Locator, type Page, test } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openOwnFolder } from "./app";
import { openSignDialog } from "./signing";

/**
 * Mit erzwungenen Farben (Kontrastmodus des Systems) ersetzt der Browser Hintergrundfarben (#393): Was man
 * zeichnet, sucht oder überstreicht, muss man trotzdem sehen.
 */

const surfaceOf = (element: Locator) => element.evaluate((node) => getComputedStyle(node).backgroundColor);

const inBothSchemes = async (page: Page, check: (scheme: "light" | "dark") => Promise<void>) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, forcedColors: "active" });
    await check(colorScheme);
  }
};

test("the signature pad stays white under its dark ink", async ({ page }, testInfo) => {
  const { dialog } = await openSignDialog(page, testInfo);
  const pad = dialog.getByTestId("signature-pad");
  await inBothSchemes(page, async (scheme) => {
    await expect(pad, scheme).toHaveCSS("background-color", "rgb(255, 255, 255)");
    // Auf einer weißen Seite grenzt nur der Rand das Feld ab.
    await expect(pad, scheme).toHaveCSS(
      "border-top-color",
      scheme === "light" ? "rgb(0, 0, 0)" : "rgb(255, 255, 255)",
    );
  });
});

test("matches in a note can be told from the text, the current one from the others", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Zettel");
  await page.locator(".cm-content").click();
  await page.keyboard.type("Angebot, **Angebot** und noch ein Angebot");
  await page.keyboard.press("Home");
  // Markiert man ein Wort, sind seine übrigen Vorkommen hervorgehoben.
  for (let letter = 0; letter < "Angebot".length; letter += 1) await page.keyboard.press("Shift+ArrowRight");
  const same = page.locator(".cm-selectionMatch");
  await expect(same).toHaveCount(2);
  const text = page.locator(".cm-line").first();
  await inBothSchemes(page, async (scheme) => {
    await expect(same.first(), scheme).toHaveCSS("background-color", "rgb(255, 255, 0)");
    await expect(same.first(), scheme).toHaveCSS("color", "rgb(0, 0, 0)");
  });

  await page.keyboard.press("Home");
  await page.keyboard.press("Control+f");
  await page.locator(".cm-search input").first().click();
  await page.keyboard.type("Angebot");
  await page.keyboard.press("Enter");
  const current = page.locator(".cm-searchMatch-selected");
  const others = page.locator(".cm-searchMatch:not(.cm-searchMatch-selected)");
  await expect(current).toHaveCount(1);
  await expect(others).toHaveCount(2);
  await inBothSchemes(page, async (scheme) => {
    await expect(others.first(), scheme).toHaveCSS("background-color", "rgb(255, 255, 0)");
    const surfaces = [await surfaceOf(text), await surfaceOf(others.first()), await surfaceOf(current)];
    expect(new Set(surfaces).size, scheme).toBe(3);
  });
});

test("the size chosen for a new table can be told in its grid", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Dokument", "Neu");
  await expectEditorReady(page, errors);
  await page.getByRole("button", { name: "Tabelle", exact: true }).click();
  const cells = page.locator("[data-panel] button");
  // Acht Spalten: die dritte Zelle der dritten Zeile.
  await cells.nth(18).hover();
  await expect(page.getByText("3 × 3 Tabelle")).toBeVisible();
  await inBothSchemes(page, async (scheme) => {
    await expect
      .poll(async () => (await surfaceOf(cells.nth(0))) !== (await surfaceOf(cells.nth(3))), scheme)
      .toBe(true);
    expect(await surfaceOf(cells.nth(17)), scheme).toBe(await surfaceOf(cells.nth(0)));
  });
});
