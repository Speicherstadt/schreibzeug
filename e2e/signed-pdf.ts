import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page, TestInfo } from "@playwright/test";
import { readIdentity, signPdf } from "@schreibzeug/pdf-sign";
import { makeP12 } from "@schreibzeug/pdf-sign/testing";
import { PDFDocument } from "pdf-lib";
import { collectErrors, openDocument, openOwnFolder, upload } from "./app";

/** PDFs, die jemand mit einem Zertifikat signiert, und was die Tests damit tun. */

export const formular = new Uint8Array(readFileSync(join(import.meta.dirname, "../test-files/formular.pdf")));
/** Wie „Digital signieren …“ es tut (use-digital-signing.tsx), je Grund eine Signatur. */
export const signed = async (pdf: Uint8Array, ...reasons: string[]): Promise<Uint8Array> => {
  const [reason, ...rest] = reasons;
  if (!reason) return pdf;
  const identity = await readIdentity(makeP12("Anna Berger", "geheim"), "geheim");
  if (!identity.ok) throw new Error("No identity.");
  const result = await signPdf(pdf, identity.value, { reason, date: new Date() });
  if (!result.ok) throw new Error("Not signed.");
  return signed(result.value, ...rest);
};

export const rotationOf = async (bytes: Uint8Array) =>
  (await PDFDocument.load(bytes)).getPage(0).getRotation().angle;

export const openPdf = async (page: Page, testInfo: TestInfo, pdf: Uint8Array) => {
  const errors = collectErrors(page);
  const path = testInfo.outputPath("vertrag.pdf");
  await writeFile(path, pdf);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "vertrag.pdf");
  await openDocument(page, "vertrag.pdf", errors);
  return errors;
};

export const rotate = (page: Page) =>
  page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Seite nach rechts drehen" })
    .click();

export const chooseMenu = async (page: Page, menu: string, item: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: menu, exact: true }).click();
  await page.getByRole("menuitem", { name: item }).click();
};

/** „Digital signieren …“ mit einem eigenen Zertifikat; gibt den Dialog zurück, in dem eine Absage steht. */
export const signDigitally = async (page: Page, name: string) => {
  await chooseMenu(page, "Kommentieren", "Digital signieren …");
  const dialog = page.getByRole("dialog", { name: "Digital signieren" });
  await dialog.getByLabel("Zertifikat (.p12 oder .pfx)").setInputFiles({
    name: "zertifikat.p12",
    mimeType: "application/x-pkcs12",
    buffer: Buffer.from(makeP12(name, "geheim")),
  });
  await dialog.getByLabel("Passwort des Zertifikats").fill("geheim");
  await dialog.getByRole("button", { name: "Signieren" }).click();
  return dialog;
};
