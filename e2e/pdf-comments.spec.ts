import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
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
import { test } from "./test";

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

/**
 * Klickt auf einen Punkt der ersten Seite (pdf-page.ts), die Maus kommt von daneben: Zwei Klicks an
 * derselben Stelle binnen 500 ms sind für die Engine sonst ein Doppelklick (common/Drawings/WorkEvents.js).
 * Der markiert das ganze Feld, und die nächste Taste ersetzt, was darin steht.
 */
const clickPage = async (page: Page, x: number, y: number) => {
  const point = await pagePoint(page, x, y);
  await page.mouse.move(point.x, point.y + 20);
  await page.mouse.click(point.x, point.y);
};

/** Klickt, bis das Feld offen ist: Einen Klick, während sie zeichnet, kann die Engine verlieren (#291). */
const openNameField = (page: Page) =>
  expect(async () => {
    await clickPage(page, 240, 716);
    expect((await fieldState(page)).open).toBe("name");
  }).toPass();

/** Verlässt das offene Feld mit einem Klick daneben. */
const leaveField = (page: Page) =>
  expect(async () => {
    await clickPage(page, 300, 610);
    expect((await fieldState(page)).open).toBeNull();
  }).toPass();

/** Tippt in „name“; jede Taste wartet, bis die letzte im Feld steht (pdf-page.ts typeIntoField). */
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
  await leaveField(page);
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

test("undo goes on after someone joins, with a field still open", async ({ page, browser }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await page.getByRole("link", { name: "formular.pdf", exact: true }).click();
  await expectEditorReady(page, errors);
  const fileId = page.url().split("/").at(-1) as string;
  await openNameField(page);
  await typeIntoName(page, "", "Anna");
  await leaveField(page);
  // Im Tempo einer Person: Die Engine sendet dazwischen, auch solange niemand sonst da ist.
  await page.waitForTimeout(1_000);
  await addNote(page, "Stimmt der Ort?");
  await page.waitForTimeout(1_000);
  await openNameField(page);
  await page.keyboard.press("End");
  await page.waitForTimeout(1_000);
  await cardAction(page, "Kommentar löschen").click();
  await expect(card(page)).toHaveCount(0);
  await history(page, "Rückgängig").click();
  await expect(card(page)).toHaveCount(1);
  expect((await fieldState(page)).open).toBe("name");

  const ben = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await signIn(ben, credentialsFor(testInfo));
  const benErrors = collectErrors(ben);
  await ben.goto(page.url());
  await expectEditorReady(ben, benErrors);
  await page.waitForTimeout(1_000);
  await page.bringToFront();
  // Zurück: die Notiz, dann der Wert des Felds.
  await expect(async () => {
    if (await history(page, "Rückgängig").isEnabled())
      await history(page, "Rückgängig").click({ timeout: 500 });
    expect((await fieldState(ben)).name).toBe("");
  }).toPass({ intervals: [1_000], timeout: 15_000 });
  await page.waitForTimeout(3_000);
  expect(await fieldState(page)).toEqual({ open: null, name: "", waiting: false });
  await openNameField(page);
  await typeIntoName(page, "", "Berta");
  await save(page);
  const form = (await PDFDocument.load(await storedDocx(page, fileId))).getForm();
  expect(form.getTextField("name").getText()).toBe("Berta");
  expect([...errors, ...benErrors].filter((line) => line.includes("[engine]"))).toEqual([]);
});

