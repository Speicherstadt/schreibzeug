import { expect } from "@playwright/test";
import { openFileId, openOwnFolder } from "./app";
import { cuttableConnection } from "./connection";
import { clickBack, countUploads, leaveDialog, OPEN_CELL, PDF_FIELD, WORD } from "./leave";
import { test } from "./test";

/*
 * Der Editor ist getrennt und versucht noch, zurückzukommen (rund 90 s, #448): Wer dann geht, verliert nichts
 * ohne Rückfrage und hängt nicht fest.
 */

for (const editor of [WORD, OPEN_CELL, PDF_FIELD]) {
  test(`${editor.name}, nur das Relay ist weg, „Zurück“ speichert und geht`, async ({ page }, testInfo) => {
    const connection = await cuttableConnection(page);
    await openOwnFolder(page, testInfo);
    await editor.open(page);
    const fileId = openFileId(page);
    await editor.type(page);
    await connection.cut();
    await clickBack(page);
    await expect(page.getByRole("button", { name: "Neuer Ordner" })).toBeVisible({ timeout: 9_000 });
    expect(await editor.stored(page, fileId)).toContain("Neu");
  });

  test(`${editor.name}, der ganze Server ist weg, „Zurück“ fragt, und wer bleibt, behält alles`, async ({
    page,
  }, testInfo) => {
    const connection = await cuttableConnection(page);
    await openOwnFolder(page, testInfo);
    await editor.open(page);
    const fileId = openFileId(page);
    const contents = "**/content*";
    await page.route(contents, (route) =>
      route.request().method() === "PUT" ? route.abort() : route.fallback(),
    );
    await editor.type(page);
    await connection.cut();
    await clickBack(page);
    await expect(leaveDialog(page)).toBeVisible({ timeout: 11_000 });
    await leaveDialog(page).getByRole("button", { name: "Bleiben" }).click();
    await expect(page).toHaveURL(new RegExp(`/edit/${fileId}`));
    await page.unroute(contents);
    await connection.restore();
    const uploads = countUploads(page);
    await clickBack(page);
    await expect(page.getByRole("button", { name: "Neuer Ordner" })).toBeVisible();
    expect(await editor.stored(page, fileId)).toContain("Neu");
    expect(uploads.length).toBeLessThanOrEqual(1);
  });
}
