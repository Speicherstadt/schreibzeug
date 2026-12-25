import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  collectErrors,
  createDocument,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";

/**
 * Kommentare auf Text in Kopf- und Fußzeilen und in Noten (#441). Ohne Beziehung von diesem Teil der .docx
 * zu word/comments.xml öffnet LibreOffice die ganze Datei nicht.
 */

const comments = (page: Page) => page.getByRole("complementary", { name: "Kommentare" });

const insert = async (page: Page, entry: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menu", { name: "Einfügen" }).getByRole("menuitem", { name: entry }).first().click();
};

/** Die Teile mit einer Kommentarmarke, und die davon, die eine Beziehung zu den Kommentaren haben. */
const commentedParts = async (page: Page, fileId: string) => {
  const parts = unzipSync(await storedDocx(page, fileId));
  const text = (name: string) => strFromU8(parts[name] ?? new Uint8Array());
  const marked = Object.keys(parts).filter((name) => text(name).includes("<w:commentReference"));
  const related = marked.filter((name) =>
    text(name.replace("word/", "word/_rels/").concat(".rels")).includes('Target="comments.xml"'),
  );
  return { marked, related, comments: text("word/comments.xml") };
};

for (const { place, entry, part } of [
  { place: "a header", entry: "Kopfzeile bearbeiten", part: /^word\/header\d+\.xml$/ },
  { place: "a footer", entry: "Fußzeile bearbeiten", part: /^word\/footer\d+\.xml$/ },
  { place: "a footnote", entry: "Fußnote", part: /^word\/footnotes\.xml$/ },
  { place: "an endnote", entry: "Endnote", part: /^word\/endnotes\.xml$/ },
])
  test(`a comment on text in ${place} can be found from there in the .docx`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await createDocument(page, "Brief");
    await expectEditorReady(page, errors);
    const fileId = openFileId(page);
    await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
    await insert(page, entry);
    await page.keyboard.type("Entwurf");
    await insert(page, "Kommentar");
    await page.getByRole("textbox", { name: "Kommentar zur Auswahl" }).fill("Stimmt das?");
    await page.keyboard.press("Control+Enter");
    await expect(comments(page).getByRole("article")).toContainText("Stimmt das?");
    await save(page);
    const first = await commentedParts(page, fileId);
    expect(first.marked).toEqual([expect.stringMatching(part)]);
    expect(first.related).toEqual(first.marked);

    // Eine Datei, die dort schon Kommentare hat, behält sie.
    await page.reload();
    await expectEditorReady(page, errors);
    await page.getByRole("button", { name: "Kommentare", exact: true }).click();
    await comments(page).getByRole("textbox", { name: "Antworten" }).fill("Ja");
    await page.keyboard.press("Control+Enter");
    await expect(comments(page).getByRole("article")).toContainText("Ja");
    await save(page);
    const second = await commentedParts(page, fileId);
    expect(second.comments).toContain("Stimmt das?");
    expect(second.related).toEqual(first.marked);
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });

/** hello.docx mit einem Kommentar in der Kopfzeile, wie Schreibzeug ihn vor #441 gespeichert hat. */
const withUnrelatedComment = (): Uint8Array => {
  const files = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/hello.docx")));
  const add = (name: string, before: string, xml: string) => {
    files[name] = strToU8(strFromU8(files[name] as Uint8Array).replace(before, `${xml}${before}`));
  };
  const relation = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const type = "application/vnd.openxmlformats-officedocument.wordprocessingml";
  const w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  for (const [id, name] of [
    ["rId8", "header"],
    ["rId9", "comments"],
  ]) {
    const file = name === "header" ? "header1.xml" : "comments.xml";
    add(
      "word/_rels/document.xml.rels",
      "</Relationships>",
      `<Relationship Id="${id}" Type="${relation}/${name}" Target="${file}"/>`,
    );
    add(
      "[Content_Types].xml",
      "</Types>",
      `<Override PartName="/word/${file}" ContentType="${type}.${name}+xml"/>`,
    );
  }
  add(
    "word/document.xml",
    "<w:pgSz",
    `<w:headerReference xmlns:r="${relation}" w:type="default" r:id="rId8"/>`,
  );
  files["word/header1.xml"] = strToU8(
    `<w:hdr xmlns:w="${w}"><w:p><w:commentRangeStart w:id="0"/><w:r><w:t>Entwurf</w:t></w:r><w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p></w:hdr>`,
  );
  files["word/comments.xml"] = strToU8(
    `<w:comments xmlns:w="${w}"><w:comment w:id="0" w:author="Lena" w:date="2026-10-01T10:00:00Z" w:initials="L"><w:p><w:r><w:t>Stimmt das?</w:t></w:r></w:p></w:comment></w:comments>`,
  );
  return zipSync(files);
};

test("a file saved without the relationship gets it with the next save", async ({ page }, testInfo) => {
  const path = testInfo.outputPath("alt.docx");
  writeFileSync(path, withUnrelatedComment());
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "alt.docx");
  await openDocument(page, "alt.docx", errors);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.type("Neu ");
  await save(page);
  const stored = await commentedParts(page, openFileId(page));
  expect(stored.comments).toContain("Stimmt das?");
  expect(stored.marked).toHaveLength(1);
  expect(stored.related).toEqual(stored.marked);
});
