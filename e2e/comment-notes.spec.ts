import { expect, type Page, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import {
  collectErrors,
  createDocument,
  expectEditorReady,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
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
