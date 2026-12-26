import { writeFile } from "node:fs/promises";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import {
  collectErrors,
  expectEditorReady,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { test } from "./test";

/**
 * Was Anna zurückgenommen hat, darf Bens Änderung nicht verdrängen (#645,
 * packages/editor-core/src/pdf-history.ts forgetUndoneSteps). Jede Seite ist an ihrer Höhe zu erkennen.
 */
const FIRST = 500;
const FROM_ANNA = 510;
const FROM_BEN = 520;

const onePage = async (testInfo: TestInfo, height: number) => {
  const pdf = await PDFDocument.create();
  pdf.addPage([400, height]);
  const path = testInfo.outputPath(`${height}.pdf`);
  await writeFile(path, await pdf.save());
  return path;
};

const expectPages = (page: Page, count: number) =>
  expect(page.getByTestId("pdf-position")).toHaveText(new RegExp(`von ${count}$`));

const append = async (page: Page, path: string) => {
  await page.bringToFront();
  await page.getByTestId("append-pdf-input").setInputFiles(path);
};

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).first();

const note = async (page: Page, text: string) => {
  await page.bringToFront();
  await page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Notiz", exact: true })
    .click();
  await page.getByLabel("Notiz zur Seite").fill(text);
  await page.getByRole("complementary").getByRole("button", { name: "Kommentieren", exact: true }).click();
};

const openAlone = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, await onePage(testInfo, FIRST), `${FIRST}.pdf`);
  await openDocument(page, `${FIRST}.pdf`, errors);
  return errors;
};

const storedPdf = async (page: Page) => PDFDocument.load(await storedDocx(page, openFileId(page)));

const appendAndUndo = async (page: Page, testInfo: TestInfo) => {
  await append(page, await onePage(testInfo, FROM_ANNA));
  await expectPages(page, 2);
  await button(page, "Rückgängig").click();
  await expectPages(page, 1);
};

/** Beide verlassen die Datei und öffnen sie neu, damit niemand den alten Verlauf noch einmal abspielt. */
const reopen = async (pages: Page[]) => {
  const url = pages[0]?.url() ?? "";
  for (const page of pages) await page.goto("about:blank");
  for (const page of pages) {
    const errors = collectErrors(page);
    await page.goto(url);
    await expectEditorReady(page, errors);
  }
};

const joined = (page: Page, browser: Browser, testInfo: TestInfo) => openAs(browser, page.url(), testInfo);

for (const { opens, saves } of [
  { opens: "after", saves: "Anna" },
  { opens: "after", saves: "Ben" },
  { opens: "before", saves: "Anna" },
])
  test(`Ben joins ${opens} the undo and ${saves} saves`, async ({ page, browser }, testInfo) => {
    const errors = await openAlone(page, testInfo);
    const early = opens === "before" ? await joined(page, browser, testInfo) : null;
    await appendAndUndo(page, testInfo);
    const ben = early ?? (await joined(page, browser, testInfo));
    await expectPages(ben.page, 1);
    await append(ben.page, await onePage(testInfo, FROM_BEN));
    for (const who of [page, ben.page]) await expectPages(who, 2);
    await expect(button(page, "Wiederholen")).toBeDisabled();
    await note(page, "Von Anna");
    await expect(button(ben.page, "Kommentare")).toHaveText("1");

    const saving = saves === "Anna" ? page : ben.page;
    await saving.bringToFront();
    await save(saving);
    const pdf = await storedPdf(page);
    expect(pdf.getPages().map((sheet) => sheet.getHeight())).toEqual([FIRST, FROM_BEN]);

    await reopen([page, ben.page]);
    for (const who of [page, ben.page]) {
      await expectPages(who, 2);
      await expect(button(who, "Kommentare")).toHaveText("1");
    }
    expect([...errors, ...ben.errors].filter((line) => line.includes("[engine]"))).toEqual([]);
  });
