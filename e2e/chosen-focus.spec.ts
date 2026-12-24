import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openDocument, openOwnFolder, upload } from "./app";
import { changedPixels } from "./pixels";

/**
 * Der Tastaturfokus auf etwas, das schon als gewählt gekennzeichnet ist (WCAG 2.2, 2.4.7; #430). Mit
 * erzwungenen Farben prüft es forced-colors.spec.ts.
 */

const COLOR_SCHEMES = ["light", "dark"] as const;

/** So viele Bildpunkte ändert ein 2 px breiter Ring um eine Fläche von rund 20 px mindestens. */
const RING = 100;

const shot = async (page: Page, target: Locator) => {
  const box = await target.boundingBox();
  if (!box) throw new Error("Not visible.");
  const room = 6;
  return page.screenshot({
    clip: { x: box.x - room, y: box.y - room, width: box.width + 2 * room, height: box.height + 2 * room },
  });
};

/** Wie viele Bildpunkte der Tastaturfokus mit mindestens 3 : 1 ändert. */
const focusPixels = async (page: Page, target: Locator): Promise<number> => {
  await target.evaluate((element) => element.blur());
  await page.mouse.move(0, 0);
  const before = await shot(page, target);
  // Eine Taste vorher, dann gilt der Fokus als einer von der Tastatur.
  await page.keyboard.press("Shift");
  await target.focus();
  await expect.poll(() => target.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
  return changedPixels(page, before, await shot(page, target));
};

test("the focus on a view of a note can be seen, chosen or not", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Ansicht");
  const views = page.getByRole("toolbar").getByRole("group", { name: "Ansicht" });
  for (const colorScheme of COLOR_SCHEMES) {
    await page.emulateMedia({ colorScheme });
    for (const name of ["Live", "Geteilt", "Quelltext"]) {
      const view = views.getByRole("button", { name, exact: true });
      for (const chosen of [true, false]) {
        await views
          .getByRole("button", { name: chosen ? name : /./ })
          .nth(chosen || name !== "Live" ? 0 : 1)
          .click();
        await expect(view).toHaveAttribute("aria-pressed", String(chosen));
        const seen = await focusPixels(page, view);
        expect.soft(seen, `${name}, chosen ${chosen}, ${colorScheme}`).toBeGreaterThan(RING);
      }
    }
  }
});

test("the focus on the chosen colour can be seen, whatever the colour", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await expectEditorReady(page, errors);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+a");
  const bar = page.getByRole("toolbar").first();
  const button = bar.getByRole("button", { name: "Schriftfarbe", exact: true });
  const palette = bar.getByRole("group", { name: "Schriftfarben" });
  for (const colorScheme of COLOR_SCHEMES) {
    await page.emulateMedia({ colorScheme });
    // Sehr hell, sehr dunkel und dazwischen.
    for (const name of ["Gelb", "Dunkelblau", "Rot"]) {
      await button.click();
      await palette.getByRole("button", { name, exact: true }).click();
      await button.click();
      const colour = palette.getByRole("button", { name, exact: true });
      await expect(colour).toHaveAttribute("aria-pressed", "true");
      const seen = await focusPixels(page, colour);
      expect.soft(seen, `${name}, ${colorScheme}`).toBeGreaterThan(RING);
      await page.keyboard.press("Escape");
    }
  }
});
