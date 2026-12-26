import { readFile, writeFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import {
  collectErrors,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { pdfTool } from "./clipboard";
import { engineFrame } from "./engine-failure";
import { type Field, openField, pagePoint, textIn, typeIntoField } from "./pdf-page";
import { test } from "./test";

/**
 * Unterschreiben und Schwärzen, während ein Formularfeld offen ist (packages/editor-core/src/pdf-history.ts): Die
 * andere Person bekommt es auch.
 */

const NAME: Field = { name: "name", at: [270, 773] };

const pathOf = (testInfo: TestInfo) => testInfo.outputPath("vertrag.pdf");

/** Anna (`page`) und Ben haben ein PDF mit einem Feld und zwei Sätzen offen. */
const openTogether = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  pdf.getForm().createTextField(NAME.name).addToPage(sheet, { x: 60, y: 760, width: 420, height: 26 });
  sheet.drawText("Streng geheim", { x: 100, y: 600, size: 24 });
  sheet.drawText("Darf jeder lesen", { x: 100, y: 400, size: 24 });
  const path = pathOf(testInfo);
  await writeFile(path, await pdf.save());
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "vertrag.pdf");
  await openDocument(page, "vertrag.pdf", errors);
  const ben = await openAs(browser, page.url(), testInfo);
  await ben.page.bringToFront();
  return { ben: ben.page, errors: () => [...errors, ...ben.errors].filter((it) => it.includes("[engine]")) };
};

/** Wie viele Anmerkungen auf den Seiten stehen und wie viele Stellen geschwärzt sind. */
const marks = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    type Doc = {
      Viewer: { pagesInfo: { pages: { annots: unknown[] }[] } };
      appliedRedactsData: unknown[];
    };
    const doc = (window as unknown as { editor: { getPDFDoc(): Doc } }).editor.getPDFDoc();
    return {
      annotations: doc.Viewer.pagesInfo.pages.flatMap(({ annots }) => annots).length,
      redacted: doc.appliedRedactsData.length,
    };
  });

/** Jeder Text im PDF, auch in Teilen, die keine Seite mehr nennt: Dort stünde das Geschwärzte sonst noch. */
const everyText = (pdf: Uint8Array) => {
  const bytes = Buffer.from(pdf);
  const streams = [...bytes.toString("latin1").matchAll(/stream\r?\n/g)].flatMap(({ index, 0: start }) => {
    try {
      return [inflateSync(bytes.subarray(index + start.length), { finishFlush: 2 }).toString("latin1")];
    } catch {
      return [];
    }
  });
  return [bytes.toString("latin1"), ...streams]
    .flatMap((part) => [...part.matchAll(/<([0-9A-Fa-f\s]+)>|\(([^()]*)\)/g)])
    .map(([, hex, plain]) => (hex ? Buffer.from(hex.replace(/\s/g, ""), "hex").toString("latin1") : plain))
    .join("");
};

const drag = async (page: Page, points: { x: number; y: number }[]) => {
  const [from, ...rest] = points;
  if (!from) throw new Error("No points.");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (const { x, y } of rest) await page.mouse.move(x, y, { steps: 6 });
  await page.mouse.up();
};

test("a signature put in with a field open reaches the others", async ({ page, browser }, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo);
  await openField(ben, NAME);
  await typeIntoField(ben, NAME.name, "Ben");
  await pdfTool(ben, "Unterschreiben").click();
  const box = await ben.getByTestId("signature-pad").boundingBox();
  if (!box) throw new Error("The signature pad is not visible.");
  await drag(
    ben,
    [
      [40, 110],
      [120, 40],
      [220, 110],
    ].map(([x = 0, y = 0]) => ({ x: box.x + x, y: box.y + y })),
  );
  await ben.getByRole("button", { name: "Einfügen", exact: true }).click();
  for (const who of [ben, page])
    await expect.poll(async () => (await marks(who)).annotations, { timeout: 15_000 }).toBe(1);
  await expect.poll(() => textIn(page, NAME)).toBe("Ben");
  expect(errors()).toEqual([]);
});

test("redactions applied with a field open reach the others", async ({ page, browser }, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo);
  await pdfTool(ben, "Schwärzen").click();
  await drag(ben, [await pagePoint(ben, 90, 630), await pagePoint(ben, 400, 590)]);
  for (const who of [ben, page]) await expect.poll(async () => (await marks(who)).annotations).toBe(1);
  await pdfTool(ben, "Auswählen").click();
  await openField(ben, NAME);
  await ben.getByRole("menubar").getByRole("menuitem", { name: "Schwärzen", exact: true }).click();
  await ben.getByRole("menuitem", { name: "Schwärzungen anwenden" }).click();
  await expect.poll(async () => (await marks(ben)).redacted).toBe(1);
  await expect.poll(async () => (await marks(page)).redacted, { timeout: 15_000 }).toBe(1);
  expect(everyText(await readFile(pathOf(testInfo)))).toContain("Streng geheim");
  for (const who of [page, ben]) {
    await who.bringToFront();
    await save(who);
    const text = everyText(await storedDocx(who, openFileId(who)));
    expect(text).toContain("Darf jeder lesen");
    expect(text).not.toContain("geheim");
  }
  expect(errors()).toEqual([]);
});
