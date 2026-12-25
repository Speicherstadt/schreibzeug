import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import { collectErrors, openDocument, openOwnFolder, upload } from "./app";
import { openRequests, openSignDialog, openSignPage, REASON, refuse } from "./signing";

/**
 * Lehnt der Server ab, muss man es sehen und weitermachen können (#275): im Dialog „Unterschriften
 * anfordern“ und im Dialog zum Unterschreiben über einen Link.
 */

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

/** Ob man das Element sieht, ohne zu scrollen: Was in seiner Mitte und an zwei Ecken liegt, ist es selbst. */
const isInView = (element: Locator) =>
  element.evaluate((node) => {
    const { left, top, right, bottom } = node.getBoundingClientRect();
    const inset = 3;
    return [
      [left + inset, top + inset],
      [right - inset, bottom - inset],
      [(left + right) / 2, (top + bottom) / 2],
    ].every(([x = 0, y = 0]) => {
      const hit = document.elementFromPoint(x, y);
      return hit !== null && node.contains(hit);
    });
  });

const opacityOf = (element: Locator) => element.evaluate((node) => Number(getComputedStyle(node).opacity));

for (const viewport of [
  { width: 375, height: 667 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
]) {
  test(`a refused request says why in view and keeps the focus (${viewport.width} px)`, async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, formular, "formular.pdf");
    await openDocument(page, "formular.pdf", errors);
    const dialog = await openRequests(page);
    await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
    await page.setViewportSize(viewport);
    await dialog.getByLabel("Name von Person 1").fill("Clara Diehl");
    await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("clara@example.org");
    await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
    let sent = 0;
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/signature-requests", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      sent += 1;
      await held;
      await refuse(route);
    });
    // Das Formular steht oben, wie nach dem Ausfüllen einer Person; die Fußzeile ist immer zu sehen.
    await dialog.evaluate((element) => element.scrollTo({ top: 0 }));
    const submit = dialog.getByRole("button", { name: "Unterschriften anfordern" });
    await submit.click();
    // Solange gesendet wird, schickt ein zweiter Klick nichts, und der Fokus bleibt.
    await expect(submit).toHaveAttribute("aria-disabled", "true");
    // `force`: Playwright wartete sonst, bis der Knopf nicht mehr `aria-disabled` ist.
    await submit.click({ force: true });
    // Dass gesendet wird, sieht man am blassen Knopf und hört man.
    await expect.poll(() => opacityOf(submit)).toBeLessThan(0.5);
    await expect(dialog.getByRole("status").filter({ hasText: "Wird gesendet …" })).toHaveCount(1);
    await expect(submit).toBeFocused();
    release();

    await expect(dialog.getByRole("alert")).toHaveText(REASON);
    expect(await dialog.evaluate((element) => element.scrollTop)).toBe(0);
    expect(await isInView(dialog.getByRole("alert"))).toBe(true);
    expect(await isInView(submit)).toBe(true);
    await expect(submit).toBeFocused();
    expect(sent).toBe(1);
  });
}

/** Was vor einem neuen Vorgang scheitert, während der Server da ist (#363): Der Dialog sagt, was es war. */
const BEFORE_A_REQUEST = [
  {
    what: "saving the changes",
    path: "**/api/files/*/content*",
    method: "PUT",
    answer: {
      status: 413,
      json: { error: { kind: "too_large", code: "file_too_large", message: "Die Datei ist zu groß." } },
    },
    says: "Die Änderungen ließen sich nicht speichern; ohne gespeicherte Fassung geht kein Vorgang.",
  },
  {
    what: "reading the pages",
    path: "**/api/files/*/**/content*",
    method: "GET",
    answer: { body: "kein PDF" },
    says: "Das PDF ließ sich nicht lesen; ohne seine Seiten geht kein Vorgang.",
  },
];

for (const { what, path, method, answer, says } of BEFORE_A_REQUEST) {
  test(`a new request says so when ${what} fails before it`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, formular, "formular.pdf");
    await openDocument(page, "formular.pdf", errors);
    await page.route(path, (route) =>
      route.request().method() === method ? route.fulfill(answer) : route.fallback(),
    );
    if (method === "PUT") {
      await page
        .getByRole("toolbar")
        .getByRole("button", { name: "Leere Seite einfügen", exact: true })
        .click();
      await expect(page.getByTestId("pdf-position")).toHaveText(/von 3$/);
    }
    const dialog = await openRequests(page);
    await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
    await expect(dialog.getByRole("alert")).toHaveText(says);
  });
}

test("at 200 % the reason and the button to try again are in view together", async ({ page }, testInfo) => {
  // 1280 × 800 bei 200 % sind 640 × 400 CSS-Pixel.
  await page.setViewportSize({ width: 640, height: 400 });
  const { dialog, finish } = await openSignDialog(page, testInfo);
  await page.route("**/api/sign/*/sign", refuse);
  await finish.click();
  await expect(dialog.getByRole("alert")).toHaveText(REASON);
  expect(await isInView(dialog.getByRole("alert"))).toBe(true);
  expect(await isInView(finish)).toBe(true);
  await expect(finish).toBeFocused();
});

