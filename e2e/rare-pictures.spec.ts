import { expect, type Page, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { collectErrors, expectEditorReady } from "./app";
import { withEmbeddedSheet } from "./office-objects";
import { changeAndSave, fileWith, openMade, type Parts } from "./office-picture";
import { pixelsNear } from "./pixels";
import { solidBmp } from "./png";
import { solidTiff } from "./tiff";

/**
 * Bilder in seltenen Formaten: x2t verkleinerte ein TIFF und verlor oder verweigerte andere (#552). Ein TIFF ist im
 * Editor weiter zu sehen, für die anderen steht ein Platzhalter; in der Datei bleibt das Original
 * (packages/ooxml/src/kept-pictures.ts, picture-previews.ts).
 */

const NOTICE = "Manche Bilder lassen sich hier nicht anzeigen.";
const tiff = solidTiff(1600, 900, [0, 0, 200]);

/** Alle Bilder außer dem PNG, mit dem die Tests das Dokument ändern. */
const picturesIn = (parts: Parts) =>
  Object.entries(parts)
    .filter(([name]) => name.includes("/media/") && !name.endsWith(".png"))
    .map(([name, bytes]) => ({
      ending: name.split(".").at(-1),
      bytes: Buffer.from(bytes).toString("base64"),
    }));
const only = (ending: string, bytes: Uint8Array) => [
  { ending, bytes: Buffer.from(bytes).toString("base64") },
];

/** Wie viele Bildpunkte der Ansicht das Blau des Bilds haben. */
const bluePixels = async (page: Page) =>
  pixelsNear(page, await page.getByTestId("engine-frame").screenshot(), [0, 0, 200]);

for (const kind of ["docx", "xlsx", "pptx"] as const)
  test(`a TIFF in a .${kind} is shown and stays as large as it was`, async ({ page }, testInfo) => {
    await openMade(page, testInfo, `scan.${kind}`, await fileWith(kind, { main: ["tiff", tiff] }));
    for (const time of ["first", "second"]) {
      await expect.poll(() => bluePixels(page)).toBeGreaterThan(2000);
      await expect(page.getByText(NOTICE)).toHaveCount(0);
      expect(picturesIn(await changeAndSave(page)), `${time} time`).toEqual(only("tiff", tiff));
      await page.reload();
      await expectEditorReady(page, collectErrors(page));
    }
  });

for (const [ending, bytes] of [
  ["pict", new Uint8Array(700).fill(7, 512)],
  ["svm", new TextEncoder().encode("VCLMTF with whatever LibreOffice drew")],
  ["tiff", solidTiff(8, 8, [1, 2, 3]).slice(0, 60)],
] as const)
  test(`a .docx with a .${ending} nobody can read opens and keeps it`, async ({ page }, testInfo) => {
    await openMade(page, testInfo, "selten.docx", await fileWith("docx", { main: [ending, bytes] }));
    await expect(page.getByText(NOTICE)).toBeVisible();
    expect(picturesIn(await changeAndSave(page))).toEqual(only(ending, bytes));
    await page.reload();
    await expectEditorReady(page, collectErrors(page));
  });

for (const [ending, bytes] of [
  ["bmp", solidBmp(30, 20, [0, 0, 200])],
  ["tiff", tiff],
] as const)
  test(`a .${ending} in a sheet inside a .docx lets it open and stays`, async ({ page }, testInfo) => {
    const sheet = await fileWith("xlsx", { main: [ending, bytes] });
    await openMade(page, testInfo, "eingebettet.docx", await withEmbeddedSheet(sheet));
    const saved = await changeAndSave(page);
    const [, inside] = Object.entries(saved).find(([name]) => name.endsWith(".xlsx")) ?? [];
    expect(picturesIn(unzipSync(inside ?? new Uint8Array()))).toEqual(only(ending, bytes));
    await page.reload();
    await expectEditorReady(page, collectErrors(page));
  });
