import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { checkSignatures } from "@schreibzeug/pdf-sign";
import { makeP12 } from "@schreibzeug/pdf-sign/testing";
import {
  collectErrors,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  storedDocx,
  upload,
} from "./app";

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

/** Füllt den Dialog „Digital signieren“ aus und signiert. */
const signWith = async (page: Page, certificate: string, password: string, reason: string) => {
  const dialog = page.getByRole("dialog", { name: "Digital signieren" });
  if ((await dialog.count()) === 0) {
    await page.getByRole("menubar").getByRole("menuitem", { name: "Kommentieren", exact: true }).click();
    await page.getByRole("menuitem", { name: "Digital signieren …" }).click();
  }
  await dialog.getByLabel("Zertifikat (.p12 oder .pfx)").setInputFiles(certificate);
  await dialog.getByLabel("Passwort des Zertifikats").fill(password);
  await dialog.getByLabel("Grund").fill(reason);
  await dialog.getByRole("button", { name: "Signieren" }).click();
  return dialog;
};

test("signs a PDF twice with certificates, shows the signatures checked and warns before they break", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const certificate = testInfo.outputPath("anna.p12");
  writeFileSync(certificate, makeP12("Anna Berger", "geheim"));
  const second = testInfo.outputPath("bernd.p12");
  writeFileSync(second, makeP12("Bernd Krause", "geheim"));

  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const fileId = openFileId(page);
  await expect(page.getByTestId("signature-notice")).toHaveCount(0);

  const dialog = await signWith(page, certificate, "falsch", "Auftrag bestätigt");
  await expect(dialog.getByRole("alert")).toHaveText("Das Passwort passt nicht zur Zertifikatsdatei.");
  await signWith(page, certificate, "geheim", "Auftrag bestätigt");
  await expect(dialog).toHaveCount(0);

  // The signed version opens in place of the old one, with its signature checked.
  const notice = page.getByTestId("signature-notice");
  await expect(notice).toContainText("Digital signiert von Anna Berger", { timeout: 60_000 });
  await expect(notice).toContainText("Grund: Auftrag bestätigt");
  await expect(notice).toContainText("Signatur gültig (selbst ausgestelltes Zertifikat");

  const [check] = await checkSignatures(await storedDocx(page, fileId));
  expect(check).toMatchObject({ signer: "Anna Berger", intact: true, coversWholeFile: true });

  // Eine zweite Signatur kommt an die signierte Datei; die erste bleibt unversehrt. Erst wenn die
  // Engine die signierte Fassung geöffnet hat: Ein Menü, das vorher aufgeht, schließt das Neuladen.
  await expectEditorReady(page, errors);
  await signWith(page, second, "geheim", "Angenommen");
  await expect(dialog).toHaveCount(0);
  await expect(notice).toContainText("Digital signiert von Bernd Krause", { timeout: 60_000 });
  await expectEditorReady(page, errors);
  expect(await checkSignatures(await storedDocx(page, fileId))).toMatchObject([
    { signer: "Anna Berger", intact: true, coversWholeFile: false },
    { signer: "Bernd Krause", intact: true, coversWholeFile: true },
  ]);

  // Eine Änderung am signierten PDF sagt, was das Speichern täte. Der Dialog speichert sie und signiert den neuen Stand.
  await page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Seite nach rechts drehen" })
    .click();
  await expect(notice).toContainText("Beim Speichern wird die Signatur ungültig.");
  await signWith(page, second, "geheim", "Nachtrag");
  await expect(notice).toContainText("Grund: Nachtrag", { timeout: 60_000 });
  const extended = { intact: true, coversWholeFile: false };
  expect(await checkSignatures(await storedDocx(page, fileId))).toMatchObject([
    extended,
    extended,
    { signer: "Bernd Krause", intact: true, coversWholeFile: true },
  ]);
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});