test("while the signature is on its way, nothing closes the dialog, and the drawing stays after a failure", async ({
  page,
}, testInfo) => {
  const { dialog, finish } = await openSignDialog(page, testInfo);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/sign/*/sign", async (route) => {
    await held;
    await refuse(route);
  });
  await finish.click();
  await expect(finish).toHaveAttribute("aria-busy", "true");
  const cancel = dialog.getByRole("button", { name: "Abbrechen" });
  await expect(cancel).toHaveAttribute("aria-disabled", "true");
  await cancel.click({ force: true });
  await expect(dialog).toBeVisible();
  // Zweimal: Chrome lässt einen Dialog den ersten Abbruch verhindern, den zweiten nicht mehr.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(dialog).toBeVisible();
  release();

  await expect(dialog.getByRole("alert")).toHaveText(REASON);
  await page.unroute("**/api/sign/*/sign");
  await finish.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Unterschrieben");
});

test("without a network the dialog says so and is free again, and nothing is sent later", async ({
  page,
  context,
}, testInfo) => {
  const { dialog, finish } = await openSignDialog(page, testInfo);
  await context.setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await finish.click();
  await expect(dialog.getByRole("alert")).toHaveText("Der Server ist nicht erreichbar.");
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toHaveCount(0);
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") sent.push(request.url());
  });
  await context.setOffline(false);
  await page.waitForTimeout(1_000);
  expect(sent.filter((url) => url.endsWith("/sign"))).toEqual([]);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Unterschrift erbeten");
});

test("without a network declining says so, and once cancelled it is not sent later", async ({
  page,
  context,
}, testInfo) => {
  await openSignPage(page, testInfo);
  await page.getByRole("button", { name: "Ablehnen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Ablehnen" });
  const reason = dialog.getByLabel("Grund (freiwillig)");
  await reason.fill("Der Preis stimmt nicht.");
  // Braucht einen Rechner mit Netz: Ist Chromium schon vorher offline, kommt kein `offline`.
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  await context.setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await dialog.getByRole("button", { name: "Ablehnen", exact: true }).click();
  await expect.soft(dialog.getByRole("alert")).toHaveText("Der Server ist nicht erreichbar.");
  await expect(reason).toHaveValue("Der Preis stimmt nicht.");
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toHaveCount(0);
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/decline")) sent.push(request.url());
  });
  await context.setOffline(false);
  await page.waitForFunction(() => navigator.onLine);
  // Auf eine Anfrage, die nicht kommen soll, lässt sich nur eine Weile warten.
  await page.waitForTimeout(2_000);
  expect(sent).toEqual([]);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Unterschrift erbeten");
});

test("in a browser that closes the dialog all the same, the page says why it failed, and it opens afresh", async ({
  page,
}, testInfo) => {
  const { dialog, finish } = await openSignDialog(page, testInfo);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/sign/*/sign", async (route) => {
    await held;
    await refuse(route);
  });
  await finish.click();
  await expect(finish).toHaveAttribute("aria-busy", "true");
  // Wie Chrome vor 134: Es kennt `closedby` nicht, und das zweite Escape übergeht `cancel`.
  await dialog.evaluate((element) => element.removeAttribute("closedby"));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  const open = page.getByRole("button", { name: "Unterschreiben …" });
  await expect(open).toBeDisabled();
  release();
  await expect(page.getByRole("alert")).toHaveText(REASON);
  await expect(open).toBeEnabled();
  await open.click();
  // Die Zeichnung ist mit dem alten Dialog weg, also auch der Fehler dazu.
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("on a very low screen the buttons do not cover the pad", async ({ page }, testInfo) => {
  const { dialog, finish } = await openSignDialog(page, testInfo);
  await page.route("**/api/sign/*/sign", refuse);
  await finish.click();
  await expect(dialog.getByRole("alert")).toHaveText(REASON);
  // 1280 × 1024 bei 400 % (WCAG 1.4.10).
  await page.setViewportSize({ width: 320, height: 256 });
  const pad = dialog.getByTestId("signature-pad");
  await pad.evaluate((element) => element.scrollIntoView({ block: "center" }));
  expect(await isInView(pad)).toBe(true);
  // Zwei Zeilen Beschriftung wachsen mit dem Knopf, statt über ihn hinauszuragen.
  expect(await finish.evaluate((node) => node.scrollHeight <= node.clientHeight)).toBe(true);
});

test("once it failed, the dialog closes again as before", async ({ page }, testInfo) => {
  const { dialog, finish } = await openSignDialog(page, testInfo);
  await page.route("**/api/sign/*/sign", refuse);
  await finish.click();
  await expect(dialog.getByRole("alert")).toHaveText(REASON);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});
