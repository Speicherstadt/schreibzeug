import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { credentialsFor, rowMenuButton, signUp, upload } from "./app";

/**
 * Bis Chrome 128, Firefox 132 und Safari 18.3 grenzt `container-type` auch das Layout ein
 * (https://caniuse.com/mdn-css_properties_container-type_weak_containment). Hier nachgestellt.
 */
const NAME = "hello.docx";
const helloDocx = join(import.meta.dirname, "../test-files", NAME);

const likeOlderBrowsers = async (page: Page) => {
  await page.addStyleTag({ content: '[class*="@container"] { contain: layout inline-size style }' });
  await expect(page.locator('[class*="@container"]').first()).toHaveCSS("contain", /layout/);
};

test("in an older browser a failure does not cover the menu of a row", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, helloDocx, NAME);
  const id = await page.locator("tr[data-id]").getAttribute("data-id");
  for (let copy = 0; copy < 9; copy += 1)
    expect((await page.request.post(`/api/files/${id}/copy`)).ok()).toBe(true);
  await page.route("**/api/files/*/copy", (route) =>
    route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } }),
  );
  await page.setViewportSize({ width: 1024, height: 420 });
  await page.reload();
  await expect(page.locator("tr[data-id]")).toHaveCount(10);
  await likeOlderBrowsers(page);
  await rowMenuButton(page, NAME).click();
  await page.getByRole("menuitem", { name: "Kopie erstellen" }).click();
  await expect(page.getByRole("alert")).toBeVisible();

  const button = page
    .locator("tr[data-id]")
    .nth(5)
    .getByRole("button", { name: /^Aktionen für/ });
  await button.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await button.click();
  // Die Knöpfe der Zeile werden erst eingeblendet (`transition-opacity`).
  const covered = () =>
    page.getByRole("menu").evaluate((menu) =>
      [...menu.querySelectorAll('[role="menuitem"]')]
        .filter((item) => {
          const { x, y, width, height } = item.getBoundingClientRect();
          return !item.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        })
        .map((item) => item.textContent),
    );
  await expect.poll(covered, { timeout: 3_000 }).toEqual([]);
});

test("in an older browser the page scrolls to the end of a row's menu", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, helloDocx, NAME);
  await page.setViewportSize({ width: 820, height: 400 });
  await likeOlderBrowsers(page);
  await rowMenuButton(page, NAME).click();
  const last = page.getByRole("menuitem", { name: "In den Papierkorb" });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
});
