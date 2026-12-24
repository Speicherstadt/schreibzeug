import { expect, type Frame, type Page, test } from "@playwright/test";
import { E2E_KONTEXT_URL } from "./kontext";
import { E2E_LOCAL_TOKEN, E2E_LOCAL_URL } from "./local";

/**
 * Installing Schreibzeug from the browser (docs/installation.md#install-as-an-app): offered by a
 * server of its own, not in Kontext's frame, the desktop app or on its local server
 * (src/installable.ts).
 */

/**
 * What the page offers for installing: the linked manifest and Safari's icon; and that it registers
 * no service worker.
 */
const offered = (page: Page | Frame) =>
  page.evaluate(async () => ({
    manifest: document.querySelector('link[rel="manifest"]')?.getAttribute("href") ?? null,
    icon: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href") ?? null,
    workers: (await navigator.serviceWorker.getRegistrations()).length,
  }));

test("a server offers the app to install", async ({ playwright, launchOptions, baseURL }) => {
  // A profile of its own: Chromium offers nothing to install in the incognito windows Playwright
  // otherwise opens (an empty path is a fresh temporary one), and without waiting for the visit's
  // engagement (seconds on the page, a click) before it would show the offer. The full Chromium in
  // its new headless mode (channel "chromium", in the Playwright image): the headless shell
  // Playwright starts otherwise never sends beforeinstallprompt.
  const context = await playwright.chromium.launchPersistentContext("", {
    channel: "chromium",
    ...launchOptions,
    ...(baseURL ? { baseURL } : {}),
    args: [...(launchOptions.args ?? []), "--bypass-app-banner-engagement-checks"],
  });
  try {
    const page = await context.newPage();
    // The event that comes before Chromium's install icon in the address bar.
    await page.addInitScript(() => {
      addEventListener("beforeinstallprompt", () => {
        (window as { offered?: boolean }).offered = true;
      });
    });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Anmelden" })).toBeVisible();
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
    const manifest = await (await page.request.get("/manifest.webmanifest")).json();
    expect(manifest).toMatchObject({ name: "Schreibzeug", start_url: "/", display: "standalone" });

    // What Chromium itself checks before it offers "Install" (DevTools: Application → Manifest).
    const devtools = await context.newCDPSession(page);
    expect((await devtools.send("Page.getAppManifest")).errors).toEqual([]);
    await expect
      .poll(async () => (await devtools.send("Page.getInstallabilityErrors")).installabilityErrors)
      .toEqual([]);
    await expect.poll(() => page.evaluate(() => (window as { offered?: boolean }).offered)).toBe(true);
    // No service worker: nothing of the server's answers stays in the browser.
    expect(await offered(page)).toEqual({
      manifest: "/manifest.webmanifest",
      icon: "/apple-touch-icon.png",
      workers: 0,
    });
    // Der Server liefert für einen Pfad ohne Datei index.html: erst der Typ zeigt, dass das PNG da ist.
    const icon = await page.request.get("/apple-touch-icon.png");
    expect(icon.headers()["content-type"]).toBe("image/png");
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
  expect(await offered(inner)).toEqual({ manifest: null, icon: null, workers: 0 });
});

test("is not offered in the desktop app's window", async ({ page }) => {
  await page.addInitScript(() => {
    (window as { schreibzeugDesktop?: boolean }).schreibzeugDesktop = true;
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Anmelden" })).toBeVisible();
  expect(await offered(page)).toEqual({ manifest: null, icon: null, workers: 0 });
});

test("is not offered by the desktop app's local server", async ({ page }) => {
  await page.goto(`${E2E_LOCAL_URL}/api/local/unlock?token=${E2E_LOCAL_TOKEN}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await offered(page)).toEqual({ manifest: null, icon: null, workers: 0 });
});
