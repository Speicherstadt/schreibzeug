import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFString } from "pdf-lib";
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
import { pagePoint } from "./pdf-page";
import { test } from "./test";

/** Antworten und „Erledigt“ in einem PDF, so wie sie in der Datei stehen und wieder geöffnet werden (#405). */

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

const tool = (page: Page, name: string) =>
  page.getByRole("toolbar", { name: "PDF-Werkzeuge" }).getByRole("button", { name, exact: true });
const comments = (page: Page) => page.getByRole("complementary");
const card = (page: Page) => comments(page).getByRole("article");
const cardAction = (page: Page, name: string) => card(page).getByRole("button", { name, exact: true });

/** Notiz und Antworten, wie die Karte sie zeigt, ohne ihr „Erledigt“. */
const cardTexts = (page: Page) =>
  card(page)
    .locator("p")
    .filter({ hasNotText: /^Erledigt$/ });

/** formular.pdf mit der Notiz „Frage“, oder mit einem Textfeld, an dem sie hängt, und Antworten darauf. */
const askAndAnswer = async (
  page: Page,
  testInfo: TestInfo,
  on: "page" | "text box",
  answers = ["Antwort 1", "Antwort 2"],
) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  if (on === "text box") await tool(page, "Textfeld").click();
  await tool(page, "Notiz").click();
  await page.getByLabel("Notiz zur Seite").fill("Frage");
  await comments(page).getByRole("button", { name: "Kommentieren", exact: true }).click();
  for (const answer of answers) {
    await card(page).getByRole("textbox").fill(answer);
    await cardAction(page, "Antworten").click();
    await expect(card(page).getByText(answer, { exact: true })).toBeVisible();
  }
  return { errors, fileId: openFileId(page) };
};

/** Die Notizen und Antworten in der gespeicherten Datei, in ihrer Reihenfolge. */
const storedEntries = async (page: Page, fileId: string) => {
  const pdf = await PDFDocument.load(await storedDocx(page, fileId));
  const annots = pdf.getPage(0).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [];
  return annots
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) === PDFName.of("Text"));
};
const storedNotes = async (page: Page, fileId: string) =>
  (await storedEntries(page, fileId)).map((dict) =>
    (dict.lookup(PDFName.of("Contents")) as PDFString | undefined)?.decodeText(),
  );
/** Der Stand der ersten Notiz oder Antwort in der Datei; ISO 32000-1, 12.5.6.3. */
const storedState = async (page: Page, fileId: string) => {
  const state = (await storedEntries(page, fileId))[0]?.lookup(PDFName.of("State"));
  return state === undefined ? undefined : (state as PDFString).decodeText();
};

/** Wo die Notizen und Antworten in der Datei stehen, in ihrer Reihenfolge. */
const storedPlaces = async (page: Page, fileId: string) =>
  (await storedEntries(page, fileId)).map((dict) => dict.lookup(PDFName.of("Rect"), PDFArray).toString());

const reopen = async (page: Page, errors: string[]) => {
  const url = page.url();
  await page.goto("/");
  await page.goto(url);
  await expectEditorReady(page, errors);
  await page.getByRole("button", { name: "Kommentare", exact: true }).click();
  await expect(card(page)).toHaveCount(1);
};

const THREAD = ["Frage", "Antwort 1", "Antwort 2"];

for (const on of ["page", "text box"] as const)
  test(`answers to a note on a ${on} stay in order and unrepeated, and it stays resolved`, async ({
    page,
  }, testInfo) => {
    const { errors, fileId } = await askAndAnswer(page, testInfo, on);
    await save(page);
    expect(await storedNotes(page, fileId)).toEqual(THREAD);
    // Nie erledigt, also auch kein Stand, egal wie oft geantwortet wurde.
    expect(await storedState(page, fileId)).toBeUndefined();

    await cardAction(page, "Als erledigt markieren").click();
    await expect(card(page)).toHaveAttribute("data-resolved", "true");
    await save(page);
    expect(await storedState(page, fileId)).toBe("Accepted");
    await reopen(page, errors);
    await expect(card(page)).toHaveAttribute("data-resolved", "true");
    await expect(cardTexts(page)).toHaveText(THREAD);

    // Auch in der wieder geöffneten Datei: noch eine Antwort, und die Notiz ist wieder offen.
    await cardAction(page, "Wieder öffnen").click();
    await card(page).getByRole("textbox").fill("Antwort 3");
    await cardAction(page, "Antworten").click();
    await expect(card(page).getByText("Antwort 3", { exact: true })).toBeVisible();
    await save(page);
    expect(await storedNotes(page, fileId)).toEqual([...THREAD, "Antwort 3"]);
    expect(await storedState(page, fileId)).toBe("None");
    await reopen(page, errors);
    await expect(card(page)).toHaveAttribute("data-resolved", "false");
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });

