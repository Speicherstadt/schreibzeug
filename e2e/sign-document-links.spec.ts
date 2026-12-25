import { type Browser, devices, expect, type Page, type TestInfo } from "@playwright/test";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import { credentialsFor, signUp } from "./app";
import { drawAndFinish } from "./signing";
import { test } from "./test";

/** Links im PDF, das jemand ohne Konto über einen Link zum Unterschreiben ansieht (#524). */

const ADDRESS = "https://example.org/bedingungen";

/** Ein PDF, dessen Link auf der ersten Seite diese Adresse hat. */
const pdfLinkingTo = async (address: string) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const link = {
    Type: "Annot",
    Subtype: "Link",
    Rect: [72, 600, 300, 640],
    A: { S: "URI", URI: PDFString.of(address) },
  };
  sheet.node.set(PDFName.of("Annots"), pdf.context.obj([pdf.context.register(pdf.context.obj(link))]));
  return Buffer.from(await pdf.save());
};

/** Legt den Vorgang als Anna an und öffnet ihn als Clara in einem Browser ohne Sitzung. */
const openAsSigner = async (
  owner: Page,
  browser: Browser,
  testInfo: TestInfo,
  address: string,
  device: object = {},
) => {
  await signUp(owner, { ...credentialsFor(testInfo), name: "Anna Berger" });
  const uploaded = await owner.request.post("/api/files", {
    multipart: {
      file: { name: "Vertrag.pdf", mimeType: "application/pdf", buffer: await pdfLinkingTo(address) },
    },
  });
  const file = (await uploaded.json()) as { id: string; version: number };
  const fields = [{ page: 0, x: 0.1, y: 0.8, width: 0.3, height: 0.08 }];
  const created = await owner.request.post(`/api/files/${file.id}/signature-requests`, {
    data: {
      version: file.version,
      days: 7,
      signers: [{ name: "Clara Diehl", email: "clara@example.org", fields }],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { signers } = (await created.json()) as { signers: Array<{ token: string }> };

  const { baseURL } = testInfo.project.use;
  const context = await browser.newContext({ ...device, ...(baseURL ? { baseURL } : {}), locale: "de-DE" });
  const referers: Array<string | undefined> = [];
  // Nichts geht ins Netz.
  await context.route("https://example.org/**", (route) => {
    referers.push(route.request().headers().referer);
    return route.fulfill({ body: "Ziel" });
  });
  const guest = await context.newPage();
  await guest.goto(`/sign/${signers[0]?.token}`);
  const status = guest.getByTestId("signing-document");
  await expect(status).toHaveAttribute("data-status", "ready", { timeout: 90_000 });
  return { guest, referers };
};

/** Die Mitte des Links im Fenster. */
const linkAt = async (guest: Page) => {
  await guest.getByTestId("engine-frame").scrollIntoViewIfNeeded();
  return guest.getByTestId("engine-frame").evaluate((element: HTMLIFrameElement) => {
    const { AscPDF } = element.contentWindow as unknown as {
      AscPDF: { GetGlobalCoordsByPageCoords(x: number, y: number, page: number): { X: number; Y: number } };
    };
    const view = element.contentDocument?.getElementById("editor_sdk")?.getBoundingClientRect();
    const frame = element.getBoundingClientRect();
    const { X, Y } = AscPDF.GetGlobalCoordsByPageCoords(186, 842 - 620, 0);
    return { x: frame.left + (view?.left ?? 0) + X, y: frame.top + (view?.top ?? 0) + Y };
  });
};

const { defaultBrowserType: _, ...phone } = devices["Pixel 7"];

for (const { where, device } of [
  { where: "a click", device: { viewport: { width: 1280, height: 900 } } },
  { where: "a tap on a phone", device: phone },
])
  test(`${where} opens a link of the PDF without telling the target where it was, and signing goes on`, async ({
    page,
    browser,
  }, testInfo) => {
    const { guest, referers } = await openAsSigner(page, browser, testInfo, ADDRESS, device);
    const { x, y } = await linkAt(guest);
    const opened = guest.context().waitForEvent("page", { timeout: 10_000 });
    if (device === phone) await guest.touchscreen.tap(x, y);
    else await guest.mouse.click(x, y);
    const tab = await opened;
    await expect(tab).toHaveURL(ADDRESS);
    expect(await tab.evaluate(() => [window.opener, document.referrer])).toEqual([null, ""]);
    expect(referers).toEqual([undefined]);
    await tab.close();

    await drawAndFinish(guest);
  });

test("a link that would run a script opens nothing", async ({ page, browser }, testInfo) => {
  const { guest } = await openAsSigner(page, browser, testInfo, "javascript:alert(1)");
  const opened: string[] = [];
  guest.context().on("page", (tab) => opened.push(tab.url()));
  guest.on("dialog", (dialog) => {
    opened.push(dialog.message());
    void dialog.dismiss();
  });
  const { x, y } = await linkAt(guest);
  await guest.mouse.click(x, y);
  await guest.getByRole("button", { name: "Unterschreiben …" }).click();
  await expect(guest.getByTestId("signature-pad")).toBeVisible();
  expect(opened).toEqual([]);
});
