import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { collectErrors, credentialsFor, expectEditorReady, signUp } from "./app";
import { violations } from "./axe";
import { openRequests, openSignDialog } from "./signing";
import { test } from "./test";

/**
 * Unterschreiben über einen Link, ohne Konto (docs/internals/pdf-signatures.md, „Signatures from others“): Die Person,
 * der das PDF gehört, legt den Vorgang über die API an; die angefragte Person öffnet ihren Link in
 * einem Browser ohne Sitzung, sieht das PDF und unterschreibt oder lehnt ab.
 */

const formular = readFileSync(join(import.meta.dirname, "../test-files/formular.pdf"));

type Created = { id: string; fileId: string; signers: Array<{ token: string }> };

const requestSignatures = async (
  page: Page,
  testInfo: Parameters<typeof credentialsFor>[0],
  requester = "Anna Berger",
) => {
  await signUp(page, { ...credentialsFor(testInfo), name: requester });
  const uploaded = await page.request.post("/api/files", {
    multipart: { file: { name: "Vertrag.pdf", mimeType: "application/pdf", buffer: formular } },
  });
  expect(uploaded.ok(), await uploaded.text()).toBe(true);
  const file = (await uploaded.json()) as { id: string; version: number };
  const created = await page.request.post(`/api/files/${file.id}/signature-requests`, {
    data: {
      version: file.version,
      days: 7,
      signers: [
        {
          name: "Clara Diehl",
          email: "clara@example.org",
          fields: [{ page: 1, x: 0.55, y: 0.8, width: 0.35, height: 0.08 }],
        },
        {
          name: "Dora Engel",
          email: "dora@example.org",
          fields: [{ page: 0, x: 0.1, y: 0.8, width: 0.3, height: 0.08 }],
        },
      ],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  return (await created.json()) as Created;
};

/** Ein Browser ohne Sitzung, wie bei der Person, die den Link bekommt. */
const guestPage = async (
  browser: Browser,
  baseURL: string | undefined,
  colorScheme: "light" | "dark" = "light",
) => {
  const context = await browser.newContext({ ...(baseURL ? { baseURL } : {}), locale: "de-DE", colorScheme });
  return context.newPage();
};

const drawSignature = async (page: Page) => {
  const pad = page.getByTestId("signature-pad");
  const box = await pad.boundingBox();
  if (!box) throw new Error("The signature pad is not visible.");
  await page.mouse.move(box.x + 40, box.y + 110);
  await page.mouse.down();
  for (const [x, y] of [
    [80, 40],
    [120, 120],
    [170, 50],
    [220, 115],
    [300, 70],
  ] as const) {
    await page.mouse.move(box.x + x, box.y + y, { steps: 6 });
  }
  await page.mouse.up();
};

/** Die Ink-Anmerkungen je Seite. */
const inksPerPage = async (pdf: Uint8Array) => {
  const doc = await PDFDocument.load(pdf);
  return doc
    .getPages()
    .map(
      (page) =>
        (page.node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [])
          .map((ref) => doc.context.lookup(ref, PDFDict))
          .filter((annot) => annot.get(PDFName.of("Subtype")) === PDFName.of("Ink")).length,
    );
};

const INVALID = "Dieser Link zum Unterschreiben gilt nicht (mehr).";

test("the signing page says in plain words why the PDF does not open (#774)", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const request = await requestSignatures(page, testInfo);
  const guest = await guestPage(browser, baseURL);
  await guest.context().route("**/frame/editor/pdf/**", (route) => route.abort());
  await guest.goto(`/sign/${request.signers[0]?.token}`);
  await expect(guest.getByTestId("signing-document")).toHaveText(
    "Das PDF ließ sich nicht öffnen. Der Server ist nicht erreichbar. Lade die Seite später neu.",
  );
  await expect(guest.getByTestId("signing-document")).toHaveRole("alert");
});

test("a PDF that does not open tells the guest whom to ask, and cannot be signed (#774)", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const request = await requestSignatures(page, testInfo);
  const guest = await guestPage(browser, baseURL);
  await guest
    .context()
    .route("**/api/sign/*/content", (route) =>
      route.fulfill({ contentType: "application/pdf", body: "%PDF-1.7 kaputt" }),
    );
  await guest.goto(`/sign/${request.signers[0]?.token}`);
  await expect(guest.getByTestId("signing-document")).toHaveText(
    "Das PDF ließ sich nicht öffnen. Sag bitte der Person Bescheid, die dich um die Unterschrift bittet.",
  );
  await expect(guest.getByRole("button", { name: "Unterschreiben …" })).toBeDisabled();
});

test("someone without an account signs the PDF in their fields through their link", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const request = await requestSignatures(page, testInfo);
  const guest = await guestPage(browser, baseURL);
  const errors = collectErrors(guest);
  // Am selben Gerät hat schon jemand anderes im Editor unterschrieben (signature-dialog.tsx).
  const someoneElse = JSON.stringify([
    [
      { x: 1, y: 1 },
      { x: 2, y: 2 },
    ],
  ]);
  await guest.addInitScript((strokes) => localStorage.setItem("schreibzeug:signature", strokes), someoneElse);
  await guest.goto(`/sign/${request.signers[0]?.token}`);

  await expect(guest.getByRole("heading", { level: 1 })).toHaveText("Unterschrift erbeten");
  await expect(guest.getByText("Du unterschreibst als Clara Diehl.")).toBeVisible();
  await expect(guest.getByTestId("signing-request")).toHaveText(
    "Anna Berger bittet dich, „Vertrag.pdf“ zu unterschreiben.",
  );
  await expect(guest.getByTestId("signing-fields")).toContainText("Seite 2");
  await expect(guest.getByText("Einfache elektronische Signatur", { exact: false })).toBeVisible();
  const status = guest.getByTestId("signing-document");
  await expect(status).toHaveAttribute("data-status", "ready", { timeout: 90_000 });
  expect(errors).toEqual([]);

  await guest.getByRole("button", { name: "Unterschreiben …" }).click();
  // Die Unterschrift einer anderen Person wird nicht angeboten.
  await expect(guest.getByRole("button", { name: "Letzte Unterschrift" })).toHaveCount(0);
  await drawSignature(guest);
  await guest.getByRole("button", { name: "Unterschreiben und abschließen" }).click();
  await expect(guest.getByTestId("signing-done")).toHaveText(
    "Danke, Clara Diehl. Deine Unterschrift ist im PDF; dieser Link gilt jetzt nicht mehr.",
  );
  const heading = guest.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText("Unterschrieben");
  await expect(heading).toBeFocused();
  await expect(guest).toHaveTitle("Unterschrieben");
  // Und die des Gasts bleibt nicht im Browser.
  expect(await guest.evaluate(() => localStorage.getItem("schreibzeug:signature"))).toBe(someoneElse);

  const signed = await page.request.get(`/api/signature-requests/${request.id}/content`);
  expect(await inksPerPage(new Uint8Array(await signed.body()))).toEqual([0, 1, 0]);

  await guest.reload();
  await expect(guest.getByRole("alert")).toHaveText(INVALID);
  await expect(guest.getByRole("heading", { level: 1 })).toHaveText("Link nicht gültig");
});

