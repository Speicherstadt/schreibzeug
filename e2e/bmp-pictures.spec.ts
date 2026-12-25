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
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  storedMedia,
  upload,
} from "./app";
import { solidBmp } from "./png";

/**
 * x2t fragt bei einem BMP auch nach HEIF, und das fehlt in diesem Build (engine/frame/x2t/worker.js,
 * #486).
 */

const bmp = solidBmp(30, 20, [0, 0, 200]);

/**
 * Dasselbe Bild mit 32 Bit, Farbmasken und BITMAPV5HEADER, wie GIMP und ImageMagick es mit Alphakanal
 * schreiben. x2t liest die Masken an der falschen Stelle, das Bild wäre weiß.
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

/** Maße und Farbe, wie der Browser sie liest; ein JPEG trifft die Farbe nur ungefähr. */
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

/** Die Bilder in der gespeicherten Datei; x2t schreibt ein BMP als PNG oder JPEG hinein. */
const storedPictures = async (page: Page) =>
  describePictures(page, await storedMedia(page, openFileId(page)));

/** Die Bilder, die die Engine im offenen Dokument zeigt (common/editorscommon.js DocumentUrls). */
const shownPictures = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  const pictures = await frame?.evaluate(async () => {
    const { AscCommon } = window as unknown as {
      AscCommon: { g_oDocumentUrls: { getUrls: () => Record<string, string> } };
    };
    const urls = Object.entries(AscCommon.g_oDocumentUrls.getUrls()).filter(([name]) =>
      name.startsWith("media/"),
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

// Öffnete sie, ließe sie sich nie speichern: x2t kann das Bild auch dann nicht lesen.
test("a .docx with a picture x2t does not know is still refused when it is opened", async ({
  page,
}, testInfo) => {
  const path = testInfo.outputPath("mit-heic.docx");
  await writeDocxWith(path, "heic", strToU8(`\0\0\0\x18ftypheic\0\0\0\0mif1heic${"\0".repeat(200)}`, true));
  await openOwnFolder(page, testInfo);
  await upload(page, path, "mit-heic.docx");
  await page.getByRole("link", { name: "mit-heic.docx", exact: true }).click();
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-status", "error", {
    timeout: 60_000,
  });
});