test("a refused deletion leaves what was typed into the open field", async ({ page, browser }, testInfo) => {
  // Annas Nachrichten vom Relay lassen sich anhalten: So löscht Ben die Notiz, bevor sie davon hört.
  const held: Array<() => void> = [];
  const line = { slow: false };
  await page.routeWebSocket(/.*/, (socket) => {
    const relay = socket.connectToServer();
    relay.onMessage((message) => {
      if (line.slow) held.push(() => socket.send(message));
      else socket.send(message);
    });
  });
  const { ben } = await openTogether(page, browser, testInfo);
  await addNote(page, "Stimmt der Ort?");
  await expect(card(ben)).toHaveCount(1);
  await openNameField(page);
  await typeIntoName(page, "", "Ann");
  await page.waitForTimeout(1_000);
  line.slow = true;
  await cardAction(ben, "Kommentar löschen").click();
  await cardAction(page, "Kommentar löschen").click();
  await page.waitForTimeout(300);
  line.slow = false;
  for (const deliver of held.splice(0)) deliver();
  await expect(card(page)).toHaveCount(0);
  await page.waitForTimeout(1_000);
  expect(await fieldState(page)).toMatchObject({ open: "name", name: "Ann", waiting: false });
});

// Was die andere Person ins offene Feld schreibt, gilt, sobald das Getippte zurückgenommen ist: ein anderer
// Text und einer, der so lang ist wie das Getippte, sodass nach dem „Rückgängig“ nichts Auffälliges im Feld
// steht.
for (const [anna, bens] of [
  ["An", "Ben"],
  ["a", "B"],
] as const)
  test(`undo behind the open field with “${anna}” keeps the other one's “${bens}” in it`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben, engineErrors, fileId } = await openTogether(page, browser, testInfo);
    await addNote(page, "Stimmt der Ort?");
    await expect(card(ben)).toHaveCount(1);
    await openNameField(page);
    await typeIntoName(page, "", anna);
    await page.waitForTimeout(1_000);
    await ben.bringToFront();
    await openNameField(ben);
    await typeIntoName(ben, "", bens);
    await leaveField(ben);
    // Bens Text ist da, Anna sieht aber noch, was sie tippt (packages/editor-core/src/pdf-typed.ts).
    await save(ben);
    expect((await fieldState(page)).name).toBe(anna);
    await page.bringToFront();
    // Zurück: das Getippte, dann die Notiz. Nach jedem Schritt antwortet erst das Relay.
    for (let step = 0; step < 4 && (await card(page).count()) > 0; step++) {
      await history(page, "Rückgängig").click();
      await expect.poll(async () => (await fieldState(page)).waiting).toBe(false);
    }
    for (const who of [page, ben]) await expect(card(who)).toHaveCount(0);
    await expect.poll(() => fieldState(page)).toEqual({ open: null, name: bens, waiting: false });
    expect((await fieldState(ben)).name).toBe(bens);
    await save(page);
    const form = (await PDFDocument.load(await storedDocx(page, fileId))).getForm();
    expect(form.getTextField("name").getText()).toBe(bens);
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

test("a note refused while a field is open stays in its text field, and what was typed into the PDF too", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, engineErrors } = await openTogether(page, browser, testInfo);
  await openNameField(page);
  await typeIntoName(page, "", "Erika");
  // Wie bei unterbrochener Verbindung (common/CollaborativeEditingBase.js).
  const hold = (isHeld: boolean) =>
    page
      .getByTestId("engine-frame")
      .contentFrame()
      .locator("body")
      .evaluate((_, on) => {
        const { AscCommon } = window as unknown as {
          AscCommon: { CollaborativeEditing: { Set_GlobalLock(on: boolean): void } };
        };
        AscCommon.CollaborativeEditing.Set_GlobalLock(on);
      }, isHeld);

  await hold(true);
  await addNote(page, "Stimmt das?");
  await expect(page.getByRole("alert")).toContainText("nicht angelegt");
  await expect(page.getByLabel("Notiz zur Seite")).toHaveValue("Stimmt das?");
  await expect(card(page)).toHaveCount(0);

  await hold(false);
  await comments(page).getByRole("button", { name: "Kommentieren", exact: true }).click();
  await expect(card(page)).toHaveCount(1);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(card(ben)).toHaveCount(1);
  await expect(card(ben)).toContainText("Stimmt das?");
  expect((await fieldState(page)).name).toBe("Erika");
  expect(engineErrors()).toEqual([]);
});
