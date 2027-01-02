import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { PDFDocument, PDFName } from "pdf-lib";
import {
  collectErrors,
  createFile,
  credentialsFor,
  expectEditorReady,
  goOffline,
  openDocument,
  openFileId,
  openOwnFolder,
  signIn,
  upload,
} from "./app";
import { E2E_ARCHIVE_NAME } from "./archive";
import { openDialog } from "./einvoice";
import { engineFrame } from "./engine-failure";
import { E2E_LOCAL_ROOT, E2E_LOCAL_TOKEN, E2E_LOCAL_URL } from "./local";
import { callTool, writeToken } from "./mcp";
import { openField } from "./pdf-page";
import { measurePrint, pickFromFile, printed } from "./printed";
import { test } from "./test";

/**
 * Schickt der Server statt einer Schrift einen Fehler, kam das PDF ohne ein Wort leer (#770). Jeder Weg zu einem PDF
 * sagt es jetzt, und danach geht er wieder.
 */

const SAYS = "Der Server antwortet nicht wie erwartet (HTTP 503).";
const NO_PDF = `Das PDF konnte nicht erstellt werden: ${SAYS}`;
const HELLO = "Hallo Schreibzeug";

const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);

const open = async (page: Page, testInfo: TestInfo, name: string, path = testFile(name)) => {
  await openOwnFolder(page, testInfo);
  await upload(page, path, name);
  await openDocument(page, name, collectErrors(page));
};

const isFont = (url: URL) => url.pathname.includes("/fonts/");
const DOWN = { status: 503, body: "Service Unavailable" };
/** Ab jetzt antwortet der Server auf jede Schrift mit einem Fehler. */
const refuseFonts = (page: Page, answer: { status: number; body: string; contentType?: string } = DOWN) =>
  page.route(isFont, (route) => route.fulfill(answer));
const allowFonts = (page: Page) => page.unroute(isFont);

/** Der Text eines PDF, mit pdf.js in Bun gelesen: Playwright lädt Specs unter Node (einvoice.ts). */
const textOf = (pdf: Uint8Array): string =>
  execFileSync(
    "bun",
    [
      "-e",
      `import { pdfText } from ${JSON.stringify(join(import.meta.dirname, "../packages/mcp/src/pdf-text.ts"))};
const { pages } = await pdfText(new Uint8Array(await Bun.stdin.arrayBuffer()), () => true);
process.stdout.write(pages.map(({ text }) => text).join("\\n"));`,
    ],
    { input: pdf, encoding: "utf8" },
  );

const downloaded = async (page: Page, item: string) => {
  const download = page.waitForEvent("download", { timeout: 60_000 });
  await pickFromFile(page, item);
  return new Uint8Array(await readFile((await (await download).path()) as string));
};

/** Wie viele Dateien der Browser von jetzt an herunterlädt. */
const countDownloads = (page: Page) => {
  const downloads: string[] = [];
  page.on("download", (download) => downloads.push(download.suggestedFilename()));
  return downloads;
};

for (const [name, item, text] of [
  ["hello.docx", "Als PDF herunterladen", HELLO],
  ["hello.docx", "Als PDF/A herunterladen", HELLO],
  ["preise.xlsx", "Als PDF herunterladen", "Preis"],
  ["vortrag.pptx", "Als PDF herunterladen", "Warenwirtschaft"],
] as const)
  test(`${name.split(".")[0]} makes no empty PDF without the fonts, and the next try works – ${item}`, async ({
    page,
  }, testInfo) => {
    await open(page, testInfo, name);
    const downloads = countDownloads(page);
    await refuseFonts(page);
    await pickFromFile(page, item);
    await expect(page.getByText(NO_PDF)).toBeVisible();
    expect(downloads).toEqual([]);

    await allowFonts(page);
    expect(textOf(await downloaded(page, item))).toContain(text);
  });

test("says it in English too", async ({ page, browser }, testInfo) => {
  await open(page, testInfo, "hello.docx");
  const context = await browser.newContext({ locale: "en-US" });
  const english = await context.newPage();
  await signIn(english, credentialsFor(testInfo));
  await english.goto(page.url());
  await expectEditorReady(english, collectErrors(english));
  await refuseFonts(english);
  await english.getByRole("menubar").getByRole("menuitem", { name: "File", exact: true }).click();
  await english.getByRole("menuitem", { name: "Download as PDF", exact: true }).click();
  await expect(
    english.getByText("The PDF could not be created: The server did not answer as expected (HTTP 503)."),
  ).toBeVisible();
});

test("prints no empty page without the fonts, and the next try prints", async ({ page }, testInfo) => {
  await measurePrint(page);
  await open(page, testInfo, "hello.docx");
  await refuseFonts(page);
  await pickFromFile(page, "Drucken");
  await expect(page.getByText(NO_PDF)).toBeVisible();
  await expect(page.locator("body[data-printed]")).toHaveCount(0);

  await allowFonts(page);
  expect((await printed(page)).pages).toBe(1);
});

