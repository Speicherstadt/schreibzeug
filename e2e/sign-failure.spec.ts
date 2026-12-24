import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, type Route, type TestInfo, test } from "@playwright/test";
import { collectErrors, credentialsFor, openDocument, openOwnFolder, signUp, upload } from "./app";
import { openRequests } from "./signing";

/**
 * Lehnt der Server ab, muss man es sehen und weitermachen können (#275): im Dialog „Unterschriften
 * anfordern“ und im Dialog zum Unterschreiben über einen Link.
 */

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

/** So lang wie die längste Meldung, die der Server beim Signieren gibt. */
const REASON =
  "Der Server kann gerade nicht signieren: Sein Zertifikat gilt nicht (mehr). Gespeichert wurde nichts. Die Verwaltung des Servers muss das Zertifikat erneuern.";

const refuse = (route: Route) =>
  route.fulfill({
    status: 500,
    contentType: "application/json",
    body: JSON.stringify({ error: { kind: "internal", message: REASON } }),
  });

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

const openSignDialog = async (page: Page, testInfo: TestInfo) => {
  await signUp(page, credentialsFor(testInfo));
  const uploaded = await page.request.post("/api/files", {
    multipart: {
      file: { name: "Vertrag.pdf", mimeType: "application/pdf", buffer: readFileSync(formular) },
    },
  });
  const file = (await uploaded.json()) as { id: string; version: number };
  const created = await page.request.post(`/api/files/${file.id}/signature-requests`, {
    data: {
      version: file.version,
      days: 7,
      signers: [
        {
          name: "Clara Diehl",
          email: "clara@example.org",
          fields: [{ page: 0, x: 0.55, y: 0.8, width: 0.35, height: 0.08 }],
        },
      ],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const request = (await created.json()) as { signers: [{ token: string }] };
  await page.goto(`/sign/${request.signers[0].token}`);
  await expect(page.getByTestId("signing-document")).toHaveAttribute("data-status", "ready", {
    timeout: 90_000,
  });
  await page.getByRole("button", { name: "Unterschreiben …" }).click();
  const dialog = page.getByRole("dialog", { name: "Unterschreiben" });
  const pad = await dialog.getByTestId("signature-pad").boundingBox();
  if (!pad) throw new Error("No signature pad.");
  await page.mouse.move(pad.x + 40, pad.y + 60);
  await page.mouse.down();
  await page.mouse.move(pad.x + 200, pad.y + 30, { steps: 8 });
  await page.mouse.up();
  return { dialog, finish: dialog.getByRole("button", { name: "Unterschreiben und abschließen" }) };
};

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

test("in a browser that closes the dialog all the same, the failure is there on opening it again", async ({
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
  await expect(open).toBeEnabled();
  await open.click();
  await expect(dialog.getByRole("alert")).toHaveText(REASON);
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
});

test("once it failed, the dialog closes again as before", async ({ page }, testInfo) => {
  const { dialog, finish } = await openSignDialog(page, testInfo);
  await page.route("**/api/sign/*/sign", refuse);
  await finish.click();
  await expect(dialog.getByRole("alert")).toHaveText(REASON);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});
