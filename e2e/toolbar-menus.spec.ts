import { expect, type Page, test } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openOwnFolder } from "./app";

/** Am Handy steht mancher Knopf der Werkzeugleiste weit rechts; sein Menü muss trotzdem ganz zu sehen sein (#394). */

/** Öffnet jedes Menü der Werkzeugleiste und misst, wo es liegt und wie breit die Seite dabei ist. */
const placesOf = async (page: Page) => {
  const buttons = page.locator("[role=toolbar]:visible button[aria-haspopup]:visible:enabled");
  const places: { label: string | null; left: number; right: number; page: number }[] = [];
  for (const button of await buttons.all()) {
    const label = await button.getAttribute("aria-label");
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    const panel = button.locator("xpath=following-sibling::*[1]");
    const place = await panel.evaluate((node) => {
      const { left, right } = node.getBoundingClientRect();
      return { left, right, page: document.documentElement.scrollWidth };
    });
    places.push({ label, ...place });
    await page.keyboard.press("Escape");
    await expect(button).toHaveAttribute("aria-expanded", "false");
  }
  return places;
};

for (const { kind, menus } of [
  { kind: "Dokument", menus: 4 },
  { kind: "Tabelle", menus: 6 },
  { kind: "Präsentation", menus: 3 },
] as const)
  test(`on a phone every menu of the toolbar stays in the window (${kind})`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await createFile(page, kind, "Neu");
    await expectEditorReady(page, errors);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.getByRole("button", { name: "Werkzeuge", exact: true }).click();
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 667 });
      const places = await placesOf(page);
      expect(places).toHaveLength(menus);
      const outside = places.filter(
        ({ left, right, page: wide }) => left < 0 || right > width || wide > width,
      );
      expect.soft(outside, `${width} px`).toEqual([]);
    }
  });
