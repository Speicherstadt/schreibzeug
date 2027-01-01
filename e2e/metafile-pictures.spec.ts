import { expect, type Page, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { collectErrors, createFile, expectEditorReady } from "./app";
import { emf, wmf } from "./metafile";
import { changeAndSave, fileWith, openMade, type Parts, savedParts } from "./office-picture";
import { allowClipboard, frame, paste } from "./pasted-pictures";

/**
 * Dokumente mit einem EMF oder WMF: x2t stürzte daran ab, je nach Datei beim Öffnen oder beim Speichern (#528). Im
 * Editor steht jetzt ein Platzhalter, und in der Datei bleibt das Original (packages/ooxml/src/kept-pictures.ts).
 */

const METAFILES = { emf, wmf };
const NOTICE = "Manche Bilder lassen sich hier nicht anzeigen.";

const picturesIn = (parts: Parts) =>
  Object.entries(parts)
    .filter(([name]) => name.includes("/media/"))
    .map(([name, bytes]) => ({ ending: name.split(".").at(-1), bytes: [...bytes] }));
const metafilesIn = (parts: Parts) => picturesIn(parts).filter(({ ending }) => ending !== "png");

for (const kind of ["docx", "xlsx", "pptx"] as const)
  for (const ending of ["emf", "wmf"] as const)
    test(`a .${kind} with a picture in the format .${ending} opens and keeps it, saved again and again`, async ({
      page,
    }, testInfo) => {
      const bytes = METAFILES[ending];
      await openMade(page, testInfo, `bild.${kind}`, await fileWith(kind, { main: [ending, bytes] }));
      await expect(page.getByText(NOTICE)).toBeVisible();
      for (const time of ["first", "second", "third"]) {
        expect(metafilesIn(await changeAndSave(page)), `${time} time`).toEqual([
          { ending, bytes: [...bytes] },
        ]);
        await page.reload();
        await expectEditorReady(page, collectErrors(page));
      }
    });

// Mit etwas mehr Text lag der Speicher von x2t so, dass es an beiden abstürzte (v9.3.2+4).
for (const ending of ["emf", "wmf"] as const)
  test(`a .docx at whose .${ending} the converter crashed opens`, async ({ page }, testInfo) => {
    const bytes = METAFILES[ending];
    const parts = unzipSync(await fileWith("docx", { main: [ending, bytes] }));
    const body = strFromU8(parts["word/document.xml"] ?? new Uint8Array());
    const text = `<w:p><w:r><w:t>${"x".repeat(74)}</w:t></w:r></w:p>`.repeat(2);
    parts["word/document.xml"] = strToU8(body.replace("<w:sectPr", `${text}<w:sectPr`));
    await openMade(page, testInfo, "absturz.docx", zipSync(parts));
    await expect(page.getByText(NOTICE)).toBeVisible();
    expect(metafilesIn(await changeAndSave(page))).toEqual([{ ending, bytes: [...bytes] }]);
  });

/** Das Bild steht oben auf der Seite. */
const copyPicture = async (page: Page) => {
  await frame(page).click({ position: { x: 260, y: 250 } });
  await page.keyboard.press("Control+c");
};

test("a copied metafile is a whole one in another document too, and a deleted one is gone", async ({
  page,
  context,
}, testInfo) => {
  await allowClipboard(context);
  await openMade(page, testInfo, "bild.docx", await fileWith("docx", { main: ["emf", emf] }));
  await copyPicture(page);
  await frame(page).click({ position: { x: 640, y: 560 } });
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  expect(picturesIn(await savedParts(page))).toEqual([]);

  await page.getByRole("button", { name: "Zurück" }).click();
  await createFile(page, "Dokument", "Zweites");
  await expectEditorReady(page, collectErrors(page));
  await paste(page, { x: 640, y: 300 });
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
  await expect
    .poll(async () => picturesIn(await savedParts(page)), { timeout: 20_000 })
    .toEqual([{ ending: "emf", bytes: [...emf] }]);
});
