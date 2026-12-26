import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  chooseImage,
  collectErrors,
  createFile,
  expectEditorReady,
  insertImageFromMenu,
  openDocument,
  openFileId,
  openImageDialog,
  openOwnFolder,
  save,
  storedDocx,
  storedMedia,
  upload,
} from "./app";
import { changeAndSave } from "./office-picture";
import { solidBmp, solidPng } from "./png";

/**
 * x2t bricht an jedem BMP ab. Deshalb wandelt der Browser sie in PNG, bevor x2t sie sieht
 * (apps/web/src/editor/bitmaps.ts, #486).
 */

const bmp = solidBmp(30, 20, [0, 0, 200]);

/**
 * Dasselbe Bild mit 32 Bit, Farbmasken und BITMAPV5HEADER, wie GIMP und ImageMagick es mit Alphakanal
 * schreiben.
 */
const bmpWithMasks = ((): Uint8Array => {
  const view = new DataView(new ArrayBuffer(14 + 124 + 30 * 20 * 4));
  view.setUint16(0, 0x424d);
  for (const [at, value] of [
    [2, view.byteLength], // Dateigröße
    [10, 138], // Anfang der Bildpunkte
    [14, 124], // Größe des Kopfs
    [18, 30],
    [22, 20],
    [30, 3], // BI_BITFIELDS
    [34, 30 * 20 * 4],
    [54, 0x00ff0000], // Masken für Rot, Grün, Blau und Alpha
    [58, 0x0000ff00],
    [62, 0x000000ff],
    [66, 0xff000000],
    [70, 0x73524742], // sRGB
  ] as const)
    view.setUint32(at, value, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 32, true);
  for (let at = 138; at < view.byteLength; at += 4) view.setUint32(at, 0xff0000c8, true);
  return new Uint8Array(view.buffer);
})();

