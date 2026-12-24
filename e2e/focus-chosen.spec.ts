import { expect, type Page, test } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openOwnFolder } from "./app";
import { expectFocusTold } from "./pixels";

/** Auch auf dem, was gewählt ist, sieht man, wo der Tastaturfokus steht (#430, WCAG 2.4.7). */

const inBothSchemes = async (page: Page, check: (scheme: string) => Promise<void>) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await check(colorScheme);
  }
};

test("the keyboard focus can be seen on every view of a note, the chosen one included", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Zettel");
  const views = page.getByRole("group", { name: "Ansicht" }).getByRole("button");
  await expect(views.and(page.locator('[aria-pressed="true"]'))).toHaveCount(1);
  await inBothSchemes(page, async (scheme) => {
    for (const view of await views.all())
      await expectFocusTold(page, view, `${await view.textContent()}, ${scheme}`);
  });
});

test("the keyboard focus can be seen on every colour, the chosen one included", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Dokument", "Neu");
  await expectEditorReady(page, errors);
  const open = page.getByRole("button", { name: "Schriftfarbe", exact: true });
  const colour = (name: string) =>
    page.getByRole("group", { name: "Schriftfarben" }).getByRole("button", { name, exact: true });
  await open.click();
  for (const name of ["Gelb", "Dunkelblau", "Rot"]) {
    await colour(name).click();
    await open.click();
    await expect(colour(name)).toHaveAttribute("aria-pressed", "true");
    await inBothSchemes(page, (scheme) => expectFocusTold(page, colour(name), `${name}, ${scheme}`));
  }
  await inBothSchemes(page, (scheme) => expectFocusTold(page, colour("Gelb"), `nicht gewählt, ${scheme}`));
});
