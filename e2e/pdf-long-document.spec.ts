import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { collectErrors, hold, openDocument, openFileId, openOwnFolder, storedDocx, upload } from "./app";
import { E2E_ARCHIVE_NAME } from "./archive";
import { engineFrame } from "./engine-failure";
import { callTool, writeToken } from "./mcp";
import { measurePrint, pickFromFile, printed } from "./printed";
import { test } from "./test";
import { holdMessages, openAs } from "./typing-together";

/**
 * Das PDF eines langen Dokuments ist auch direkt nach dem Öffnen vollständig (#791). Die Engine meldet es nach den
 * ersten Seiten als geladen und bricht den Rest danach um; gezeichnet wurde, was bis dahin stand.
 */

const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const PAGES = 120;

const field = (code: string) =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;

/** hello.docx mit einer Überschrift und Text je Seite und der Seitenzahl in der Fußzeile, „Seite 1 von 120“. */
const longDocument = async () => {
  const parts = unzipSync(await readFile(join(import.meta.dirname, "../test-files/hello.docx")));
  const xml = (part: string) => strFromU8(parts[part] ?? new Uint8Array());
  const body = Array.from(
    { length: PAGES },
    (_, index) =>
      `<w:p>${index > 0 ? "<w:pPr><w:pageBreakBefore/></w:pPr>" : ""}<w:r><w:t>Kapitel ${index + 1}</w:t></w:r></w:p>` +
      `<w:p><w:r><w:t>${"Der Umbruch braucht für jeden Absatz Zeit. ".repeat(40)}</w:t></w:r></w:p>`,
  ).join("");
  const footer = `<w:ftr xmlns:w="${W}"><w:p><w:r><w:t xml:space="preserve">Seite </w:t></w:r>${field("PAGE")}<w:r><w:t xml:space="preserve"> von </w:t></w:r>${field("NUMPAGES")}</w:p></w:ftr>`;
  const rels = "word/_rels/document.xml.rels";
  return zipSync({
    ...parts,
    "word/document.xml": strToU8(
      xml("word/document.xml").replace(
        /<w:body>[\s\S]*<\/w:body>/,
        `<w:body>${body}<w:sectPr><w:footerReference xmlns:r="${R}" w:type="default" r:id="rFuss"/></w:sectPr></w:body>`,
      ),
    ),
    "word/footer1.xml": strToU8(footer),
    [rels]: strToU8(
      (
        xml(rels) ||
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'
      ).replace(
        "</Relationships>",
        `<Relationship Id="rFuss" Type="${R}/footer" Target="footer1.xml"/></Relationships>`,
      ),
    ),
    "[Content_Types].xml": strToU8(
      xml("[Content_Types].xml").replace(
        "</Types>",
        '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>',
      ),
    ),
  });
};

const open = async (page: Page, testInfo: TestInfo) => {
  const path = testInfo.outputPath("lang.docx");
  await writeFile(path, await longDocument());
  await openOwnFolder(page, testInfo);
  await upload(page, path, "lang.docx");
  await openDocument(page, "lang.docx", collectErrors(page));
};

/** Ob die Engine noch umbricht (word/Editor/Document.js); sonst prüfte der Test nichts. */
const isLayingOut = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    type Logic = { FullRecalc: { Id: number | null } };
    const { editor } = window as unknown as { editor: { WordControl: { m_oLogicDocument: Logic } } };
    return editor.WordControl.m_oLogicDocument.FullRecalc.Id !== null;
  });

const downloaded = async (page: Page, item: string) => {
  const download = page.waitForEvent("download", { timeout: 60_000 });
  await pickFromFile(page, item);
  return readFile((await (await download).path()) as string);
};

const pagesOf = async (pdf: Uint8Array) => (await PDFDocument.load(pdf)).getPageCount();

/** Der Text der Seiten, mit pdf.js in Bun gelesen: Playwright lädt Specs unter Node (einvoice.ts). */
const textOf = (pdf: Uint8Array): string => {
  const reader = join(import.meta.dirname, "../packages/mcp/src/pdf-text.ts");
  return execFileSync(
    "bun",
    [
      "-e",
      `import { pdfText } from ${JSON.stringify(reader)};
const { pages } = await pdfText(new Uint8Array(await Bun.stdin.arrayBuffer()), () => true);
process.stdout.write(pages.map(({ text }) => text).join("\\n"));`,
    ],
    { input: pdf, encoding: "utf8" },
  );
};
const footersOf = (pdf: Uint8Array): string[] => textOf(pdf).match(/Seite \d+ von \d+/g) ?? [];
const FOOTERS = Array.from({ length: PAGES }, (_, index) => `Seite ${index + 1} von ${PAGES}`);

for (const [name, item] of [
  ["PDF", "Als PDF herunterladen"],
  ["PDF-A", "Als PDF/A herunterladen"],
] as const)
  test(`${name} right after opening has every page`, async ({ page }, testInfo) => {
    await open(page, testInfo);
    expect(await isLayingOut(page)).toBe(true);
    const pdf = await downloaded(page, item);
    expect(await pagesOf(pdf)).toBe(PAGES);
    expect(footersOf(pdf)).toEqual(FOOTERS);
  });

test("right after opening the archive gets every page", async ({ page }, testInfo) => {
  await open(page, testInfo);
  await pickFromFile(page, `In ${E2E_ARCHIVE_NAME} ablegen …`);
  const dialog = page.getByRole("dialog", { name: `In ${E2E_ARCHIVE_NAME} ablegen` });
  await dialog.getByRole("button", { name: "Ablegen", exact: true }).click();
  const link = dialog.getByRole("link").first();
  await expect(link).toBeVisible({ timeout: 60_000 });
  const href = (await link.getAttribute("href")) ?? "";
  const reply = await page.request.get(`${href.replace("/dokumente/", "/api/dokumente/")}/datei`);
  expect(await pagesOf(await reply.body())).toBe(PAGES);
});

