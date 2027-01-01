import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { textlessPages } from "@schreibzeug/pdf-ocr";
import { collectErrors, openDocument, openFileId, openOwnFolder, storedDocx, upload } from "./app";
import { scannedLetter, shownText } from "./scan";

test("recognises the text of a scanned PDF and stores it searchable", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  const scan = testInfo.outputPath("scan.pdf");
  writeFileSync(scan, await scannedLetter(page));
  await upload(page, scan, "scan.pdf");
  await openDocument(page, "scan.pdf", errors);
  const fileId = openFileId(page);

  // A PDF of images says so, and offers to recognise its text.
  const notice = page.getByTestId("scan-notice");
  await expect(notice).toContainText("Dieses PDF besteht nur aus Bildern");
  await notice.getByRole("button", { name: "Text erkennen" }).click();
  const dialog = page.getByRole("dialog", { name: "Text erkennen" });
  await dialog.getByRole("button", { name: "Text erkennen" }).click();
  await expect(dialog.getByRole("status")).toBeVisible();
  await expect(dialog).toHaveCount(0, { timeout: 180_000 });

  // The new version opens: no longer only images.
  await expect(notice).toHaveCount(0, { timeout: 60_000 });
  const stored = await storedDocx(page, fileId);
  expect((await textlessPages(stored)).textless).toEqual([]);
  const text = await shownText(stored);
  expect(text).toContain("Rechnung 4711");
  expect(text).toContain("Oktober");

  // A second run, once the new version is open, finds nothing left to do.
  await expect(
    page
      .getByRole("toolbar", { name: "PDF-Werkzeuge" })
      .getByRole("button", { name: "Seite nach rechts drehen" }),
  ).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("menubar").getByRole("menuitem", { name: "Seiten", exact: true }).click();
  await page.getByRole("menuitem", { name: "Text erkennen (OCR) …" }).click();
  await dialog.getByRole("button", { name: "Text erkennen" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Jede Seite des PDFs enthält schon Text.");
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});

for (const [what, files] of [
  ["worker", "**/ocr/worker.min.js"],
  ["core", "**/ocr/tesseract-core*"],
  ["languages", "**/ocr/*.traineddata*"],
] as const)
  test(`says that the server cannot be reached when the recognition's ${what} cannot load (#462)`, async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    const scan = testInfo.outputPath("scan.pdf");
    writeFileSync(scan, await scannedLetter(page));
    await upload(page, scan, "scan.pdf");
    await openDocument(page, "scan.pdf", errors);
    await page.getByTestId("scan-notice").getByRole("button", { name: "Text erkennen" }).click();
    const dialog = page.getByRole("dialog", { name: "Text erkennen" });
    await page.context().route(files, (route) => route.abort());
    await dialog.getByRole("button", { name: "Text erkennen" }).click();
    await expect(dialog.getByRole("alert")).toHaveText(
      "Der Text konnte nicht erkannt werden: Der Server ist nicht erreichbar.",
      { timeout: 30_000 },
    );
  });