test("puts no empty PDF into the archive, and the next try does it", async ({ page }, testInfo) => {
  await open(page, testInfo, "hello.docx");
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/archive")) sent.push(request.url());
  });
  await pickFromFile(page, `In ${E2E_ARCHIVE_NAME} ablegen …`);
  const dialog = page.getByRole("dialog", { name: `In ${E2E_ARCHIVE_NAME} ablegen` });
  await refuseFonts(page);
  await dialog.getByRole("button", { name: "Ablegen", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText(SAYS);
  expect(sent).toEqual([]);

  await allowFonts(page);
  await dialog.getByRole("button", { name: "Ablegen", exact: true }).click();
  await expect(dialog.getByText("Im Archiv abgelegt.")).toBeVisible({ timeout: 60_000 });
  expect(sent).toHaveLength(1);
});

test("makes no empty e-invoice, and the next try does it", async ({ page }, testInfo) => {
  await open(page, testInfo, "rechnung.docx");
  const dialog = await openDialog(page);
  await dialog.getByLabel("Einheit, Position 2").selectOption("HUR");
  await dialog
    .getByRole("group", { name: "Rechnungssteller" })
    .getByLabel("E-Mail")
    .fill("rechnung@lagertechnik-weber.example");
  const downloads = countDownloads(page);
  await refuseFonts(page);
  await dialog.getByRole("button", { name: "E-Rechnung erstellen" }).click();
  await expect(dialog.getByText(`Die E-Rechnung konnte nicht erstellt werden: ${SAYS}`)).toBeVisible();
  expect(downloads).toEqual([]);

  await allowFonts(page);
  const download = page.waitForEvent("download", { timeout: 60_000 });
  await dialog.getByRole("button", { name: "E-Rechnung erstellen" }).click();
  const pdf = await readFile((await (await download).path()) as string);
  expect(textOf(new Uint8Array(pdf))).toContain("Barcode-Scanner");
});

test("an assistant gets no empty PDF but the reason, and the next try works", async ({ page }, testInfo) => {
  await open(page, testInfo, "hello.docx");
  const token = await writeToken(page.request);
  const exportPdf = () => callTool(page.request, token, "export_pdf", { id: openFileId(page) });
  await refuseFonts(page);
  const refused = exportPdf();
  await page.getByRole("button", { name: "Erlauben" }).click();
  expect(await refused).toMatchObject({ isError: true, content: [{ text: SAYS }] });

  await allowFonts(page);
  // Ohne Zähler im Namen: Der gescheiterte Versuch hat keine Datei hinterlassen.
  expect(await exportPdf()).toMatchObject({ content: [{ text: "Als „hello.pdf“ abgelegt." }] });
});

test("the desktop app's local server: no empty PDF either", async ({ browser }, testInfo) => {
  const context = await browser.newContext({ baseURL: E2E_LOCAL_URL });
  const page = await context.newPage();
  const folder = `PDF ohne Schriften ${testInfo.retry}`;
  await mkdir(join(E2E_LOCAL_ROOT, folder), { recursive: true });
  await page.goto(`/api/local/unlock?token=${E2E_LOCAL_TOKEN}`);
  await page.getByRole("link", { name: folder, exact: true }).click();
  await createFile(page, "Dokument", "Brief");
  await expectEditorReady(page, collectErrors(page));
  await refuseFonts(page);
  await pickFromFile(page, "Als PDF herunterladen");
  await expect(page.getByText(NO_PDF)).toBeVisible();
});

test("a page instead of the fonts, as the server sends for a missing file, makes no empty PDF", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, "hello.docx");
  await refuseFonts(page, { status: 200, contentType: "text/html", body: "<!doctype html><title>x</title>" });
  await pickFromFile(page, "Als PDF herunterladen");
  await expect(page.getByText(/^Das PDF konnte nicht erstellt werden: /)).toBeVisible();
});

const JAPANESE = "日本語";
/** hello.docx mit einem Absatz, dessen Zeichen nur in der Ersatzschrift stehen. */
const withJapanese = async (path: string) => {
  const parts = unzipSync(await readFile(testFile("hello.docx")));
  const body = strFromU8(parts["word/document.xml"] ?? new Uint8Array());
  const document = body.replace("<w:body>", `<w:body><w:p><w:r><w:t>${JAPANESE}</w:t></w:r></w:p>`);
  await writeFile(path, zipSync({ ...parts, "word/document.xml": strToU8(document) }));
};

/** Die Dateien, in denen die Engine eine Schrift findet (common/GlobalLoaders.js `map_font_index`). */
const fontFilesOf = async (page: Page, name: string) =>
  (await engineFrame(page)).evaluate((name) => {
    type Info = { indexR: number; indexB: number; indexI: number; indexBI: number };
    type Loader = { map_font_index: Record<string, number>; fontInfos: Info[]; fontFiles: { Id: string }[] };
    const loader = (window as unknown as { AscCommon: { g_font_loader: Loader } }).AscCommon.g_font_loader;
    const info = loader.fontInfos[loader.map_font_index[name] ?? -1];
    if (!info) throw new Error(`No font ${name}.`);
    return [info.indexR, info.indexB, info.indexI, info.indexBI].flatMap(
      (index) => loader.fontFiles[index]?.Id ?? [],
    );
  }, name);

