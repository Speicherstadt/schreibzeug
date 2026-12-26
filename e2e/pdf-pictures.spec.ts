import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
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
import { fileWith } from "./office-picture";
import { solidPng } from "./png";
import { solidTiff } from "./tiff";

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

test("a PDF shows a TIFF without the key by which saving knows it", async ({ page }, testInfo) => {
  await openMade(
    page,
    testInfo,
    "scan.docx",
    await fileWith("docx", { main: ["tiff", solidTiff(300, 200, [0, 0, 200])] }),
  );
  const download = page.waitForEvent("download");
  await pickFromFile(page, "Als PDF/A herunterladen");
  const pdf = await readFile(await (await download).path(), "latin1");
  expect(pdf.match(/\/Subtype \/Image/g) ?? []).toHaveLength(1);
  expect(pdf).not.toContain("schreibzeug-original");
});

// Das Design „Safari“ hat ein helles Holz als Hintergrund, und das Bild davon liegt bei der Engine (#553).
test("the picture behind a built-in design shows when printed, also after opening the file again", async ({
  page,
}, testInfo) => {
  await measurePrint(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Präsentation", "Design");
  await expectEditorReady(page, collectErrors(page));
  await page.getByRole("menubar").getByRole("menuitem", { name: "Design", exact: true }).click();
  await page.getByRole("menuitem", { name: "Safari" }).click();
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
  const chosen = await printed(page);
  expect(chosen.black).toBeLessThan(5);
  await save(page);
  await page.reload();
  await expectEditorReady(page, collectErrors(page));
  expect((await printed(page)).black).toBeCloseTo(chosen.black, 1);
});

type Picture = { type: string; mime: string; bytes: Uint8Array };

const PNG: Picture = { type: "png", mime: "image/png", bytes: solidPng(60, 60, [0, 0, 200]) };
const SVG: Picture = {
  type: "svg",
  mime: "image/svg+xml",
  bytes: strToU8(
    '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><path d="M0 0H60V60H0Z" fill="#0000c8"/></svg>',
  ),
};

/** Eine Datei aus test-files mit Bildern, auf die einer ihrer Teile mit ihrem Namen verweist (`refer`). */
const withPicture = async (
  source: string,
  part: string,
  pictures: Record<string, Picture>,
  refer: (xml: string) => string,
): Promise<Uint8Array> => {
  const files = unzipSync(await readFile(join(import.meta.dirname, "../test-files", source)));
  const edit = (name: string, change: (xml: string) => string) => {
    const file = files[name];
    if (!file) throw new Error(`No ${name}`);
    files[name] = strToU8(change(strFromU8(file)));
  };
  const picture = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";
  const [root, name] = [part.split("/")[0], part.split("/").at(-1)];
  for (const [id, { type, mime }] of Object.entries(pictures)) {
    edit("[Content_Types].xml", (xml) =>
      xml.includes(`Extension="${type}"`)
        ? xml
        : xml.replace(/<Types[^>]*>/, `$&<Default Extension="${type}" ContentType="${mime}"/>`),
    );
    edit(part.replace(/[^/]+$/, `_rels/${name}.rels`), (xml) =>
      xml.replace(
        "</Relationships>",
        `<Relationship Id="${id}" Type="${picture}" Target="/${root}/media/${id}.${type}"/></Relationships>`,
      ),
    );
  }
  edit(part, refer);
  const media = Object.entries(pictures).map(([id, { type, bytes }]) => [
    `${root}/media/${id}.${type}`,
    bytes,
  ]);
  return zipSync({ ...files, ...Object.fromEntries(media) });
};

/** test-files/vortrag.pptx mit einem blauen Bild als Aufzählungszeichen vor dem Untertitel. */
const withPictureBullet = (picture: Picture) =>
  withPicture("vortrag.pptx", "ppt/slides/slide1.xml", { blau: picture }, (xml) =>
    xml.replace(
      /<a:p>(?=<a:r><a:rPr[^>]*><a:t>Projektstart)/,
      '<a:p><a:pPr marL="600000" indent="-600000"><a:buSzPct val="100000"/><a:buBlip><a:blip r:embed="blau"/></a:buBlip></a:pPr>',
    ),
  );

const inline = (id: string) =>
  `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="1800000" cy="1800000"/><wp:docPr id="1" name="${id}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1800000" cy="1800000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;

/** test-files/hello.docx mit Bildern, je 5 × 5 cm (4 % einer A4-Seite), vor dem Text. */
const withInlinePictures = (pictures: Record<string, Picture>) =>
  withPicture("hello.docx", "word/document.xml", pictures, (xml) =>
    xml.replace("<w:body>", `<w:body>${Object.keys(pictures).map(inline).join("")}`),
  );

const openMade = async (page: Page, testInfo: TestInfo, name: string, bytes: Uint8Array) => {
  await measurePrint(page);
  await openOwnFolder(page, testInfo);
  const path = testInfo.outputPath(name);
  await writeFile(path, bytes);
  await upload(page, path, name);
  await openDocument(page, name, collectErrors(page));
};

test("a picture used as a bullet shows when printed, and so do the slides after it", async ({
  page,
}, testInfo) => {
  await openMade(page, testInfo, "punkt.pptx", await withPictureBullet(PNG));
  const { pages, blue } = await printed(page);
  expect(blue).toBeGreaterThan(0.02);
  // Ohne den Code des Befehls brach x2t hier ab, und die Folien danach fehlten.
  expect(pages).toBe(3);
});

// An manchen Bildern bricht x2t ab, an einem SVG immer („memory access out of bounds“); aus EMF und WMF
// macht es beim Öffnen oft selbst eins. Das PDF kommt trotzdem. Neben einem SVG erscheinen auch die anderen Bilder,
// neben einem beschädigten bleiben sie schwarz.
for (const [title, name, picture, othersShow] of [
  ["an SVG", "svg", SVG, true],
  ["a PNG that is cut off", "halb", { ...PNG, bytes: PNG.bytes.slice(0, 60) }, false],
] as const) {
  test(`a document with ${title} is printed`, async ({ page }, testInfo) => {
    await openMade(page, testInfo, `${name}.docx`, await withInlinePictures({ [name]: picture, blau: PNG }));
    const { pages, blue } = await printed(page);
    expect(pages).toBe(1);
    if (othersShow) expect(blue).toBeGreaterThan(3);
  });

  test(`a presentation with ${title} as a bullet is printed with all its slides`, async ({
    page,
  }, testInfo) => {
    await openMade(page, testInfo, `${name}.pptx`, await withPictureBullet(picture));
    expect((await printed(page)).pages).toBe(3);
  });
}
