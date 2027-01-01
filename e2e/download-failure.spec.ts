import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { collectErrors, createFile, openDocument, openOwnFolder, upload } from "./app";
import { violations } from "./axe";
import { engineFrame } from "./engine-failure";

/** „Herunterladen“ sagt, wenn sich die Datei nicht erstellen lässt (#325). */

/** Was die Engine oder der Browser sagt; das steht in der Konsole und nie in der Meldung (#462). */
const REASON = "Absichtlicher Fehler (E2E)";
const SAYS =
  "Die Datei ließ sich nicht herunterladen: Im Editor ist ein Fehler aufgetreten. Versuche es noch einmal.";

const open = async (page: Page, testInfo: Parameters<typeof openOwnFolder>[1], name: string) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files", name), name);
  await openDocument(page, name, errors);
};

type EngineApi = { getDocumentRenderer?: () => object };

/**
 * Ab jetzt gibt die Engine das Dokument nicht mehr aus: sdkjs `asc_nativeGetFile`, im PDF `Save` des
 * Renderers (pdf/src/viewer.js), für CSV `getJsApi`.
 */
const breakOutput = async (page: Page, isPdf = false) => {
  const frame = await engineFrame(page);
  await frame.evaluate(
    ({ reason, isPdf }) => {
      const engine = window as unknown as { editor?: EngineApi; Asc?: { editor?: EngineApi } };
      const fail = () => {
        throw new Error(reason);
      };
      const api = engine.Asc?.editor ?? engine.editor;
      if (!api) throw new Error("No engine.");
      if (isPdf) Object.assign(api.getDocumentRenderer?.() ?? {}, { Save: fail });
      else Object.assign(api, { asc_nativeGetFile: fail, getJsApi: fail });
    },
    { reason: REASON, isPdf },
  );
};

const failure = (page: Page) => page.getByRole("alert").filter({ hasText: "nicht herunterladen" });
const fileMenu = (page: Page) =>
  page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true });

/** Nach einer Wahl in der Menüleiste geht der Fokus ins Dokument, auch wenn die Meldung kommt (DESIGN.md). */
const engineInput = (page: Page) => page.frameLocator('[data-testid="engine-frame"]').locator("#area_id");

const chooseWithKeys = async (page: Page, name: string) => {
  await fileMenu(page).press("ArrowDown");
  await page.getByRole("menu", { name: "Datei" }).getByRole("menuitem", { name, exact: true }).press("Enter");
};

for (const name of ["hello.docx", "preise.xlsx", "vortrag.pptx", "formular.pdf"])
  test(`a failed download of ${name} says why, from the button and from the menu`, async ({
    page,
  }, testInfo) => {
    await open(page, testInfo, name);
    const button = page.getByRole("button", { name: "Herunterladen", exact: true });
    const download = page.waitForEvent("download");
    await button.click();
    await download;
    await expect(page.getByRole("alert")).toHaveCount(0);

    await breakOutput(page, name.endsWith(".pdf"));
    await button.press("Enter");
    await expect(failure(page)).toHaveText(SAYS);
    await expect(button).toBeFocused();

    // Noch einmal: Die Zeile ist neu, sonst sagte ein Screenreader sie nicht wieder an.
    await failure(page).evaluate((line) => line.setAttribute("data-first", ""));
    await chooseWithKeys(page, "Herunterladen");
    await expect(page.locator("[data-first]")).toHaveCount(0);
    await expect(failure(page)).toBeVisible();
    await expect(engineInput(page)).toBeFocused();
  });

test("a failed CSV download says why", async ({ page }, testInfo) => {
  await open(page, testInfo, "preise.xlsx");
  await breakOutput(page);
  await chooseWithKeys(page, "Als CSV herunterladen");
  await expect(failure(page)).toHaveText(SAYS);
  await expect(engineInput(page)).toBeFocused();
});

test("a note says it again when the download fails again, for the whole time", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Notiz");
  // Notizen laden ohne Engine und ohne Warten herunter; hier scheitert der Browser.
  await page.evaluate((reason) => {
    URL.createObjectURL = () => {
      throw new Error(reason);
    };
  }, REASON);
  const button = page.getByRole("button", { name: "Herunterladen", exact: true });
  await page.clock.install();
  await button.press("Enter");
  await expect(failure(page)).toBeVisible();
  await failure(page).evaluate((line) => line.setAttribute("data-first", ""));
  await page.clock.runFor(10_000);
  await button.press("Enter");
  await expect(failure(page)).not.toHaveAttribute("data-first", "");
  await page.clock.runFor(10_000);
  await expect(failure(page)).toBeVisible();
  await page.clock.runFor(6_000);
  await expect(failure(page)).toHaveCount(0);
});

test("on a phone the message fits, light and dark", async ({ page }, testInfo) => {
  await open(page, testInfo, "hello.docx");
  await breakOutput(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.getByRole("button", { name: "Werkzeuge", exact: true }).click();
  await page.getByRole("button", { name: "Herunterladen", exact: true }).click();
  await expect(failure(page)).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    expect(await violations(page, "header")).toEqual([]);
  }
});