test("a note without answers keeps its text once, however often it is resolved and reopened", async ({
  page,
}, testInfo) => {
  const { errors, fileId } = await askAndAnswer(page, testInfo, "page", []);
  for (const [name, resolved] of [
    ["Als erledigt markieren", "true"],
    ["Wieder öffnen", "false"],
    ["Als erledigt markieren", "true"],
  ] as const) {
    await cardAction(page, name).click();
    await expect(card(page)).toHaveAttribute("data-resolved", resolved);
    await save(page);
    expect(await storedNotes(page, fileId)).toEqual(["Frage"]);
  }
  await reopen(page, errors);
  await expect(card(page)).toHaveAttribute("data-resolved", "true");
  await expect(cardTexts(page)).toHaveText(["Frage"]);
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});

for (const on of ["page", "text box"] as const)
  test(`answers on a ${on} keep their place in the file when the reopened comment is resolved`, async ({
    page,
  }, testInfo) => {
    const { errors, fileId } = await askAndAnswer(page, testInfo, on);
    await save(page);
    const places = await storedPlaces(page, fileId);
    expect(places).toHaveLength(THREAD.length);
    await reopen(page, errors);
    await cardAction(page, "Als erledigt markieren").click();
    await expect(card(page)).toHaveAttribute("data-resolved", "true");
    await save(page);
    expect(await storedNotes(page, fileId)).toEqual(THREAD);
    expect(await storedPlaces(page, fileId)).toEqual(places);
  });

/** Zeichnet ein Rechteck und wählt danach wieder „Auswählen“. */
const drawRectangle = async (page: Page) => {
  const [from, to] = [await pagePoint(page, 200, 500), await pagePoint(page, 330, 440)];
  await tool(page, "Rechteck").click();
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await tool(page, "Auswählen").click();
};

const answer = async (from: Page, text: string, others: Page) => {
  await from.bringToFront();
  await card(from).getByRole("textbox").fill(text);
  await cardAction(from, "Antworten").click();
  for (const who of [from, others]) await expect(cardTexts(who).last()).toHaveText(text);
};

for (const { on, add, turns, stored } of [
  {
    on: "text box",
    add: (page: Page) => tool(page, "Textfeld").click(),
    turns: ["A1", "A2", "A3"],
    stored: ["Frage", "A1", "A2", "A3"],
  },
  // An einer Form steht „Frage“ in ihr selbst, nicht als eigene Notiz.
  {
    on: "rectangle",
    add: drawRectangle,
    turns: ["A1", "B1", "A2", "B2"],
    stored: ["A1", "B1", "A2", "B2"],
  },
])
  test(`answers of two people on a ${on} are all in the file, in order, whoever saves it`, async ({
    page,
    browser,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, formular, "formular.pdf");
    await openDocument(page, "formular.pdf", errors);
    const fileId = openFileId(page);
    const ben = await openAs(browser, page.url(), testInfo);
    await ben.page.getByRole("button", { name: "Kommentare", exact: true }).click();

    await page.bringToFront();
    await add(page);
    await tool(page, "Notiz").click();
    await page.getByLabel("Notiz zur Seite").fill("Frage");
    await comments(page).getByRole("button", { name: "Kommentieren", exact: true }).click();
    // Ein Klick daneben schließt das Textfeld; solange es offen ist, geht nichts an die anderen.
    const beside = await pagePoint(page, 300, 300);
    await page.mouse.click(beside.x, beside.y);
    await expect(cardTexts(ben.page)).toHaveText(["Frage"]);
    // „A“ antwortet Anna, „B“ Ben.
    for (const text of turns) {
      const [from, others] = text.startsWith("A") ? [page, ben.page] : [ben.page, page];
      await answer(from, text, others);
    }

    await page.bringToFront();
    await save(page);
    expect(await storedNotes(page, fileId)).toEqual(stored);
    await answer(page, "Zuletzt", ben.page);
    await page.goto("/");
    await ben.page.bringToFront();
    await save(ben.page);
    expect(await storedNotes(ben.page, fileId)).toEqual([...stored, "Zuletzt"]);
    expect([...errors, ...ben.errors].filter((line) => line.includes("[engine]"))).toEqual([]);
  });
