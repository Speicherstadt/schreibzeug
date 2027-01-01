import { expect } from "@playwright/test";
import { violations } from "./axe";
import { openSignPage } from "./signing";
import { test } from "./test";

/**
 * Was der Server über die Person speichert (apps/web/src/signing/stored-notice.tsx): Es steht auf der Seite, ohne
 * das PDF am Handy aus dem Bild zu schieben, und die Einzelheiten klappen auf.
 */

test("on a phone the notice is there before signing and leaves the PDF in view", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 360, height: 740 });
  // Der längste Hinweis: mit E-Mail-Adresse (openSignPage) und IP-Adresse.
  await page.route(/\/api\/sign\/[^/]+$/, async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...(await answer.json()), logsIp: true } });
  });
  await openSignPage(page, testInfo);
  const pdf = page.locator("[data-testid=signing-document] + div");
  // Mindestens 100 px: genug, um zu sehen, dass darunter das PDF kommt.
  expect((await pdf.boundingBox())?.y).toBeLessThanOrEqual(740 - 100);

  const notice = page.getByTestId("signing-stored");
  const glance = notice.getByText("Als Nachweis speichert der Server");
  await expect(glance).toBeInViewport({ ratio: 1 });
  await expect(glance).toContainText("deine E-Mail-Adresse, deine IP-Adresse");

  const readers = notice.getByText("Sehen können das", { exact: false });
  await expect(readers).toBeHidden();
  const more = notice.locator("summary");
  expect((await more.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(readers).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  expect(await violations(page, "[data-testid=signing-stored]")).toEqual([]);
});