const refuseFont = async (page: Page, name: string) => {
  const files = await fontFilesOf(page, name);
  const asked: string[] = [];
  await page.route(isFont, (route) => {
    const file = new URL(route.request().url()).pathname.split("/").at(-1) ?? "";
    if (!files.includes(file)) return route.continue();
    asked.push(file);
    return route.fulfill(DOWN);
  });
  return asked;
};

test("one missing font counts only if text would be missing", async ({ page }, testInfo) => {
  const path = testInfo.outputPath("schriften.docx");
  await withJapanese(path);
  await open(page, testInfo, "schriften.docx", path);

  // Geladen, aber im Dokument steht nichts in dieser Schrift.
  const unneeded = await refuseFont(page, "Liberation Mono");
  const text = textOf(await downloaded(page, "Als PDF herunterladen"));
  expect(unneeded).not.toEqual([]);
  expect(text).toContain(JAPANESE);
  expect(text).toContain(HELLO);
  await allowFonts(page);

  await refuseFont(page, "Droid Sans Fallback");
  await pickFromFile(page, "Als PDF herunterladen");
  await expect(page.getByText(NO_PDF)).toBeVisible();
});

/** Ein PDF mit einer Seite, das seine Schrift nur nennt: Wer es anzeigt, nimmt eine eigene. */
const withoutItsFont = async (path: string, text: string) => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const { context } = pdf;
  const FontDescriptor = context.register(
    context.obj({
      Type: "FontDescriptor",
      FontName: "Calibri",
      Flags: 32,
      FontBBox: [-500, -300, 1200, 1000],
      ItalicAngle: 0,
      Ascent: 900,
      Descent: -250,
      CapHeight: 700,
      StemV: 80,
    }),
  );
  const font = context.obj({
    Type: "Font",
    Subtype: "TrueType",
    BaseFont: "Calibri",
    Encoding: "WinAnsiEncoding",
    FirstChar: 32,
    LastChar: 126,
    Widths: Array.from({ length: 95 }, () => 550),
    FontDescriptor,
  });
  page.node.setFontDictionary(PDFName.of("F1"), context.register(font));
  const content = context.stream(`BT /F1 24 Tf 60 740 Td (${text}) Tj ET`);
  page.node.set(PDFName.of("Contents"), context.register(content));
  await writeFile(path, await pdf.save());
};

test("a PDF that does not bring its font along makes no empty PDF/A, and the next try works", async ({
  page,
}, testInfo) => {
  const path = testInfo.outputPath("fremd.pdf");
  await withoutItsFont(path, HELLO);
  await open(page, testInfo, "fremd.pdf", path);
  await refuseFonts(page);
  await pickFromFile(page, "Als PDF/A herunterladen");
  await expect(page.getByText(NO_PDF)).toBeVisible();

  await allowFonts(page);
  // Die breiten Abstände dieser Schrift liest pdf.js als Leerzeichen.
  const text = textOf(await downloaded(page, "Als PDF/A herunterladen"));
  expect(text.replaceAll(/\s/g, "")).toContain(HELLO.replaceAll(" ", ""));
});

test("without a network a PDF is complete if the browser still has the fonts of its text", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, "hello.docx");
  await goOffline(page);
  // Eine, die das Dokument nicht braucht, hat die Engine nie vom Server geholt; daran scheiterte es vorher.
  expect(textOf(await downloaded(page, "Als PDF herunterladen"))).toContain(HELLO);
});

test("without a network the font for special characters, which the engine carries in itself, stops no PDF", async ({
  page,
}, testInfo) => {
  // In dieser Datei hat die Engine auch ihre eigene Schrift geöffnet; vom Server geholt hat sie die nie.
  await open(page, testInfo, "ooxtheme.pptx", testFile("fidelity/ooxtheme.pptx"));
  await goOffline(page);
  expect(textOf(await downloaded(page, "Als PDF herunterladen"))).toContain("Theme test");
});

test("a PDF with text typed into it makes no PDF/A without the font of that text", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, "formular.pdf");
  await openField(page, { name: "name", at: [240, 716] });
  const font = page.waitForResponse((response) => isFont(new URL(response.url())));
  // Diese Zeichen hat nur die Ersatzschrift; ohne sie fehlten sie im PDF/A.
  await page.keyboard.insertText("日本");
  await font;
  await refuseFonts(page);
  await pickFromFile(page, "Als PDF/A herunterladen");
  await expect(page.getByText(NO_PDF)).toBeVisible();

  await allowFonts(page);
  expect((await downloaded(page, "Als PDF/A herunterladen")).length).toBeGreaterThan(0);
});
