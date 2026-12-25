import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  insertImageFromMenu,
  openDocument,
  openOwnFolder,
  save,
  upload,
} from "./app";
import { solidPng } from "./png";

/**
 * Bilder im PDF (packages/editor-core/src/print.ts namePicturesInCommands, #543). Was schon in der
 * geöffneten Datei lag, war dort eine schwarze Fläche. Gedruckt wird dasselbe PDF, das auch
 * heruntergeladen wird; ohne PDF-Anzeige im Browser zeichnet die App seine Seiten, und die lassen sich
 * hier ansehen.
 */

type Printed = { pages: number; blue: number; green: number; black: number };

/** Statt des Druckdialogs: wie viele Seiten kommen und wie viel Prozent der ersten blau, grün, schwarz sind. */
const measurePrint = (page: Page) =>
  page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "pdfViewerEnabled", { get: () => false });
    window.print = () => {
      const sheets = document.querySelectorAll<HTMLImageElement>("#print-pages img");
      const [sheet] = sheets;
      const canvas = Object.assign(document.createElement("canvas"), { width: 400, height: 400 });
      const context = canvas.getContext("2d");
      if (!sheet || !context) return;
      context.drawImage(sheet, 0, 0, 400, 400);
      const { data } = context.getImageData(0, 0, 400, 400);
      const count = { blue: 0, green: 0, black: 0 };
      for (let at = 0; at < data.length; at += 4) {
        const [r, g, b] = [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0];
        if (b > 150 && r < 60 && g < 60) count.blue += 1;
        if (g > 120 && r < 60 && b < 60) count.green += 1;
        if (r + g + b < 60) count.black += 1;
      }
      document.body.dataset.printed = JSON.stringify({
        pages: sheets.length,
        blue: count.blue / 1600,
        green: count.green / 1600,
        black: count.black / 1600,
      });
    };
  });

const pickFromFile = async (page: Page, item: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
  await page.getByRole("menuitem", { name: item }).click();
};

const printed = async (page: Page): Promise<Printed> => {
  await page.evaluate(() => delete document.body.dataset.printed);
  await pickFromFile(page, "Drucken");
  await expect(page.locator("body[data-printed]")).toHaveCount(1, { timeout: 30_000 });
  return JSON.parse((await page.locator("body").getAttribute("data-printed")) ?? "");
};

/** Ein JPEG in einer Farbe, vom Browser geschrieben. */
const solidJpeg = async (page: Page): Promise<Uint8Array> => {
  const url = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 150, height: 100 });
    const context = canvas.getContext("2d");
    if (!context) return "";
    context.fillStyle = "rgb(0, 160, 0)";
    context.fillRect(0, 0, 150, 100);
    return canvas.toDataURL("image/jpeg");
  });
  return Buffer.from(url.split(",")[1] ?? "", "base64");
};

for (const kind of ["Dokument", "Tabelle", "Präsentation"] as const)
  test(`${kind} – pictures show when printed, also after opening the file again`, async ({
    page,
  }, testInfo) => {
    await measurePrint(page);
    await openOwnFolder(page, testInfo);
    await createFile(page, kind, "Bild");
    await expectEditorReady(page, collectErrors(page));
    await insertImageFromMenu(page, solidPng(300, 200, [0, 0, 200]));
    await insertImageFromMenu(page, await solidJpeg(page));
    const inserted = await printed(page);
    expect(inserted.blue).toBeGreaterThan(1);
    expect(inserted.green).toBeGreaterThan(0.5);

    await save(page);
    await page.reload();
    await expectEditorReady(page, collectErrors(page));
    const opened = await printed(page);
    expect(opened.blue).toBeCloseTo(inserted.blue, 1);
    expect(opened.green).toBeCloseTo(inserted.green, 1);
    expect(opened.black).toBeCloseTo(inserted.black, 1);

    const download = page.waitForEvent("download");
    await pickFromFile(page, "Als PDF/A herunterladen");
    const pdf = await readFile(await (await download).path(), "latin1");
    expect(pdf.match(/\/Subtype \/Image/g) ?? []).toHaveLength(2);
  });

/** test-files/vortrag.pptx mit einem blauen Bild als Aufzählungszeichen vor dem Untertitel. */
const withPictureBullet = async (): Promise<Uint8Array> => {
  const files = unzipSync(await readFile(join(import.meta.dirname, "../test-files/vortrag.pptx")));
  const edit = (name: string, change: (xml: string) => string) => {
    const file = files[name];
    if (!file) throw new Error(`No ${name}`);
    files[name] = strToU8(change(strFromU8(file)));
  };
  const picture = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";
  edit("[Content_Types].xml", (xml) =>
    xml.includes('Extension="png"')
      ? xml
      : xml.replace(/<Types[^>]*>/, '$&<Default Extension="png" ContentType="image/png"/>'),
  );
  edit("ppt/slides/_rels/slide1.xml.rels", (xml) =>
    xml.replace(
      "</Relationships>",
      `<Relationship Id="rIdBlau" Type="${picture}" Target="../media/blau.png"/></Relationships>`,
    ),
  );
  edit("ppt/slides/slide1.xml", (xml) =>
    xml.replace(
      /<a:p>(?=<a:r><a:rPr[^>]*><a:t>Projektstart)/,
      '<a:p><a:pPr marL="600000" indent="-600000"><a:buSzPct val="100000"/><a:buBlip><a:blip r:embed="rIdBlau"/></a:buBlip></a:pPr>',
    ),
  );
  return zipSync({ ...files, "ppt/media/blau.png": solidPng(60, 60, [0, 0, 200]) });
};

test("a picture used as a bullet shows when printed, and so do the slides after it", async ({
  page,
}, testInfo) => {
  await measurePrint(page);
  await openOwnFolder(page, testInfo);
  const path = testInfo.outputPath("punkt.pptx");
  await writeFile(path, await withPictureBullet());
  await upload(page, path, "punkt.pptx");
  await openDocument(page, "punkt.pptx", collectErrors(page));
  const { pages, blue } = await printed(page);
  expect(blue).toBeGreaterThan(0.02);
  // Ohne den Code des Befehls brach x2t hier ab, und die Folien danach fehlten.
  expect(pages).toBe(3);
});
