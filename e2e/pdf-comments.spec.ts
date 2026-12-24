import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFString } from "pdf-lib";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  openOwnFolder,
  save,
  signIn,
  storedDocx,
  upload,
} from "./app";
import { pagePoint } from "./pdf-page";

/**
 * Kommentare in einem PDF, während jemand in ein Feld schreibt (#343). Solange es offen ist, führt die
 * Engine einen eigenen Verlauf, den die anderen nicht bekommen (pdf/src/document.js LocalHistory).
 */

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

type Pdf = {
  activeForm: { GetFullName(): string } | null;
  mouseDownAnnot: { IsInTextBox?(): boolean } | null;
  GetField(name: string): { GetValue(): string };
  CollaborativeEditing: { Get_GlobalLock(): boolean };
};

/** Welches Feld offen ist, was in „name“ steht und ob die Engine auf das Relay wartet; nur für Tests. */
const fieldState = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    const { editor } = (window as unknown as { Asc: { editor: { getPDFDoc(): Pdf } } }).Asc;
    const doc = editor.getPDFDoc();
    const open = doc.activeForm?.GetFullName() ?? (doc.mouseDownAnnot?.IsInTextBox?.() ? "text box" : null);
    return {
      open,
      name: doc.GetField("name").GetValue(),
      waiting: doc.CollaborativeEditing.Get_GlobalLock(),
    };
  });
};

/** Klickt auf einen Punkt der ersten Seite (pdf-page.ts). */
const clickPage = async (page: Page, x: number, y: number) => {
  const point = await pagePoint(page, x, y);
  await page.mouse.click(point.x, point.y);
};

/** Klickt, bis das Feld offen ist: Einen Klick, während sie zeichnet, kann die Engine verlieren (#291). */
const openNameField = (page: Page) =>
  expect(async () => {
    await clickPage(page, 240, 716);
    expect((await fieldState(page)).open).toBe("name");
  }).toPass();

/** Tippt in „name“; jede Taste wartet auf die Sperre vom Relay (pdf-together.spec.ts typeIntoField). */
const typeIntoName = async (page: Page, before: string, text: string) => {
  for (const [index, key] of [...text].entries()) {
    await page.keyboard.type(key);
    await expect
      .poll(() => fieldState(page), { intervals: [20] })
      .toMatchObject({ name: before + text.slice(0, index + 1), waiting: false });
  }
};

const tool = (page: Page, name: string) =>
  page.getByRole("toolbar", { name: "PDF-Werkzeuge" }).getByRole("button", { name, exact: true });
const comments = (page: Page) => page.getByRole("complementary");
const card = (page: Page) => comments(page).getByRole("article");
const cardAction = (page: Page, name: string) => card(page).getByRole("button", { name, exact: true });
const count = (page: Page) => page.getByRole("button", { name: "Kommentare", exact: true });
const history = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).first();

const addNote = async (page: Page, text: string) => {
  await tool(page, "Notiz").click();
  await page.getByLabel("Notiz zur Seite").fill(text);
  await comments(page).getByRole("button", { name: "Kommentieren", exact: true }).click();
};

/** Anna und Ben (dasselbe Konto auf einem zweiten Gerät) im selben PDF, bei Ben sind die Kommentare offen. */
const openTogether = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await page.getByRole("link", { name: "formular.pdf", exact: true }).click();
  await expectEditorReady(page, errors);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ben = await context.newPage();
  await signIn(ben, credentialsFor(testInfo));
  const benErrors = collectErrors(ben);
  await ben.goto(page.url());
  await expectEditorReady(ben, benErrors);
  await count(ben).click();
  await page.bringToFront();
  const engineErrors = () => [...errors, ...benErrors].filter((line) => line.includes("[engine]"));
  return { ben, engineErrors, fileId: page.url().split("/").at(-1) as string };
};

/** Die Kommentare in der gespeicherten Datei. */
const storedNotes = async (page: Page, fileId: string) => {
  const pdf = await PDFDocument.load(await storedDocx(page, fileId));
  const annots = pdf.getPage(0).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [];
  return annots
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) === PDFName.of("Text"))
    .map((dict) => (dict.lookup(PDFName.of("Contents")) as PDFString | undefined)?.decodeText());
};

