import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openDocument, openOwnFolder, upload } from "./app";
import { expectFocusTold } from "./pixels";

/**
 * Der Tastaturfokus auf etwas, das schon als gewählt gekennzeichnet ist (WCAG 2.2, 2.4.7; #430). Mit
 * erzwungenen Farben prüft es forced-colors.spec.ts.
 */

const COLOR_SCHEMES = ["light", "dark"] as const;

test("the focus on a view of a note can be seen, chosen or not", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Ansicht");
  const views = page.getByRole("toolbar").getByRole("group", { name: "Ansicht" });
  for (const colorScheme of COLOR_SCHEMES) {
    await page.emulateMedia({ colorScheme });
    for (const name of ["Live", "Geteilt", "Quelltext"]) {
      const view = views.getByRole("button", { name, exact: true });
      for (const chosen of [true, false]) {
        const pressed = chosen ? name : name === "Live" ? "Geteilt" : "Live";
        await views.getByRole("button", { name: pressed, exact: true }).click();
        await expect(view).toHaveAttribute("aria-pressed", String(chosen));
        await expectFocusTold(page, view, `${name}, chosen ${chosen}, ${colorScheme}`);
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
      await expectFocusTold(page, colour, `${name}, ${colorScheme}`);
      // Mit Fokus bleibt der Umriss außen: Gewählt und fokussiert sind zwei Zeichen.
      await colour.focus();
      await page.keyboard.press("Shift");
      await expect(colour).not.toHaveCSS("box-shadow", "none");
      await expect(colour).toHaveCSS("outline-style", "solid");
      // Außen umrandet ist nur das gewählte Feld, auch wenn der Fokus auf einem anderen steht.
      const other = palette.getByRole("button", { name: "Hellgrün", exact: true });
      await expectFocusTold(page, other, `Hellgrün beside ${name}, ${colorScheme}`);
      await page.keyboard.press("Shift");
      await other.focus();
      await expect(other).toHaveCSS("outline-style", "none");
      await page.keyboard.press("Escape");
    }
  }
});
