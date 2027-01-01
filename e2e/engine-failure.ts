import { expect, type Page } from "@playwright/test";

/** Schritte rund um den Ausfall der Engine, die mehrere Specs brauchen (docs/internals/engine-interface.md). */

/** Der Rahmen, in dem die Engine läuft. */
export const engineFrame = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame;
};

/**
 * Ein Fehler im Rahmen der Engine, den niemand fängt: Ihr `window.onerror` meldet ihn als
 * EditingError und stellt sie auf „nur ansehen“ (sdkjs common/apiBase.js sendUnhandledError).
 */
export const failEngine = async (page: Page) => {
  const frame = await engineFrame(page);
  await frame.evaluate(() => {
    setTimeout(() => {
      throw new Error("Absichtlicher Fehler (E2E)");
    });
  });
};

export const notice = (page: Page) =>
  page.getByRole("alert").filter({ hasText: "Im Editor ist ein Fehler aufgetreten" });

export const expectFailed = async (page: Page) => {
  await expect(notice(page)).toBeVisible();
  await expect(page.getByTestId("editor-status")).toHaveText("Fehler im Editor");
  await expect(page.getByRole("button", { name: "Speichern", exact: true })).toHaveCount(0);
};

/** Zählt, wie oft diese Seite von jetzt an eine Version speichert. */
export const countSaves = (page: Page) => {
  const saves: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().endsWith("/content")) saves.push(request.url());
  });
  return saves;
};
