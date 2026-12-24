import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFString } from "pdf-lib";
import {
  collectErrors,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";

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
const storedNotes = async (page: Page, fileId: string) => {
  const pdf = await PDFDocument.load(await storedDocx(page, fileId));
  const annots = pdf.getPage(0).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [];
  return annots
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) === PDFName.of("Text"))
    .map((dict) => (dict.lookup(PDFName.of("Contents")) as PDFString | undefined)?.decodeText());
};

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

    await cardAction(page, "Als erledigt markieren").click();
    await expect(card(page)).toHaveAttribute("data-resolved", "true");
    await save(page);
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
