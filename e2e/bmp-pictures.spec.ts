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

/** `hello.docx` mit dem BMP am Anfang. */
const writeDocxWithBmp = async (path: string) => {
  const files = unzipSync(await readFile(join(import.meta.dirname, "../test-files/hello.docx")));
  const edit = (name: string, change: (xml: string) => string) => {
    files[name] = strToU8(change(strFromU8(files[name] as Uint8Array)));
  };
  edit("[Content_Types].xml", (xml) =>
    xml.replace(/(<Types[^>]*>)/, `$1<Default Extension="bmp" ContentType="image/bmp"/>`),
  );
  edit("word/_rels/document.xml.rels", (xml) =>
    xml.replace(
      "</Relationships>",
      `<Relationship Id="rIdBild" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/bild.bmp"/></Relationships>`,
    ),
  );
  const size = 'cx="952500" cy="635000"';
  edit("word/document.xml", (xml) =>
    xml.replace(
      /(<w:body>)/,
      `$1<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent ${size}/><wp:docPr id="99" name="Bild"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="99" name="Bild"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rIdBild"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
    ),
  );
  files["word/media/bild.bmp"] = new Uint8Array(bmp);
  await writeFile(path, zipSync(files));
};

/**
 * Maße und Farbe der Bilder in der gespeicherten Datei, wie der Browser sie liest. x2t schreibt ein BMP als
 * PNG oder JPEG hinein; ein JPEG trifft die Farbe nur ungefähr.
 */
const storedPictures = async (page: Page) =>
  page.evaluate(
    (pictures) =>
      Promise.all(
        pictures.map(async (bytes) => {
          const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
          const { width, height } = bitmap;
          const context = new OffscreenCanvas(width, height).getContext("2d");
          context?.drawImage(bitmap, 0, 0);
          const [r = 0, g = 0, b = 0] = context?.getImageData(5, 5, 1, 1).data ?? [];
          return { width, height, blue: r < 20 && g < 20 && Math.abs(b - 200) < 20 };
        }),
      ),
    (await storedMedia(page, openFileId(page))).map((bytes) => [...bytes]),
  );

const storedText = async (page: Page) =>
  strFromU8(unzipSync(await storedDocx(page, openFileId(page)))["word/document.xml"] as Uint8Array);

for (const kind of ["Dokument", "Tabelle", "Präsentation"] as const) {
  test(`${kind} – a BMP from “Bild …” is saved and there when the file is opened again`, async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFile(page, kind, "Ziel");
    await expectEditorReady(page, collectErrors(page));
    await insertImageFromMenu(page, bmp);
    await save(page);
    expect(await storedPictures(page)).toEqual([{ width: 30, height: 20, blue: true }]);

    await page.reload();
    await expectEditorReady(page, collectErrors(page));
  });
}

test("a .docx that holds a BMP opens, and can be saved", async ({ page }, testInfo) => {
  const path = testInfo.outputPath("mit-bild.docx");
  await writeDocxWithBmp(path);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "mit-bild.docx");
  await openDocument(page, "mit-bild.docx", collectErrors(page));
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 300 } });
  await page.keyboard.press("Control+End");
  await page.keyboard.type("Neu");
  await save(page);
  expect(await storedText(page)).toContain("Neu");
  expect(await storedPictures(page)).toEqual([{ width: 30, height: 20, blue: true }]);
});