test("a used link says that there is nothing more to do, and any other link that does not hold the same", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const { dialog, finish } = await openSignDialog(page, testInfo);
  // Der Server setzt die Unterschrift, nur seine Antwort geht verloren (#362).
  await page.route("**/api/sign/*/sign", async (route) => {
    expect((await route.fetch()).ok()).toBe(true);
    await route.abort("connectionreset");
  });
  await finish.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 568 });
  await page.reload();
  const hint =
    "Hast du schon unterschrieben oder abgelehnt, ist nichts weiter zu tun. Sonst bitte die Person, die dich um die Unterschrift gebeten hat, um einen neuen Link.";
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Link nicht gültig");
  await expect(page.getByText(hint)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  // Der Server nennt keinen Grund, also steht bei jedem anderen Link dasselbe.
  const guest = await guestPage(browser, baseURL);
  await guest.goto("/sign/gibt-es-nicht");
  await expect(guest.getByText(hint)).toBeVisible();
});

test("someone declines, and the request ends for everyone", async ({ page, browser, baseURL }, testInfo) => {
  const request = await requestSignatures(page, testInfo);
  const guest = await guestPage(browser, baseURL);
  await guest.goto(`/sign/${request.signers[1]?.token}`);
  await guest.getByRole("button", { name: "Ablehnen …" }).click();
  // Der Fokus steht gleich im Feld; die Folgen darüber sind deshalb die Beschreibung des Dialogs (#354).
  await expect(guest.getByLabel("Grund (freiwillig)")).toBeFocused();
  await expect(guest.getByRole("dialog", { name: "Ablehnen" })).toHaveAccessibleDescription(
    "Wenn du ablehnst, endet der Vorgang für alle, und Anna Berger sieht, dass du abgelehnt hast.",
  );
  // Wer den Grund liest, steht am Feld, bevor jemand ihn schreibt (#730).
  await expect(guest.getByLabel("Grund (freiwillig)")).toHaveAccessibleDescription(
    "Anna Berger kann den Grund lesen. Andere, die unterschreiben sollen, sehen ihn nicht.",
  );
  await guest.getByLabel("Grund (freiwillig)").fill("Der Preis stimmt nicht.\nBitte neu rechnen.");
  await guest.getByRole("button", { name: "Ablehnen", exact: true }).click();
  await expect(guest.getByTestId("signing-done")).toHaveText(
    "Du hast abgelehnt. Anna Berger sieht das; dieser Link gilt jetzt nicht mehr.",
  );

  await guest.goto(`/sign/${request.signers[0]?.token}`);
  await expect(guest.getByRole("alert")).toHaveText(INVALID);

  // Die anfordernde Person liest ihn bei der Person, die abgelehnt hat.
  const errors = collectErrors(page);
  await page.goto(`/edit/${request.fileId}`);
  await expectEditorReady(page, errors);
  const dialog = await openRequests(page);
  const people = dialog.getByTestId("signature-request").getByRole("listitem");
  const reason = people.filter({ hasText: "Dora Engel" }).getByTestId("decline-reason");
  await expect(reason).toBeVisible();
  expect(await reason.textContent()).toBe("Der Preis stimmt nicht.\nBitte neu rechnen.");
  await expect(reason).toHaveCSS("white-space", "pre-wrap");
  await expect(dialog.getByTestId("decline-reason")).toHaveCount(1);
});

