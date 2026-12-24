import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  collectErrors,
  insertImageFromMenu,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedMedia,
  upload,
} from "./app";
import { solidPng } from "./png";

/**
 * Lädt ein Bild des Dokuments beim Speichern nicht, bekommt der Konverter die Antwort des Servers nicht als Bild
 * (#462, packages/editor-core/src/media.ts): Es wird nichts gespeichert, und der Grund steht da.
 */

for (const file of ["hello.docx", "preise.xlsx", "vortrag.pptx"])
  test(`an image in ${file} that does not load says why nothing was saved, and the next save works`, async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, join(import.meta.dirname, "../test-files", file), file);
    await openDocument(page, file, errors);
    const image = solidPng(120, 60, [200, 30, 40]);
    await insertImageFromMenu(page, image);
    const status = page.getByTestId("editor-status");
    await expect(status).toHaveAttribute("data-modified", "true");
    const stored: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "PUT" && request.url().endsWith("/content")) stored.push(request.url());
    });
    for (const [answer, says] of [
      [
        { status: 404, json: { error: { kind: "not_found", code: "image_not_found", message: "Fort." } } },
        "Dieses Bild gibt es nicht.",
      ],
      [{ status: 503, body: "Wartung" }, "Der Server antwortet nicht wie erwartet (HTTP 503)."],
    ] as const) {
      await page.route(/\/media\//, (route) => route.fulfill(answer));
      await page.getByRole("button", { name: "Speichern", exact: true }).click();
      await expect(status).toHaveText(`Nicht gespeichert: ${says}`);
      await page.unroute(/\/media\//);
    }
    expect(stored).toEqual([]);
    await save(page);
    expect(await storedMedia(page, openFileId(page))).toContainEqual(image);
  });
