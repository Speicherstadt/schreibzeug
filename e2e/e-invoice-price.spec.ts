import { copyFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { collectErrors, openDocument, openOwnFolder, upload } from "./app";
import { openDialog, readEmbeddedInvoice } from "./einvoice";

/** E-Rechnung mit einem Einzelpreis unter einem Cent. */

test("reckons a unit price below a cent exactly, and writes it so", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/rechnung.docx"), "rechnung.docx");
  await openDocument(page, "rechnung.docx", errors);
  const dialog = await openDialog(page);
  await dialog.getByLabel("Menge, Position 1").fill("1000");
  const price = dialog.getByLabel("Einzelpreis, Position 1");
  const sums = dialog.getByLabel("Summen");

  // Mehr Stellen, als wir halten können: lieber fragen als runden.
  await price.fill("0,1234567");
  await expect(sums).not.toContainText("€");
  await price.fill("0,004");
  await expect(sums).toContainText("194,00 €");

  const download = page.waitForEvent("download", { timeout: 90_000 });
  await dialog.getByRole("button", { name: "E-Rechnung erstellen" }).click();
  const path = (await (await download).path()) as string;
  // Auch diese prüft die CI mit Mustang und KoSIT.
  await copyFile(path, testInfo.outputPath("einzelpreis.zugferd.pdf"));
  const embedded = await readEmbeddedInvoice(new Uint8Array(await readFile(path)));
  expect(embedded?.xml).toContain("<ram:ChargeAmount>0.004</ram:ChargeAmount>");
  expect(embedded?.invoice).toMatchObject({ ok: true, value: { net: 19_400 } });
});
