import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  collectErrors,
  createDocument,
  expectEditorReady,
  insertImageFromMenu,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { solidPng } from "./png";

/**
 * Kommentare, neben denen kein Text steht (#423). Ohne Stelle im Text legt die Engine sie in
 * word/commentsDocument.xml ab, einen Teil, den andere Programme nicht kennen.
 */

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const RELATIONSHIPS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** hello.docx mit einem leeren Absatz am Anfang, den Lena in einem anderen Programm kommentiert hat. */
const withForeignComment = (): Buffer => {
  const files = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/hello.docx")));
  const edit = (name: string, change: (xml: string) => string) => {
    files[name] = strToU8(change(strFromU8(files[name] as Uint8Array)));
  };
  edit("word/document.xml", (xml) =>
    xml.replace(
      "<w:body>",
      '<w:body><w:p><w:commentRangeStart w:id="0"/><w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p>',
    ),
  );
  edit("[Content_Types].xml", (xml) =>
    xml.replace(
      "</Types>",
      '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>',
    ),
  );
  edit("word/_rels/document.xml.rels", (xml) =>
    xml.replace(
      "</Relationships>",
      `<Relationship Id="rId9" Type="${RELATIONSHIPS}/comments" Target="comments.xml"/></Relationships>`,
    ),
  );
  files["word/comments.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="${W}"><w:comment w:id="0" w:author="Lena" w:date="2026-10-01T10:00:00Z" w:initials="L"><w:p><w:r><w:t>Hier fehlt etwas</w:t></w:r></w:p></w:comment></w:comments>`,
  );
  return Buffer.from(zipSync(files));
};

/** Je Kommentar und Antwort, ob sie eine Stelle im Text hat, und wie viele zum ganzen Dokument gehören. */
const storedComments = async (page: Page, fileId: string) => {
  const files = Object.entries(unzipSync(await storedDocx(page, fileId)));
  const ids = (part: RegExp, tag: string) =>
    files
      .filter(([name]) => part.test(name))
      .flatMap(([, bytes]) => [...strFromU8(bytes).matchAll(new RegExp(`<w:${tag} [^>]*w:id="(\\d+)"`, "g"))])
      .map(([, id]) => id);
  const main = /^word\/document\.xml$/;
  const [starts, ends] = [ids(main, "commentRangeStart"), ids(main, "commentRangeEnd")];
  return {
    placed: ids(/^word\/comments\.xml$/, "comment").map((id) => starts.includes(id) && ends.includes(id)),
    onDocument: ids(/^word\/commentsDocument\.xml$/, "comment").length,
  };
};

const pick = async (page: Page, menu: string, entry: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: menu, exact: true }).click();
  await page.getByRole("menu", { name: menu }).getByRole("menuitem", { name: entry }).first().click();
};

const cards = (page: Page) => page.getByRole("complementary", { name: "Kommentare" }).getByRole("article");

const openEmpty = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createDocument(page, "Leer");
  await expectEditorReady(page, errors);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  return openFileId(page);
};

/** Kommentiert über das Menü, wo der Cursor steht. */
const comment = async (page: Page, text: string) => {
  const before = await cards(page).count();
  await pick(page, "Einfügen", "Kommentar");
  await page.getByRole("textbox", { name: "Kommentar zur Auswahl" }).fill(text);
  await page.keyboard.press("Control+Enter");
  await expect(cards(page)).toHaveCount(before + 1);
};

const PLACES: { place: string; go: (page: Page) => Promise<void> }[] = [
  { place: "in an empty paragraph", go: async () => {} },
  { place: "after a space at the end", go: (page) => page.keyboard.type("Hallo ") },
  {
    place: "on a picture just put in",
    go: (page) => insertImageFromMenu(page, solidPng(40, 20, [200, 30, 30])),
  },
  { place: "on a text box just put in", go: (page) => pick(page, "Einfügen", "Textfeld") },
];

for (const { place, go } of PLACES)
  test(`new comments ${place} keep their place`, async ({ page }, testInfo) => {
    const fileId = await openEmpty(page, testInfo);
    await go(page);
    await comment(page, "Hier");
    // Auch der zweite: Beim ersten ersetzt die Engine ein Bild durch eine Kopie.
    await comment(page, "Und noch etwas");
    await save(page);
    expect(await storedComments(page, fileId)).toEqual({ placed: [true, true], onDocument: 0 });
  });

// Marken dort übergeht Word, und LibreOffice 24.2 öffnet die Datei mit ihnen nicht.
test("a comment in an empty header stays with the whole document, also when answered", async ({
  page,
}, testInfo) => {
  const fileId = await openEmpty(page, testInfo);
  await pick(page, "Einfügen", "Kopfzeile bearbeiten");
  await comment(page, "Logo fehlt");
  await save(page);
  expect(await storedComments(page, fileId)).toEqual({ placed: [], onDocument: 1 });

  await page.reload();
  await expectEditorReady(page, collectErrors(page));
  await page.getByRole("button", { name: "Kommentare" }).click();
  await cards(page).getByRole("textbox", { name: "Antworten" }).fill("Kommt noch");
  await page.keyboard.press("Control+Enter");
  await expect(cards(page)).toContainText("Kommt noch");
  await save(page);
  expect(await storedComments(page, fileId)).toEqual({ placed: [], onDocument: 2 });
});

test("someone else's comment in an empty paragraph keeps its place when answered and resolved", async ({
  page,
}, testInfo) => {
  const path = testInfo.outputPath("lena.docx");
  writeFileSync(path, withForeignComment());
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "lena.docx");
  await openDocument(page, "lena.docx", errors);
  const fileId = openFileId(page);
  await page.getByRole("button", { name: "Kommentare" }).click();
  await cards(page).getByRole("textbox", { name: "Antworten" }).fill("Kommt noch");
  await page.keyboard.press("Control+Enter");
  await save(page);
  expect(await storedComments(page, fileId)).toEqual({ placed: [true, true], onDocument: 0 });
  await cards(page).getByRole("button", { name: "Als erledigt markieren" }).click();
  await save(page);
  expect(await storedComments(page, fileId)).toEqual({ placed: [true, true], onDocument: 0 });
});
