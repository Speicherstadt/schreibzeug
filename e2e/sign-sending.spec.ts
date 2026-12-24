import { join } from "node:path";
import { expect, type Locator, type Page, type Route, type TestInfo, test } from "@playwright/test";
import { collectErrors, openDocument, openOwnFolder, upload } from "./app";
import { openRequests, openSignDialog, openSignPage, REASON, refuse } from "./signing";

/**
 * Solange eine Unterschrift oder ein Vorgang unterwegs ist (#275): nichts geht zweimal hinaus, was gesperrt
 * ist, sieht so aus, ein Screenreader hört den Stand, und ohne Antwort kommt man trotzdem weiter.
 */

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

const openForm = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const dialog = await openRequests(page);
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await dialog.getByLabel("Name von Person 1").fill("Clara Diehl");
  await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("clara@example.org");
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  return { dialog, submit: dialog.getByRole("button", { name: "Unterschriften anfordern" }) };
};

const postsTo = (page: Page, end: string) => {
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith(end)) sent.push(request.url());
  });
  return sent;
};

/** Hält die Antwort auf jeden POST zurück, bis `release` sie ablehnt. */
const holdPosts = async (page: Page, url: string) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(url, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await held;
    await refuse(route);
  });
  return () => release();
};

/** Ein Doppelklick, während die Seite rechnet: Beide Klicks kommen an, bevor React neu gezeichnet hat. */
const doubleClickWhileBusy = async (page: Page, element: Locator) => {
  const box = await element.boundingBox();
  if (!box) throw new Error("Not on the page.");
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  await page.mouse.move(at.x, at.y);
  await page.evaluate(() => {
    setTimeout(() => {
      const end = performance.now() + 400;
      while (performance.now() < end);
    }, 20);
  });
  await new Promise((resolve) => setTimeout(resolve, 60));
  const sent: Promise<unknown>[] = [];
  for (const clickCount of [1, 2])
    for (const type of ["mousePressed", "mouseReleased"] as const) {
      sent.push(cdp.send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount }));
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
  await Promise.all(sent);
};

for (const viewport of [
  { width: 320, height: 568 },
  { width: 375, height: 667 },
  { width: 640, height: 400 },
  { width: 1280, height: 900 },
]) {
  test(`after a refusal the footer covers nothing that Tab reaches (${viewport.width} px)`, async ({
    page,
  }, testInfo) => {
    const { dialog, submit } = await openForm(page, testInfo);
    await page.setViewportSize(viewport);
    await page.route("**/signature-requests", (route) =>
      route.request().method() === "POST" ? refuse(route) : route.continue(),
    );
    await submit.click();
    await expect(dialog.getByRole("alert")).toHaveText(REASON);
    await dialog.evaluate((element) => element.scrollTo({ top: 0 }));
    await dialog.getByLabel("Name von Person 1").focus();
    const covered: string[] = [];
    for (let step = 0; step < 12; step += 1) {
      await page.keyboard.press("Tab");
      const name = await page.evaluate(() => {
        const focused = document.activeElement;
        const footer = document.querySelector("[data-testid=signature-request-footer]");
        if (!focused || !footer || !focused.closest("form") || footer.contains(focused)) return null;
        const { left, right, top, bottom } = focused.getBoundingClientRect();
        const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
        return footer.contains(hit)
          ? focused.getAttribute("aria-label") || focused.textContent || focused.id
          : null;
      });
      if (name) covered.push(name);
    }
    expect(covered).toEqual([]);
  });
}

test("a double click while the page is busy makes one request", async ({ page }, testInfo) => {
  const { dialog, submit } = await openForm(page, testInfo);
  const sent = postsTo(page, "/signature-requests");
  await doubleClickWhileBusy(page, submit);
  await expect.poll(() => sent.length).toBeGreaterThan(0);
  await expect(submit).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(sent.length).toBe(1);
  await expect(dialog.getByTestId("signature-request")).toHaveCount(1);
});

test("a double click while the page is busy signs once", async ({ page }, testInfo) => {
  const { finish } = await openSignDialog(page, testInfo);
  const sent = postsTo(page, "/sign");
  await doubleClickWhileBusy(page, finish);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Unterschrieben");
  expect(sent.length).toBe(1);
});

test("without a network the form says so, and nothing is sent later", async ({ page, context }, testInfo) => {
  const { dialog, submit } = await openForm(page, testInfo);
  await context.setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await submit.click();
  await expect(dialog.getByRole("alert")).toHaveText("Der Server ist nicht erreichbar.");
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  const sent = postsTo(page, "/signature-requests");
  await context.setOffline(false);
  await page.waitForTimeout(1_000);
  expect(sent).toEqual([]);
});

