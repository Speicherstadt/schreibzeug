import { expect, type Page } from "@playwright/test";
import { collectErrors, expectEditorReady, openAs, openFileId, openOwnFolder } from "./app";
import { cuttableConnection } from "./connection";
import { clickBack, countUploads, leaveDialog, OPEN_CELL, PDF_FIELD, WORD } from "./leave";
import { test } from "./test";

/*
 * Der Editor ist getrennt und versucht noch, zurückzukommen (rund 90 s, #448): Wer dann geht, verliert nichts
 * ohne Rückfrage und hängt nicht fest.
 */

const inFolder = (page: Page) => page.getByRole("button", { name: "Neuer Ordner" });

for (const editor of [WORD, OPEN_CELL, PDF_FIELD]) {
  test(`${editor.name} zu zweit, nur die eigene Leitung ist weg, „Zurück“ speichert und geht`, async ({
    page,
    browser,
  }, testInfo) => {
    const connection = await cuttableConnection(page);
    await openOwnFolder(page, testInfo);
    await editor.open(page);
    const fileId = openFileId(page);
    const { page: other } = await openAs(browser, page.url(), testInfo);
    await expectEditorReady(other, collectErrors(other));
    await page.bringToFront();
    await editor.type(page);
    await connection.cut();
    await clickBack(page);
    await expect(inFolder(page)).toBeVisible({ timeout: 9_000 });
    expect(await editor.stored(page, fileId)).toContain("Neu");
  });

  // Allein endet die Sitzung mit dem Abriss, und eine Kopie von davor nimmt der Server nicht (restart.ts `isOld`).
  test(`${editor.name} allein und getrennt, „Zurück“ fragt, und wer bleibt, behält alles`, async ({
    page,
  }, testInfo) => {
    const connection = await cuttableConnection(page);
    await openOwnFolder(page, testInfo);
    await editor.open(page);
    const fileId = openFileId(page);
    await editor.type(page);
    await connection.cut();
    await clickBack(page);
    await expect(leaveDialog(page)).toBeVisible({ timeout: 11_000 });
    await leaveDialog(page).getByRole("button", { name: "Bleiben" }).click();
    await expect(page).toHaveURL(new RegExp(`/edit/${fileId}`));
    await connection.restore();
    const uploads = countUploads(page);
    await clickBack(page);
    await expect(inFolder(page)).toBeVisible();
    expect(await editor.stored(page, fileId)).toContain("Neu");
    expect(uploads.length).toBeLessThanOrEqual(1);
  });
}
