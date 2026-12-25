import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo } from "@playwright/test";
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
import { cuttableConnection } from "./connection";
import { test } from "./test";

/**
 * Hängen zwei Personen im selben Moment ein PDF an, bleiben alle Seiten (packages/editor-core/src/pdf-append.ts).
 * Jede Seite ist an ihrer Höhe zu erkennen.
 */
const FIRST = 500;
const FROM_ANNA = [510, 511, 512];
const FROM_BEN = [520, 521, 522];

const onePage = async (testInfo: TestInfo, height: number) => {
  const pdf = await PDFDocument.create();
  pdf.addPage([400, height]);
  const path = testInfo.outputPath(`${height}.pdf`);
  await writeFile(path, await pdf.save());
  return path;
};

const expectPages = (page: Page, count: number) =>
  expect(page.getByTestId("pdf-position")).toHaveText(new RegExp(`von ${count}$`), { timeout: 20_000 });

const append = async (page: Page, paths: string[]) => {
  for (const path of paths) await page.getByTestId("append-pdf-input").setInputFiles(path);
};

const storedHeights = async (page: Page) => {
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  return pdf.getPages().map((sheet) => sheet.getHeight());
};

const reopen = async (page: Page, url: string) => {
  const errors = collectErrors(page);
  await page.goto(url);
  await expectEditorReady(page, errors);
};

const openFirst = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, await onePage(testInfo, FIRST), `${FIRST}.pdf`);
  await openDocument(page, `${FIRST}.pdf`, errors);
  return errors;
};

for (const { each, saves } of [
  { each: 1, saves: "Anna" },
  { each: 1, saves: "Ben" },
  { each: 3, saves: "Ben" },
])
  test(`both append ${each} at once and ${saves} saves`, async ({ page, browser }, testInfo) => {
    const errors = await openFirst(page, testInfo);
    const ben = await openAs(browser, page.url(), testInfo);
    await expectPages(ben.page, 1);

    const files = (heights: number[]) =>
      Promise.all(heights.slice(0, each).map((height) => onePage(testInfo, height)));
    const [annas, bens] = [await files(FROM_ANNA), await files(FROM_BEN)];
    await Promise.all([append(page, annas), append(ben.page, bens)]);
    const count = 1 + 2 * each;
    for (const who of [page, ben.page]) await expectPages(who, count);

    const saving = saves === "Anna" ? page : ben.page;
    await saving.bringToFront();
    await save(saving);
    const heights = await storedHeights(page);
    expect(heights[0]).toBe(FIRST);
    // Wer zuerst dran ist, entscheidet das Relay; die eigenen Seiten bleiben in ihrer Reihenfolge.
    expect(heights.filter((height) => FROM_ANNA.includes(height))).toEqual(FROM_ANNA.slice(0, each));
    expect(heights.filter((height) => FROM_BEN.includes(height))).toEqual(FROM_BEN.slice(0, each));
    expect(heights).toHaveLength(count);

    // Beide verlassen die Datei, damit niemand den alten Verlauf noch einmal abspielt.
    const url = page.url();
    for (const who of [page, ben.page]) await who.goto("about:blank");
    await reopen(page, url);
    await expectPages(page, count);
    expect([...errors, ...ben.errors].filter((line) => line.includes("[engine]"))).toEqual([]);
  });

test("a PDF appended without a connection follows after it", async ({ page }, testInfo) => {
  const connection = await cuttableConnection(page);
  await openFirst(page, testInfo);
  await connection.cut();
  await append(page, [await onePage(testInfo, 510)]);
  await connection.restore();
  await expectPages(page, 2);
  await save(page);
  expect(await storedHeights(page)).toEqual([FIRST, 510]);
});

test("a PDF that can no longer be appended is named", async ({ page, browser }, testInfo) => {
  const connection = await cuttableConnection(page);
  await openFirst(page, testInfo);
  const ben = await openAs(browser, page.url(), testInfo);
  await connection.cut();
  await append(page, [await onePage(testInfo, 510)]);
  // Ändert inzwischen jemand anderes das PDF, lässt das Relay Annas Engine nicht zurück.
  await append(ben.page, [await onePage(testInfo, 520)]);
  await expectPages(ben.page, 2);
  await save(ben.page);
  connection.allow();
  await expect(page.getByText("„510.pdf“ wurde nicht angehängt.")).toBeVisible({ timeout: 20_000 });
  expect(await storedHeights(ben.page)).toEqual([FIRST, 520]);
});

/** Länger wartet die Engine nicht auf die Antwort des Relays (common/docscoapi.js errorTimeOut). */
const ANSWER_LIMIT_MS = 10_000;

for (const isLost of [false, true])
  test(`a PDF is appended although the first answer about the lock ${isLost ? "is lost" : "comes late"}`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const answers: (() => void)[] = [];
    const net = { holds: true };
    await page.routeWebSocket(/\/api\/collab\//, (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => server.send(message));
      server.onMessage((message) => {
        const isAnswer = net.holds && String(message).includes('"getLock"');
        if (isAnswer) answers.push(() => socket.send(message));
        else socket.send(message);
      });
    });
    await openFirst(page, testInfo);
    await append(page, [await onePage(testInfo, 510)]);
    await expect.poll(() => answers.length).toBe(1);
    await page.waitForTimeout(ANSWER_LIMIT_MS + 500);
    net.holds = false;
    if (!isLost) for (const send of answers) send();
    await expectPages(page, 2);
    await save(page);
    expect(await storedHeights(page)).toEqual([FIRST, 510]);
  });