test("without a network ending a request says so, and nothing is sent later", async ({
  page,
  context,
}, testInfo) => {
  const { dialog, submit } = await openForm(page, testInfo);
  await submit.click();
  const status = dialog.getByTestId("signature-request-status");
  await expect(status).toHaveText("Offen");
  await dialog.getByRole("button", { name: "Vorgang abbrechen …" }).click();
  await context.setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await dialog.getByRole("button", { name: "Ja, abbrechen" }).click();
  await expect.soft(dialog.getByRole("alert")).toHaveText("Der Server ist nicht erreichbar.");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "DELETE") sent.push(request.url());
  });
  await context.setOffline(false);
  await page.waitForTimeout(2_000);
  expect(sent).toEqual([]);
  await openRequests(page);
  await expect(status).toHaveText("Offen");
});

test("without a network a new request says so, and its form does not open later", async ({
  page,
  context,
}, testInfo) => {
  const { dialog } = await openForm(page, testInfo);
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await context.setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await expect.soft(dialog.getByRole("alert")).toHaveText("Der Server ist nicht erreichbar.");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await context.setOffline(false);
  await page.waitForTimeout(2_000);
  await openRequests(page);
  await expect(dialog.getByRole("button", { name: "Neuer Vorgang …" })).toBeVisible();
});

test("without a network a new request says so even while the file is being looked up again", async ({
  page,
  context,
}, testInfo) => {
  const { dialog } = await openForm(page, testInfo);
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  // Zurück in den Tab fragt die Seite nach der Datei, wenn deren Stand älter als 10 s ist (main.tsx).
  await page.clock.install();
  await page.clock.fastForward(11_000);
  await context.setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await expect.soft(dialog.getByRole("alert")).toHaveText("Der Server ist nicht erreichbar.");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await context.setOffline(false);
  await page.waitForTimeout(2_000);
  await openRequests(page);
  await expect(dialog.getByRole("button", { name: "Neuer Vorgang …" })).toBeVisible();
});

test("once the network is back, the next step takes the old failure away", async ({
  page,
  context,
}, testInfo) => {
  const { dialog, submit } = await openForm(page, testInfo);
  await submit.click();
  const status = dialog.getByTestId("signature-request-status");
  await expect(status).toHaveText("Offen");
  const goOffline = async () => {
    await context.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Der Server ist nicht erreichbar.");
    await context.setOffline(false);
    await page.waitForFunction(() => navigator.onLine);
  };
  await goOffline();
  const downloaded = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Bisherigen Stand herunterladen" }).click();
  await downloaded;
  await expect.soft(dialog.getByRole("alert")).toHaveCount(0);
  await goOffline();
  await dialog.getByRole("button", { name: "Vorgang abbrechen …" }).click();
  await dialog.getByRole("button", { name: "Ja, abbrechen" }).click();
  await expect(status).toHaveText("Abgebrochen");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
});

test("on a phone the failure is in view beside the list, without what succeeded before, and covers nothing", async ({
  page,
  context,
}, testInfo) => {
  const { dialog, submit } = await openForm(page, testInfo);
  await submit.click();
  const notice = dialog.getByTestId("signature-request-notice");
  await expect(notice).toHaveText("Vorgang angelegt. Gib die Links unten weiter.");
  await page.setViewportSize({ width: 320, height: 568 });
  await context.setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await dialog.evaluate((element) => element.scrollTo({ top: 0 }));
  await dialog.getByRole("button", { name: "Bisherigen Stand herunterladen" }).click();
  const alert = dialog.getByRole("alert");
  await expect(alert).toHaveText("Der Server ist nicht erreichbar.");
  // Gleich: Nach 6 s liefe die alte Ansage von selbst ab.
  await expect.soft(notice).toBeEmpty({ timeout: 500 });
  await expect.soft(alert).toBeInViewport({ ratio: 1 });
  // Was Tab erreicht, liegt nicht unter der festgehaltenen Zeile.
  await dialog.evaluate((element) => element.scrollTo({ top: 0 }));
  const covered: string[] = [];
  for (let step = 0; step < 8; step += 1) {
    await page.keyboard.press("Tab");
    const name = await dialog.evaluate((element) => {
      const focused = document.activeElement;
      const footer = element.querySelector("[data-testid=signature-requests-footer]");
      // Auch der Dialog selbst bekommt den Fokus, weil er scrollt.
      if (!focused?.closest("[data-testid=signature-request], a") || !footer) return null;
      const { left, right, bottom } = focused.getBoundingClientRect();
      return footer.contains(document.elementFromPoint((left + right) / 2, bottom - 2))
        ? focused.getAttribute("aria-label") || focused.textContent
        : null;
    });
    if (name) covered.push(name);
  }
  expect(covered).toEqual([]);
});