test("the dialog to decline does not scroll sideways for a long name of who asked", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const name = "Donaudampfschifffahrtsgesellschaftskapitaensanwaerterin";
  const request = await requestSignatures(page, testInfo, name);
  const guest = await guestPage(browser, baseURL);
  await guest.setViewportSize({ width: 320, height: 740 });
  await guest.goto(`/sign/${request.signers[1]?.token}`);
  await guest.getByRole("button", { name: "Ablehnen …" }).click();
  const dialog = guest.getByRole("dialog", { name: "Ablehnen" });
  await expect(dialog).toContainText(name);
  expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

test("closing the dialog while the decline is on its way still says it was declined", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const request = await requestSignatures(page, testInfo);
  const guest = await guestPage(browser, baseURL);
  // Die Ablehnung braucht, bis die Person den Dialog schließt; ankommen tut sie trotzdem.
  let release = () => {};
  const closed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await guest.route("**/api/sign/*/decline", async (route) => {
    await closed;
    await route.continue();
  });
  await guest.goto(`/sign/${request.signers[1]?.token}`);
  await guest.getByRole("button", { name: "Ablehnen …" }).click();
  const sent = guest.waitForRequest("**/api/sign/*/decline");
  await guest.getByRole("button", { name: "Ablehnen", exact: true }).click();
  await sent;
  await guest.keyboard.press("Escape");
  const answered = guest.waitForResponse("**/api/sign/*/decline");
  release();
  expect((await answered).ok()).toBe(true);

  // Der Server hat abgelehnt; die Seite darf nicht weiter zum Unterschreiben einladen.
  await expect(guest.getByTestId("signing-done")).toHaveText(
    "Du hast abgelehnt. Anna Berger sieht das; dieser Link gilt jetzt nicht mehr.",
  );
});