/** `hello.docx` mit diesem Bild am Anfang. */
const writeDocxWith = async (path: string, extension: "bmp" | "heic", bytes: Uint8Array) => {
  const files = unzipSync(await readFile(join(import.meta.dirname, "../test-files/hello.docx")));
  const edit = (name: string, change: (xml: string) => string) => {
    files[name] = strToU8(change(strFromU8(files[name] as Uint8Array)));
  };
  edit("[Content_Types].xml", (xml) =>
    xml.replace(/(<Types[^>]*>)/, `$1<Default Extension="${extension}" ContentType="image/${extension}"/>`),
  );
  edit("word/_rels/document.xml.rels", (xml) =>
    xml.replace(
      "</Relationships>",
      `<Relationship Id="rIdBild" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/bild.${extension}"/></Relationships>`,
    ),
  );
  const size = 'cx="952500" cy="635000"';
  edit("word/document.xml", (xml) =>
    xml.replace(
      /(<w:body>)/,
      `$1<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent ${size}/><wp:docPr id="99" name="Bild"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="99" name="Bild"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rIdBild"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
    ),
  );
  files[`word/media/bild.${extension}`] = new Uint8Array(bytes);
  await writeFile(path, zipSync(files));
};

/** Maße und Farbe, wie der Browser sie liest. */
const describePictures = (page: Page, pictures: Uint8Array[]) =>
  page.evaluate(
    (all) =>
      Promise.all(
        all.map(async (bytes) => {
          const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
          const { width, height } = bitmap;
          const context = new OffscreenCanvas(width, height).getContext("2d");
          context?.drawImage(bitmap, 0, 0);
          const [r = 0, g = 0, b = 0] = context?.getImageData(5, 5, 1, 1).data ?? [];
          return { width, height, blue: r < 20 && g < 20 && Math.abs(b - 200) < 20 };
        }),
      ),
    pictures.map((bytes) => [...bytes]),
  );
const BLUE = [{ width: 30, height: 20, blue: true }];

/** Die Bilder in der gespeicherten Datei. */
const storedPictures = async (page: Page) =>
  describePictures(page, await storedMedia(page, openFileId(page)));

/**
 * Die Bilder, die die Engine im offenen Dokument zeigt (common/editorscommon.js DocumentUrls), ohne den
 * Platzhalter für fehlende (packages/editor-core/src/pasted-images.ts).
 */
const shownPictures = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  const pictures = await frame?.evaluate(async () => {
    const { AscCommon } = window as unknown as {
      AscCommon: { g_oDocumentUrls: { getUrls: () => Record<string, string> } };
    };
    const urls = Object.entries(AscCommon.g_oDocumentUrls.getUrls()).filter(
      ([name]) => name.startsWith("media/") && !name.endsWith("/missing-picture.png"),
    );
    return Promise.all(
      urls.map(async ([, url]) => [...new Uint8Array(await (await fetch(url)).arrayBuffer())]),
    );
  });
  return describePictures(
    page,
    (pictures ?? []).map((bytes) => new Uint8Array(bytes)),
  );
};

const storedText = async (page: Page) =>
  strFromU8(unzipSync(await storedDocx(page, openFileId(page)))["word/document.xml"] as Uint8Array);

for (const [kind, name, picture] of [
  ["Dokument", "a BMP", bmp],
  ["Tabelle", "a BMP", bmp],
  ["Präsentation", "a BMP", bmp],
  ["Dokument", "a BMP with an alpha channel", bmpWithMasks],
] as const) {
  test(`${kind} – ${name} from “Bild …” is saved and there when the file is opened again`, async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFile(page, kind, "Ziel");
    await expectEditorReady(page, collectErrors(page));
    await insertImageFromMenu(page, picture);
    await save(page);
    expect(await storedPictures(page)).toEqual(BLUE);

    await page.reload();
    await expectEditorReady(page, collectErrors(page));
    expect(await shownPictures(page)).toEqual(BLUE);
  });
}

for (const [name, picture] of [
  ["a BMP", bmp],
  ["a BMP with an alpha channel", bmpWithMasks],
] as const) {
  test(`a .docx that holds ${name} opens, and can be saved`, async ({ page }, testInfo) => {
    const path = testInfo.outputPath("mit-bild.docx");
    await writeDocxWith(path, "bmp", picture);
    await openOwnFolder(page, testInfo);
    await upload(page, path, "mit-bild.docx");
    await openDocument(page, "mit-bild.docx", collectErrors(page));
    expect(await shownPictures(page)).toEqual(BLUE);
    await page.getByTestId("engine-frame").click({ position: { x: 640, y: 300 } });
    await page.keyboard.press("Control+End");
    await page.keyboard.type("Neu");
    await save(page);
    expect(await storedText(page)).toContain("Neu");
    expect(await storedPictures(page)).toEqual(BLUE);
  });
}

/** Dieselbe Datei, in der statt des einen PNG ein BMP liegt. */
const withBmpInside = (file: Uint8Array, picture: Uint8Array): Uint8Array => {
  const files = Object.entries(unzipSync(file)).map(([name, content]): [string, Uint8Array] => {
    if (/\/media\/.*\.png$/.test(name)) return [name.replace(/png$/, "bmp"), picture];
    if (name.endsWith(".rels"))
      return [name, strToU8(strFromU8(content).replace(/(media\/[^"]*\.)png/g, "$1bmp"))];
    if (name !== "[Content_Types].xml") return [name, content];
    const type = '<Default Extension="bmp" ContentType="image/bmp"/>';
    return [name, strToU8(strFromU8(content).replace(/(<Types[^>]*>)/, `$1${type}`))];
  });
  return zipSync(Object.fromEntries(files.map(([name, content]) => [name, new Uint8Array(content)])));
};

// Der Konverter hätte ein BMP verkleinert: im Dokument auf 1200 Bildpunkte, sonst auf 2000.
for (const [kind, ending] of [
  ["Dokument", "docx"],
  ["Tabelle", "xlsx"],
  ["Präsentation", "pptx"],
] as const)
  test(`a .${ending} that holds a BMP as large as a screen keeps it in full`, async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFile(page, kind, "Vorlage");
    await expectEditorReady(page, collectErrors(page));
    await insertImageFromMenu(page, solidPng(192, 108, [0, 0, 200]));
    await save(page);
    const path = testInfo.outputPath(`bildschirm.${ending}`);
    const file = withBmpInside(await storedDocx(page, openFileId(page)), solidBmp(2560, 1440, [0, 0, 200]));
    await writeFile(path, file);
    await page.getByRole("button", { name: "Zurück" }).click();

    await upload(page, path, `bildschirm.${ending}`);
    await openDocument(page, `bildschirm.${ending}`, collectErrors(page));
    const full = [{ width: 2560, height: 1440, blue: true }];
    expect(await shownPictures(page)).toEqual(full);
    // Nur geöffnet, bleibt die Datei, wie sie war.
    expect(Buffer.from(await storedDocx(page, openFileId(page))).equals(file)).toBe(true);
    await save(page);
    expect(await storedPictures(page)).toEqual(full);
  });

/**
 * Schwarz-weiß mit 1 Bit und BITMAPV4HEADER, wie ImageMagick es schreibt (`convert bild.png -monochrome
 * bild.bmp`, 6.9.12): Die Zahl der Farben steht im Kopf. Die zweite Farbe ist hier Blau.
 */
const bmpWithV4Header = ((): Uint8Array => {
  const view = new DataView(new ArrayBuffer(130 + 4 * 20));
  view.setUint16(0, 0x424d);
  for (const [at, value] of [
    [2, view.byteLength],
    [10, 130],
    [14, 108],
    [18, 30],
    [22, 20],
    [34, 4 * 20],
    [46, 2], // Farben in der Tabelle
    [70, 0x73524742],
    [126, 0x000000c8], // zweite Farbe: Blau
  ] as const)
    view.setUint32(at, value, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 1, true);
  return new Uint8Array(view.buffer).fill(0xff, 130);
})();

/** 8 Bit mit Farbtabelle und BITMAPV5HEADER, wie ImageMagick es schreibt: Die Tabelle steht hinter dem Kopf. */
const bmpWithPaletteAndV5Header = ((): Uint8Array => {
  const start = 138 + 256 * 4;
  const view = new DataView(new ArrayBuffer(start + 32 * 20));
  view.setUint16(0, 0x424d);
  for (const [at, value] of [
    [2, view.byteLength],
    [10, start],
    [14, 124],
    [18, 30],
    [22, 20],
    [34, 32 * 20],
    [46, 256],
    [70, 0x73524742],
    [138 + 7 * 4, 0x000000c8], // Farbe 7: Blau
  ] as const)
    view.setUint32(at, value, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 8, true);
  return new Uint8Array(view.buffer).fill(7, start);
})();

for (const [name, picture] of [
  ["a black and white BMP from ImageMagick", bmpWithV4Header],
  ["a BMP with a palette and a long header", bmpWithPaletteAndV5Header],
] as const)
  test(`${name} keeps its colours when it is saved`, async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFile(page, "Dokument", "Ziel");
    await expectEditorReady(page, collectErrors(page));
    await insertImageFromMenu(page, picture);
    await save(page);
    expect(await storedPictures(page)).toEqual(BLUE);
  });

const INCOMPLETE = [
  ["without a complete header", bmp.slice(0, 30)],
  ["without all of its pixels", bmp.slice(0, 1000)],
] as const;
const REASON = "Ein BMP-Bild ist unvollständig oder zu groß für den Browser.";

for (const [name, picture] of INCOMPLETE) {
  test(`a .docx with a BMP ${name} is refused when it is opened`, async ({ page }, testInfo) => {
    const path = testInfo.outputPath("unvollstaendig.docx");
    await writeDocxWith(path, "bmp", picture);
    await openOwnFolder(page, testInfo);
    await upload(page, path, "unvollstaendig.docx");
    await page.getByRole("link", { name: "unvollstaendig.docx", exact: true }).click();
    const status = page.getByTestId("editor-status");
    await expect(status).toHaveAttribute("data-status", "error", { timeout: 30_000 });
    await expect(page.getByText(REASON)).toBeVisible();
  });

  test(`a BMP ${name} is not inserted`, async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFile(page, "Dokument", "Ziel");
    await expectEditorReady(page, collectErrors(page));
    await chooseImage(page, () => openImageDialog(page), picture);
    await expect(page.getByText(REASON)).toBeVisible();
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "false");
  });
}

/** Zwei Farben mit 1 Bit, wie der Scan eines großen Plans. */
const blueBmp = (width: number, height: number): Uint8Array => {
  const start = 62;
  const row = Math.ceil(width / 32) * 4;
  const view = new DataView(new ArrayBuffer(start + row * height));
  view.setUint16(0, 0x424d);
  for (const [at, value] of [
    [2, view.byteLength],
    [10, start],
    [14, 40],
    [18, width],
    [22, height],
    [58, 0x000000c8], // zweite Farbe: Blau
  ] as const)
    view.setUint32(at, value, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 1, true);
  return new Uint8Array(view.buffer).fill(0xff, start);
};

test("a very large BMP is saved in full, and one too large for the browser is not inserted", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Dokument", "Ziel");
  await expectEditorReady(page, collectErrors(page));
  await chooseImage(page, () => openImageDialog(page), blueBmp(40_000, 8000));
  await expect(page.getByText(REASON)).toBeVisible({ timeout: 60_000 });

  await insertImageFromMenu(page, blueBmp(16_384, 16_384));
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert", { timeout: 120_000 });
  expect(await storedPictures(page)).toEqual([{ width: 16_384, height: 16_384, blue: true }]);
});

// Vorher ging das ganze Dokument nicht auf; das Bild kann x2t weiter nicht lesen, es bleibt aber in der Datei (#552).
test("a .docx with a picture x2t does not know opens and keeps it", async ({ page }, testInfo) => {
  const heic = strToU8(`\0\0\0\x18ftypheic\0\0\0\0mif1heic${"\0".repeat(200)}`, true);
  const path = testInfo.outputPath("mit-heic.docx");
  await writeDocxWith(path, "heic", heic);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "mit-heic.docx");
  await page.getByRole("link", { name: "mit-heic.docx", exact: true }).click();
  await expectEditorReady(page, collectErrors(page));
  await expect(page.getByText("Manche Bilder lassen sich hier nicht anzeigen.")).toBeVisible();
  const kept = Object.entries(await changeAndSave(page)).filter(([name]) => name.endsWith(".heic"));
  expect(kept.map(([, bytes]) => Buffer.from(bytes))).toEqual([Buffer.from(heic)]);
});