test("a refusal does not say again what was announced before", async ({ page }, testInfo) => {
  const { dialog, submit } = await openForm(page, testInfo);
  await dialog.getByRole("button", { name: "Person hinzufügen" }).click();
  await dialog.getByLabel("Name von Person 2").fill("Bernd Krause");
  await dialog.getByLabel("E-Mail-Adresse von Person 2").fill("bernd@example.org");
  await dialog.getByLabel("Felder für Person 2", { exact: true }).check();
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  await dialog.getByLabel("Der Reihe nach unterschreiben, Person 1 zuerst").check();
  const release = await holdPosts(page, "**/signature-requests");
  await dialog
    .getByRole("button", { name: /nach oben$/ })
    .last()
    .click();
  const status = dialog.getByTestId("signature-request-notice");
  await expect(status).toContainText("steht jetzt an Stelle 1.");
  await submit.click();
  await expect(status).toHaveText("Wird gesendet …");
  release();
  await expect(dialog.getByRole("alert")).toBeVisible();
  expect(await status.textContent()).toBe("");
});

test("on a very low screen the footer of the form does not stay in place", async ({ page }, testInfo) => {
  const { dialog } = await openForm(page, testInfo);
  await page.setViewportSize({ width: 320, height: 256 });
  await dialog.evaluate((element) => element.scrollTo({ top: 0 }));
  await expect(dialog.getByTestId("signature-request-footer")).not.toBeInViewport();
});

test("while the signature is on its way, the button that sends looks and says so", async ({
  page,
}, testInfo) => {
  const { dialog, finish } = await openSignDialog(page, testInfo);
  // Schon vorher im Zugänglichkeitsbaum, sonst sagt ein Screenreader den ersten Text nicht an (WCAG 4.1.3).
  await expect(dialog.getByRole("status")).toHaveCount(1);
  await holdPosts(page, "**/api/sign/*/sign");
  await finish.click();
  await expect(dialog.getByRole("status")).toHaveText("Wird gesendet …");
  await expect(finish).toHaveAttribute("aria-disabled", "true");
  await expect
    .poll(() => finish.evaluate((node) => Number(getComputedStyle(node).opacity)))
    .toBeLessThan(0.5);
  await expect(finish).toBeFocused();
});

test("while the signature is on its way, the drawing stays as it was sent", async ({ page }, testInfo) => {
  const { dialog, finish } = await openSignDialog(page, testInfo);
  const sent = postsTo(page, "/sign");
  const release = await holdPosts(page, "**/api/sign/*/sign");
  const pad = dialog.getByTestId("signature-pad");
  const drawing = () => pad.evaluate((node) => (node as HTMLCanvasElement).toDataURL());
  const before = await drawing();
  await finish.click();
  await expect(dialog.getByRole("status")).toHaveText("Wird gesendet …");
  await finish.click({ force: true });
  await dialog.getByRole("button", { name: "Löschen" }).click({ force: true });
  const box = await pad.boundingBox();
  if (!box) throw new Error("No signature pad.");
  await page.mouse.move(box.x + 40, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + 110, { steps: 8 });
  await page.mouse.up();
  // Ein Strich, der jetzt dazukäme, stünde im Dialog, aber nicht im PDF.
  expect((await drawing()) === before, "the drawing changed while it was sent").toBe(true);
  release();
  await expect(dialog.getByRole("alert")).toHaveText(REASON);
  expect(sent.length).toBe(1);
  await expect(finish).toBeEnabled();
});

test("in a browser without `closedby` one Escape does not close the dialog while sending", async ({
  page,
}, testInfo) => {
  const { dialog, finish } = await openSignDialog(page, testInfo);
  await holdPosts(page, "**/api/sign/*/sign");
  await finish.click();
  await expect(finish).toHaveAttribute("aria-busy", "true");
  await dialog.evaluate((element) => element.removeAttribute("closedby"));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await expect(dialog).toBeVisible();
});

test("without an answer the dialog says so and lets go, but does not sign a second time", async ({
  page,
}, testInfo) => {
  const { dialog, finish } = await openSignDialog(page, testInfo);
  const sent = postsTo(page, "/sign");
  const release = await holdPosts(page, "**/api/sign/*/sign");
  await page.clock.install();
  await finish.click();
  await expect(dialog.getByRole("status")).toHaveText("Wird gesendet …");
  await page.clock.fastForward(31_000);
  const noAnswer =
    "Noch keine Antwort. Ob unterschrieben wurde, zeigt sich nach dem Neuladen der Seite: Wenn ja, gilt der Link nicht mehr.";
  await expect(dialog.getByRole("status")).toHaveText(noAnswer);
  await finish.click({ force: true });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  // Auf der Seite dasselbe; der Fokus bleibt am Auslöser, und der öffnet nichts, solange es offen ist.
  const open = page.getByRole("button", { name: "Unterschreiben …" });
  await expect(page.getByRole("status").filter({ hasText: noAnswer })).toBeVisible();
  await expect(open).toBeFocused();
  await expect(open).toBeDisabled();
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  expect(sent.length).toBe(1);
  // Kommt die Antwort doch noch, steht sie beim nächsten Öffnen im Dialog.
  release();
  await expect(open).toBeEnabled();
  await open.click();
  await expect(dialog.getByRole("alert")).toHaveText(REASON);
});