test("every page is there although the engine pauses the layout, as for a picture of someone else", async ({
  page,
}, testInfo) => {
  await open(page, testInfo);
  // word/Editor/Document.js: angehalten, bis das Bild geladen ist (CollaborativeEditing.js OnEnd_Load_Objects).
  await (await engineFrame(page)).evaluate(() => {
    type Logic = { PauseRecalculate(): void; ResumeRecalculate(): void };
    const { editor } = window as unknown as { editor: { WordControl: { m_oLogicDocument: Logic } } };
    const document = editor.WordControl.m_oLogicDocument;
    document.PauseRecalculate();
    setTimeout(() => document.ResumeRecalculate(), 2_000);
  });
  expect(await pagesOf(await downloaded(page, "Als PDF herunterladen"))).toBe(PAGES);
});

/** Wie viele Absätze die Engine dieser Seite hat (word/Editor/Document.js). */
const paragraphCount = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    const { editor } = window as unknown as {
      editor: { WordControl: { m_oLogicDocument: { Content: unknown[] } } };
    };
    return editor.WordControl.m_oLogicDocument.Content.length;
  });

/**
 * Ben schreibt am Anfang einen Absatz in einer Schrift, die Annas Engine noch nicht hat. Sie hat ihn dann schon im
 * Dokument, bricht aber erst um, wenn die Schrift da ist (word/api.js pre_Save); das Ergebnis lässt sie kommen.
 */
const withForeignFont = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  const relay = await holdMessages(page);
  await open(page, testInfo);
  await expect.poll(() => isLayingOut(page), { timeout: 60_000 }).toBe(false);
  const ben = await openAs(browser, page.url(), testInfo);
  relay.hold("saveChanges");
  await ben.bringToFront();
  await ben.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await ben.keyboard.press("Control+Home");
  await (await engineFrame(ben)).evaluate(() => {
    type Api = { put_TextPrFontName(name: string): void; isLongAction(): boolean };
    (window as unknown as { editor: Api }).editor.put_TextPrFontName("Caladea");
  });
  await ben.waitForTimeout(1_000);
  await ben.keyboard.type("Von Ben");
  await ben.keyboard.press("Enter");
  await expect.poll(() => paragraphCount(ben)).toBe(2 * PAGES + 1);
  await expect(ben.getByTestId("editor-status")).toHaveText("Gespeichert");
  const fontArrives = await hold(page, "**/fonts/**");
  await page.bringToFront();
  relay.release("saveChanges");
  await expect.poll(() => paragraphCount(page)).toBe(2 * PAGES + 1);
  return fontArrives;
};

const headingsOf = (pdf: Uint8Array) => textOf(pdf).match(/Von Ben|Kapitel \d+/g);
const WITH_BEN = ["Von Ben", ...Array.from({ length: PAGES }, (_, index) => `Kapitel ${index + 1}`)];

test("the text is there although a font for the change of someone else is still loading", async ({
  page,
  browser,
}, testInfo) => {
  const fontArrives = await withForeignFont(page, browser, testInfo);
  const pdf = downloaded(page, "Als PDF herunterladen");
  await page.waitForTimeout(2_000);
  await fontArrives();
  expect(headingsOf(await pdf)).toEqual(WITH_BEN);
});

test("right after opening every page is printed", async ({ page }, testInfo) => {
  await measurePrint(page);
  await open(page, testInfo);
  expect((await printed(page)).pages).toBe(PAGES);
});

test("right after typing at the start every page is there", async ({ page }, testInfo) => {
  await open(page, testInfo);
  await expect.poll(() => isLayingOut(page), { timeout: 60_000 }).toBe(false);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.insertText("Neu am Anfang. ".repeat(200));
  expect(await pagesOf(await downloaded(page, "Als PDF herunterladen"))).toBeGreaterThan(PAGES);
});

test("an assistant gets every page right after opening", async ({ page }, testInfo) => {
  await open(page, testInfo);
  const token = await writeToken(page.request);
  const made = callTool(page.request, token, "export_pdf", { id: openFileId(page) });
  await page.getByRole("button", { name: "Erlauben" }).click();
  expect(await made).toMatchObject({ content: [{ text: "Als „lang.pdf“ abgelegt." }] });
  const id = openFileId(page);
  const { parentId } = await (await page.request.get(`/api/nodes/${id}`)).json();
  const { children } = await (await page.request.get(`/api/nodes?parent=${parentId}`)).json();
  const pdf = children.find(({ name }: { name: string }) => name === "lang.pdf");
  expect(await pagesOf(await storedDocx(page, pdf.id))).toBe(PAGES);
});

test.describe("on a phone, in the mobile view", () => {
  test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });

  test("the PDF right after opening has every page and the right page count", async ({ page }, testInfo) => {
    await open(page, testInfo);
    await page.getByRole("button", { name: "Werkzeuge" }).click();
    const pdf = await downloaded(page, "Als PDF herunterladen");
    expect(await pagesOf(pdf)).toBe(PAGES);
    expect(footersOf(pdf)).toEqual(FOOTERS);
  });

  test("the PDF waits for a font for the change of someone else", async ({ page, browser }, testInfo) => {
    const fontArrives = await withForeignFont(page, browser, testInfo);
    await page.getByRole("button", { name: "Werkzeuge" }).click();
    const pdf = downloaded(page, "Als PDF herunterladen");
    await page.waitForTimeout(2_000);
    await fontArrives();
    expect(headingsOf(await pdf)).toEqual(WITH_BEN);
  });
});
