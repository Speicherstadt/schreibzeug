import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { collectErrors, openDocument, openFileId, openOwnFolder, save, storedDocx, upload } from "./app";

/** Kommentare, deren Marken in der .docx zwischen Absätzen stehen oder fehlen (#557). */

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const RELATION = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml";

/** Ein kommentierter Absatz, die Marken davor und dahinter. */
const commented = (id: number, text: string) =>
  `<w:commentRangeStart w:id="${id}"/><w:p><w:r><w:t>${text}</w:t></w:r></w:p><w:commentRangeEnd w:id="${id}"/><w:p><w:r><w:commentReference w:id="${id}"/></w:r></w:p>`;

/** hello.docx mit je einem solchen Kommentar im Text, in einer Tabellenzelle, der Kopfzeile und einer Fußnote, und einem nur mit Verweis. */
const withCommentsBetween = (): Uint8Array => {
  const files = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/hello.docx")));
  const insert = (name: string, before: string, xml: string) => {
    const old = strFromU8(files[name] as Uint8Array);
    expect(old).toContain(before);
    files[name] = strToU8(old.replace(before, `${xml}${before}`));
  };
  const separator = (type: string, id: number) =>
    `<w:footnote w:type="${type}" w:id="${id}"><w:p><w:r><w:${type}/></w:r></w:p></w:footnote>`;
  const comment = (id: number) =>
    `<w:comment w:id="${id}" w:author="Lena" w:date="2026-10-01T10:00:00Z" w:initials="L"><w:p><w:r><w:t>Frage ${id}</w:t></w:r></w:p></w:comment>`;
  const parts = {
    header1: ["header", commented(2, "Briefkopf"), "hdr"],
    footnotes: [
      "footnotes",
      `${separator("separator", -1)}${separator("continuationSeparator", 0)}<w:footnote w:id="1">${commented(3, "Anmerkung")}</w:footnote>`,
      "footnotes",
    ],
    comments: ["comments", [0, 1, 2, 3, 4].map(comment).join(""), "comments"],
  } as const;
  for (const [name, [type, xml, root]] of Object.entries(parts)) {
    files[`word/${name}.xml`] = strToU8(`<w:${root} xmlns:w="${W}">${xml}</w:${root}>`);
    const relation = `<Relationship Id="rId-${name}" Type="${RELATION}/${type}" Target="${name}.xml"/>`;
    insert("word/_rels/document.xml.rels", "</Relationships>", relation);
    const override = `<Override PartName="/word/${name}.xml" ContentType="${TYPE}.${type}+xml"/>`;
    insert("[Content_Types].xml", "</Types>", override);
  }
  const cell = `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="3000"/></w:tblGrid><w:tr><w:tc><w:tcPr/>${commented(1, "Zelle")}</w:tc></w:tr></w:tbl>`;
  const note = '<w:p><w:r><w:t>Text</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r></w:p>';
  // So schreibt LibreOffice einen Kommentar ohne markierten Text.
  const point = '<w:p><w:r><w:t>Stelle</w:t></w:r><w:r><w:commentReference w:id="4"/></w:r></w:p>';
  const header = `<w:headerReference xmlns:r="${RELATION}" w:type="default" r:id="rId-header1"/>`;
  insert("word/document.xml", "<w:sectPr", `${commented(0, "Absatz")}${cell}${note}${point}`);
  insert("word/document.xml", "<w:pgSz", header);
  return zipSync(files);
};

test("comments with marks between paragraphs or without any keep their text and are saved", async ({
  page,
}, testInfo) => {
  const path = testInfo.outputPath("dazwischen.docx");
  writeFileSync(path, withCommentsBetween());
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "dazwischen.docx");
  await openDocument(page, "dazwischen.docx", errors);
  await page.getByRole("button", { name: "Kommentare", exact: true }).click();
  const card = (text: string) => page.getByRole("article").filter({ hasText: text });
  for (const [question, quote] of [
    ["Frage 0", "Absatz"],
    ["Frage 1", "Zelle"],
    ["Frage 2", "Briefkopf"],
    ["Frage 3", "Anmerkung"],
  ] as const)
    await expect(card(question)).toContainText(quote);
  await expect(card("Frage 4")).toHaveCount(1);

  await card("Frage 0").getByRole("textbox", { name: "Antworten" }).fill("Ja, stimmt");
  await card("Frage 0").getByRole("button", { name: "Antworten", exact: true }).click();
  await expect(card("Frage 0")).toContainText("Ja, stimmt");
  await save(page);
  const stored = unzipSync(await storedDocx(page, openFileId(page)));
  const comments = strFromU8(stored["word/comments.xml"] ?? new Uint8Array());
  for (const text of ["Frage 0", "Frage 1", "Frage 2", "Frage 3", "Frage 4", "Ja, stimmt"])
    expect(comments).toContain(text);
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});