for (const { what, lose } of [
  { what: "a connection lost", lose: (route: Route) => route.abort("connectionreset") },
  // Ein Proxy, dem der Server zu lange braucht, antwortet mit einer eigenen Seite.
  { what: "a proxy's timeout", lose: (route: Route) => route.fulfill({ status: 504, body: "<h1>504</h1>" }) },
  // Reißt ihm die Verbindung zum Server ab, ebenso.
  { what: "a proxy's error", lose: (route: Route) => route.fulfill({ status: 502, body: "<h1>502</h1>" }) },
])
  test(`${what} after the wait does not hide that the signature may have been set`, async ({
    page,
  }, testInfo) => {
    const { dialog, finish } = await openSignDialog(page, testInfo);
    const cut = Promise.withResolvers<void>();
    await page.route("**/api/sign/*/sign", async (route) => {
      await cut.promise;
      await lose(route);
    });
    const sent = postsTo(page, "/sign");
    await page.clock.install();
    await finish.click();
    await expect(dialog.getByRole("status")).toHaveText("Wird gesendet …");
    await page.clock.fastForward(31_000);
    await expect(dialog.getByRole("status")).toContainText("Noch keine Antwort.");
    cut.resolve();
    const lost =
      "Der Server ist nicht erreichbar. Ob unterschrieben wurde, zeigt sich nach dem Neuladen der Seite: Wenn ja, gilt der Link nicht mehr.";
    await expect(dialog.getByRole("alert")).toHaveText(lost);
    // Auch ein zweiter Versuch, der sofort scheitert, sagt nichts über den ersten.
    await finish.click();
    await expect.poll(() => sent.length).toBe(2);
    await expect(finish).toBeEnabled();
    await expect(dialog.getByRole("alert")).toHaveText(lost);
  });

test("an answer lost at once does not hide either that the signature was set", async ({
  page,
  context,
}, testInfo) => {
  const { dialog, finish } = await openSignDialog(page, testInfo);
  await page.route("**/api/sign/*/sign", async (route) => {
    await route.fetch();
    await route.abort("connectionreset");
  });
  await finish.click();
  const lost =
    "Der Server ist nicht erreichbar. Ob unterschrieben wurde, zeigt sich nach dem Neuladen der Seite: Wenn ja, gilt der Link nicht mehr.";
  await expect(dialog.getByRole("alert")).toHaveText(lost);
  // Ohne Netz geht der zweite Versuch sicher nicht hinaus; der erste kann trotzdem gelungen sein.
  await context.setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await finish.click();
  await expect(finish).toBeEnabled();
  await expect(dialog.getByRole("alert")).toHaveText(lost);
  await context.setOffline(false);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Link nicht gültig");
});

test("an answer lost while declining says that it may have been declined", async ({ page }, testInfo) => {
  await openSignPage(page, testInfo);
  await page.route("**/api/sign/*/decline", async (route) => {
    await route.fetch();
    await route.abort("connectionreset");
  });
  await page.getByRole("button", { name: "Ablehnen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Ablehnen" });
  await dialog.getByRole("button", { name: "Ablehnen", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Der Server ist nicht erreichbar. Ob abgelehnt wurde, zeigt sich nach dem Neuladen der Seite: Wenn ja, gilt der Link nicht mehr.",
  );
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Link nicht gültig");
});

test("a refusal that comes after the dialog was closed is said on the page", async ({ page }, testInfo) => {
  const { dialog, finish } = await openSignDialog(page, testInfo);
  const release = await holdPosts(page, "**/api/sign/*/sign");
  await page.clock.install();
  await finish.click();
  await expect(dialog.getByRole("status")).toHaveText("Wird gesendet …");
  await page.clock.fastForward(31_000);
  await expect(dialog.getByRole("status")).toContainText("Noch keine Antwort.");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  release();
  // Sonst verschwände nur der Hinweis, und nichts sagte, dass nicht unterschrieben wurde.
  await expect(page.getByRole("alert")).toHaveText(REASON);
  // Im Dialog gelesen und geschlossen, steht sie nicht noch einmal da.
  await page.getByRole("button", { name: "Unterschreiben …" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(REASON);
  await expect(page.getByRole("alert")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});