test("replying, resolving and deleting reach the others while a form field is open, and its text stays", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, engineErrors, fileId } = await openTogether(page, browser, testInfo);
  await addNote(page, "Stimmt der Ort?");
  await expect(count(ben)).toHaveText("1");
  await openNameField(page);
  await typeIntoName(page, "", "An");

  await card(page).getByRole("textbox").fill("Ich frage nach");
  await cardAction(page, "Antworten").click();
  await expect(card(ben)).toContainText("Ich frage nach");
  await cardAction(page, "Als erledigt markieren").click();
  await expect(cardAction(ben, "Wieder öffnen")).toBeVisible();
  await cardAction(page, "Kommentar löschen").click();
  await expect(card(ben)).toHaveCount(0);

  // Das Feld ist noch offen, das Angefangene steht darin und geht weiter.
  expect(await fieldState(page)).toMatchObject({ open: "name", name: "An" });
  await clickPage(page, 240, 716);
  await page.keyboard.press("End");
  await typeIntoName(page, "An", "na");
  await save(page);
  const form = (await PDFDocument.load(await storedDocx(page, fileId))).getForm();
  expect(form.getTextField("name").getText()).toBe("Anna");
  expect(await storedNotes(page, fileId)).toEqual([]);
  expect(engineErrors()).toEqual([]);
});

test("changing the comment of an open text box reaches the others, deleting it also their next save", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, engineErrors, fileId } = await openTogether(page, browser, testInfo);
  // Ein neues Textfeld ist gleich offen; die Notiz gehört dann zu ihm.
  await tool(page, "Textfeld").click();
  await addNote(page, "Am Textfeld");
  await expect(count(ben)).toHaveText("1");
  expect((await fieldState(page)).open).toBe("text box");
  await card(page).getByRole("textbox").fill("Ich frage nach");
  await cardAction(page, "Antworten").click();
  await expect(card(ben)).toContainText("Ich frage nach");
  await cardAction(page, "Als erledigt markieren").click();
  await expect(cardAction(ben, "Wieder öffnen")).toBeVisible();
  expect((await fieldState(page)).open).toBe("text box");
  await cardAction(page, "Kommentar löschen").click();
  await expect(card(ben)).toHaveCount(0);
  await save(ben);
  expect(await storedNotes(page, fileId)).toEqual([]);
  expect(engineErrors()).toEqual([]);
});

test("undo takes back a deleted comment for everyone, after what was typed into the open field", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, engineErrors, fileId } = await openTogether(page, browser, testInfo);
  await addNote(page, "Stimmt der Ort?");
  await expect(count(ben)).toHaveText("1");
  await openNameField(page);
  await typeIntoName(page, "", "A");
  await cardAction(page, "Kommentar löschen").click();
  await expect(card(ben)).toHaveCount(0);

  await history(page, "Rückgängig").click();
  await expect.poll(async () => (await fieldState(page)).name).toBe("");
  await expect(card(page)).toHaveCount(0);
  await history(page, "Rückgängig").click();
  await expect(card(page)).toContainText("Stimmt der Ort?");
  await expect(card(ben)).toContainText("Stimmt der Ort?");

  // Danach geht es im Feld weiter, und beides steht in der Datei.
  await openNameField(page);
  await typeIntoName(page, "", "Anna");
  await save(page);
  const form = (await PDFDocument.load(await storedDocx(page, fileId))).getForm();
  expect(form.getTextField("name").getText()).toBe("Anna");
  expect(await storedNotes(page, fileId)).toEqual(["Stimmt der Ort?"]);
  expect(engineErrors()).toEqual([]);
});

test("undo takes back the value of a field that is open again, and the field goes on taking text", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, engineErrors, fileId } = await openTogether(page, browser, testInfo);
  await openNameField(page);
  await typeIntoName(page, "", "Anna");
  await expect(async () => {
    await clickPage(page, 300, 610);
    expect((await fieldState(page)).open).toBeNull();
  }).toPass();
  await expect.poll(async () => (await fieldState(ben)).name).toBe("Anna");
  await openNameField(page);

  await history(page, "Rückgängig").click();
  for (const who of [page, ben]) await expect.poll(async () => (await fieldState(who)).name).toBe("");
  await openNameField(page);
  await typeIntoName(page, "", "Berta");
  await save(page);
  const form = (await PDFDocument.load(await storedDocx(page, fileId))).getForm();
  expect(form.getTextField("name").getText()).toBe("Berta");
  expect(engineErrors()).toEqual([]);
});

test("undoing what was typed into the open field leaves the reply someone else wrote meanwhile", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, engineErrors, fileId } = await openTogether(page, browser, testInfo);
  await addNote(page, "Stimmt der Ort?");
  await expect(count(ben)).toHaveText("1");
  await openNameField(page);
  await typeIntoName(page, "", "A");
  await card(ben).getByRole("textbox").fill("Ja, stimmt");
  await cardAction(ben, "Antworten").click();
  await expect(card(page)).toContainText("Ja, stimmt");

  await history(page, "Rückgängig").click();
  await expect.poll(async () => (await fieldState(page)).name).toBe("");
  await expect(card(page)).toContainText("Ja, stimmt");
  await save(page);
  expect(await storedNotes(page, fileId)).toContain("Ja, stimmt");
  expect(engineErrors()).toEqual([]);
});