test("a link that does not hold says so, without asking anyone to sign in", async ({ browser, baseURL }) => {
  const guest = await guestPage(browser, baseURL);
  await guest.goto("/sign/erfunden");
  await expect(guest.getByRole("alert")).toHaveText(INVALID);
  await expect(guest).toHaveURL(/\/sign\/erfunden$/);
});

for (const scheme of ["light", "dark"] as const) {
  test(`the page keeps to WCAG 2.2 AA as far as axe checks (${scheme})`, async ({
    page,
    browser,
    baseURL,
  }, testInfo) => {
    const request = await requestSignatures(page, testInfo);
    const guest = await guestPage(browser, baseURL, scheme);
    await guest.goto(`/sign/${request.signers[0]?.token}`);
    await expect(guest.getByTestId("signing-document")).toHaveAttribute("data-status", "ready", {
      timeout: 90_000,
    });
    expect(await violations(guest), "page").toEqual([]);
    await guest.getByRole("button", { name: "Ablehnen …" }).click();
    expect(await violations(guest), "decline").toEqual([]);
  });
}

test("on a small phone the PDF keeps most of the screen, below what the person reads", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const request = await requestSignatures(page, testInfo);
  const context = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    locale: "de-DE",
    viewport: { width: 360, height: 640 },
  });
  const guest = await context.newPage();
  await guest.goto(`/sign/${request.signers[0]?.token}`);
  const document = guest.getByTestId("signing-document");
  await expect(document).toHaveAttribute("data-status", "ready", { timeout: 90_000 });
  const area = await document.locator("..").boundingBox();
  expect(area?.height ?? 0).toBeGreaterThanOrEqual(0.8 * 640);
  // „Seite 2“ zeigt die Seite: Am Handy liegt das PDF unter dem Text, also dorthin.
  await guest.getByRole("button", { name: "Seite 2 zeigen" }).click();
  await expect.poll(() => guest.evaluate(() => window.scrollY)).toBeGreaterThan(200);
});

// #193: Ohne feste Höhe der Seite griff `height: 100%` des Frames am Handy nicht, er blieb bei 150 px.
for (const viewport of [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
]) {
  test(`on a ${viewport.width}×${viewport.height} phone the engine frame fills the area of the PDF`, async ({
    page,
    browser,
    baseURL,
  }, testInfo) => {
    const request = await requestSignatures(page, testInfo);
    const context = await browser.newContext({ ...(baseURL ? { baseURL } : {}), locale: "de-DE", viewport });
    const guest = await context.newPage();
    await guest.goto(`/sign/${request.signers[0]?.token}`);
    await expect(guest.getByTestId("signing-document")).toHaveAttribute("data-status", "ready", {
      timeout: 90_000,
    });
    const frame = guest.getByTestId("engine-frame");
    const area = await frame.locator("..").boundingBox();
    const shown = await frame.boundingBox();
    expect(area?.height ?? 0).toBeGreaterThanOrEqual(0.8 * viewport.height);
    expect(shown?.height ?? 0).toBeGreaterThanOrEqual(area?.height ?? Number.POSITIVE_INFINITY);
    // Lesen und blättern: „Seite 2“ bringt das PDF ins Bild, und der Frame liegt dann im Fenster.
    await guest.getByRole("button", { name: "Seite 2 zeigen" }).click();
    await expect.poll(() => guest.evaluate(() => window.scrollY)).toBeGreaterThan(200);
    await expect
      .poll(async () => {
        const box = await frame.boundingBox();
        return box ? Math.min(box.y + box.height, viewport.height) - Math.max(box.y, 0) : 0;
      })
      .toBeGreaterThanOrEqual(0.5 * viewport.height);
  });
}

test("on a desktop the engine frame keeps the height of the page, beside the panel", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const request = await requestSignatures(page, testInfo);
  const context = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    locale: "de-DE",
    viewport: { width: 1280, height: 800 },
  });
  const guest = await context.newPage();
  await guest.goto(`/sign/${request.signers[0]?.token}`);
  await expect(guest.getByTestId("signing-document")).toHaveAttribute("data-status", "ready", {
    timeout: 90_000,
  });
  const frame = await guest.getByTestId("engine-frame").boundingBox();
  const main = await guest.getByRole("main").boundingBox();
  expect(main?.height ?? 0).toBeCloseTo(800, 0);
  expect(frame?.height ?? 0).toBeCloseTo(main?.height ?? 0, 0);
});

