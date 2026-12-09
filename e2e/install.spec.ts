import { expect, type Frame, type Page, test } from "@playwright/test";
import { E2E_KONTEXT_URL } from "./kontext";
import { E2E_LOCAL_TOKEN, E2E_LOCAL_URL } from "./local";

/**
 * Installing Schreibzeug from the browser (docs/installation.md#install-as-an-app): offered by a
 * server of its own, not in Kontext's frame, the desktop app or on its local server
 * (src/installable.ts).
 */

/** What the page offers for installing: the linked manifest and the registered service workers. */
const offered = (page: Page | Frame) =>
  page.evaluate(async () => ({
    manifest: document.querySelector('link[rel="manifest"]')?.getAttribute("href") ?? null,
    workers: (await navigator.serviceWorker.getRegistrations()).length,
  }));

test("a server offers the app to install, with a manifest and a service worker", async ({
  playwright,
  launchOptions,
  baseURL,
}) => {
  // A profile of its own: Chromium offers nothing to install in the incognito windows Playwright
  // otherwise opens. An empty path is a fresh temporary one.
  const context = await playwright.chromium.launchPersistentContext("", {
    ...launchOptions,
    ...(baseURL ? { baseURL } : {}),
  });
  try {
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Anmelden" })).toBeVisible();
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
    const worker = await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL);
    expect(worker).toMatch(/\/sw\.js$/);

    const manifest = await (await page.request.get("/manifest.webmanifest")).json();
    expect(manifest).toMatchObject({ name: "Schreibzeug", start_url: "/", display: "standalone" });

    // What Chromium itself checks before it offers "Install" (DevTools: Application → Manifest).
    const devtools = await context.newCDPSession(page);
    expect((await devtools.send("Page.getAppManifest")).errors).toEqual([]);
    await expect
      .poll(async () => (await devtools.send("Page.getInstallabilityErrors")).installabilityErrors)
      .toEqual([]);
  } finally {
    await context.close();
  }
});

test("is not offered in Kontext's frame", async ({ page }) => {
  await page.goto(`${E2E_KONTEXT_URL}/host`);
  const frame = page.frameLocator("iframe[title=Dokumente]");
  await expect(frame.getByRole("button", { name: "Anmelden mit Kontext" })).toBeVisible();
  const inner = page.frames().find((candidate) => candidate !== page.mainFrame());
  if (!inner) throw new Error("Kontext's page shows no frame");
  expect(await offered(inner)).toEqual({ manifest: null, workers: 0 });
});

test("is not offered in the desktop app's window", async ({ page }) => {
  await page.addInitScript(() => {
    (window as { schreibzeugDesktop?: boolean }).schreibzeugDesktop = true;
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Anmelden" })).toBeVisible();
  expect(await offered(page)).toEqual({ manifest: null, workers: 0 });
});

test("is not offered by the desktop app's local server", async ({ page }) => {
  await page.goto(`${E2E_LOCAL_URL}/api/local/unlock?token=${E2E_LOCAL_TOKEN}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await offered(page)).toEqual({ manifest: null, workers: 0 });
});