test("on a small phone the signature keeps its shape, and the button its label", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const request = await requestSignatures(page, testInfo);
  const context = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    locale: "de-DE",
    viewport: { width: 360, height: 640 },
  });
  const guest = await context.newPage();
  await guest.goto(`/sign/${request.signers[0]?.token}`);
  await expect(guest.getByTestId("signing-document")).toHaveAttribute("data-status", "ready", {
    timeout: 90_000,
  });
  await guest.getByRole("button", { name: "Unterschreiben …" }).click();
  // Schmaler gezeigt, aber im Verhältnis 440 : 160, sonst käme ein Kreis als Ellipse ins PDF.
  const pad = await guest.getByTestId("signature-pad").boundingBox();
  expect((pad?.width ?? 0) / (pad?.height ?? 1)).toBeCloseTo(440 / 160, 1);
  expect(pad?.width ?? 0).toBeLessThan(360);
  const action = guest.getByRole("button", { name: "Unterschreiben und abschließen" });
  expect(await action.evaluate((button) => button.scrollHeight <= button.clientHeight)).toBe(true);
});

test("when sending the signature fails, the dialog stays with the drawing and says why", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const request = await requestSignatures(page, testInfo);
  const guest = await guestPage(browser, baseURL);
  await guest.goto(`/sign/${request.signers[0]?.token}`);
  await expect(guest.getByTestId("signing-document")).toHaveAttribute("data-status", "ready", {
    timeout: 90_000,
  });
  let refused = false;
  await guest.route("**/api/sign/*/sign", async (route) => {
    if (refused) return route.continue();
    refused = true;
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: { kind: "internal", message: "Gerade geht es nicht." } }),
    });
  });
  await guest.getByRole("button", { name: "Unterschreiben …" }).click();
  const dialog = guest.getByRole("dialog", { name: "Unterschreiben" });
  await expect
    .soft(dialog)
    .toHaveAccessibleDescription(
      "Zeichne deine Unterschrift mit Maus, Stift oder Finger. Sie kommt in alle deine Felder; danach ist das PDF für dich abgeschlossen.",
    );
  await expect(dialog.getByRole("button", { name: "Abbrechen" })).toBeFocused();
  await drawSignature(guest);
  const action = dialog.getByRole("button", { name: "Unterschreiben und abschließen" });
  await action.click();
  await expect(dialog.getByRole("alert")).toContainText("Gerade geht es nicht.");
  await expect(action).toBeEnabled();
  expect(await guest.evaluate(() => Boolean(document.activeElement?.closest("dialog")))).toBe(true);
  // Noch einmal, mit derselben Zeichnung.
  await action.click();
  await expect(guest.getByRole("heading", { level: 1 })).toHaveText("Unterschrieben");
});

test("while the signature is on its way, a second click does not send it again", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const request = await requestSignatures(page, testInfo);
  const guest = await guestPage(browser, baseURL);
  await guest.goto(`/sign/${request.signers[0]?.token}`);
  await expect(guest.getByTestId("signing-document")).toHaveAttribute("data-status", "ready", {
    timeout: 90_000,
  });
  let sent = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await guest.route("**/api/sign/*/sign", async (route) => {
    sent += 1;
    await held;
    await route.continue();
  });
  await guest.getByRole("button", { name: "Unterschreiben …" }).click();
  await drawSignature(guest);
  const action = guest
    .getByRole("dialog", { name: "Unterschreiben" })
    .getByRole("button", { name: "Unterschreiben und abschließen" });
  await action.click();
  await expect(action).toHaveAttribute("aria-busy", "true");
  // Der Knopf bleibt im Fokus, schickt aber nichts mehr. `force`: Playwright wartete sonst auf `aria-disabled`.
  await action.click({ force: true });
  release();
  await expect(guest.getByRole("heading", { level: 1 })).toHaveText("Unterschrieben");
  expect(sent).toBe(1);
});
