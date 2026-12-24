import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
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

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

/** A second editor of the same account on another device (collaboration.spec.ts does the same). */
const openAs = async (browser: Browser, url: string, testInfo: TestInfo) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, credentialsFor(testInfo));
  const errors = collectErrors(page);
  await page.goto(url);
  await expectEditorReady(page, errors);
  return { page, errors };
};

const fieldPoint = async (page: Page, x: number, y: number) => {
  const box = await page.getByTestId("engine-frame").boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const scale = (box.width - 180 - 40 - 14) / 595;
  return { x: box.x + 200 + x * scale, y: box.y + 20 + (842 - y) * scale };
};

/**
 * Der bisher getippte Text eines Formularfelds und ob die Engine auf eine Sperre vom Relay wartet
 * (pdf/api.js getPDFDoc, pdf/src/document.js GetField, pdf/src/forms/text.js GetValue,
 * common/CollaborativeEditingBase.js Get_GlobalLock); nur für Tests.
 */
const fieldState = async (page: Page, name: string) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate((fieldName) => {
    const doc = (
      window as unknown as {
        Asc: {
          editor: {
            getPDFDoc(): {
              GetField(name: string): { GetValue(): string } | null;
              CollaborativeEditing: { Get_GlobalLock(): boolean };
            };
          };
        };
      }
    ).Asc.editor.getPDFDoc();
    return { text: doc.GetField(fieldName)?.GetValue(), waiting: doc.CollaborativeEditing.Get_GlobalLock() };
  }, name);
};

/**
 * Tippt Taste für Taste in das Formularfeld mit dem Fokus. Gemeinsam bearbeitet holt jede Taste die
 * Sperre des Felds vom Relay, und die Engine verwirft jede Taste, die vor der Antwort kommt
 * (word/Editor/CollaborativeEditing.js OnEnd_CheckLock, das pdf/src/CollaborativeEditing.js erbt;
 * docs/pdf.md „Together“); deshalb wartet die nächste Taste, bis die letzte im Feld steht und die
 * Antwort da ist. Es fragt oft nach statt zunehmend seltener, damit die Tasten so schnell folgen,
 * wie das Relay es zulässt.
 */
const typeIntoField = async (page: Page, name: string, text: string) => {
  for (const [index, key] of [...text].entries()) {
    await page.keyboard.type(key);
    await expect
      .poll(() => fieldState(page, name), { intervals: [20] })
      .toEqual({ text: text.slice(0, index + 1), waiting: false });
  }
};

const notesOf = (pdf: PDFDocument) =>
  (pdf.getPage(0).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [])
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) === PDFName.of("Text"))
    .map((dict) => (dict.lookup(PDFName.of("Contents")) as PDFString | undefined)?.decodeText());

test("a reply to a note leaves it open for everyone, until someone marks it as resolved", async ({
  page,
  browser,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await page.getByRole("link", { name: "formular.pdf", exact: true }).click();
  await expectEditorReady(page, errors);
  const ben = await openAs(browser, page.url(), testInfo);
  const comments = (who: Page) => who.getByRole("complementary");
  const note = (who: Page) => comments(who).getByRole("article");
  const count = (who: Page) => who.getByRole("button", { name: "Kommentare", exact: true });
  const noteAction = (who: Page, name: string) => note(who).getByRole("button", { name, exact: true });
  await count(ben.page).click();

  await page.bringToFront();
  await page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Notiz", exact: true })
    .click();
  await page.getByLabel("Notiz zur Seite").fill("Stimmt der Ort?");
  await comments(page).getByRole("button", { name: "Kommentieren", exact: true }).click();
  await expect(count(ben.page)).toHaveText("1");

  await note(page).getByRole("textbox").fill("Ich frage nach");
  await noteAction(page, "Antworten").click();
  await expect(note(ben.page)).toContainText("Ich frage nach");
  for (const who of [page, ben.page]) await expect(count(who)).toHaveText("1");

  // Auch für wen, der dazukommt: Das Relay spielt ihm den Verlauf noch einmal ab.
  await save(page);
  await ben.page.reload();
  await expectEditorReady(ben.page, ben.errors);
  await expect(count(ben.page)).toHaveText("1");
  await count(ben.page).click();
  await expect(note(ben.page)).toContainText("Ich frage nach");

  // Und wenn jemand die Antwort oder das Erledigen zurücknimmt.
  await page.bringToFront();
  await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
  await expect(note(ben.page)).not.toContainText("Ich frage nach");
  for (const who of [page, ben.page]) await expect(count(who)).toHaveText("1");
  await noteAction(page, "Als erledigt markieren").click();
  for (const who of [page, ben.page]) await expect(count(who)).toHaveText("");
  await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
  for (const who of [page, ben.page]) await expect(count(who)).toHaveText("1");

  await noteAction(ben.page, "Als erledigt markieren").click();
  for (const who of [page, ben.page]) await expect(count(who)).toHaveText("");
  await noteAction(ben.page, "Wieder öffnen").click();
  for (const who of [page, ben.page]) await expect(count(who)).toHaveText("1");
  expect([...errors, ...ben.errors].filter((line) => line.includes("[engine]"))).toEqual([]);
});

test("two people fill in and comment the same PDF and both changes are kept", async ({
  page,
  browser,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await page.getByRole("link", { name: "formular.pdf", exact: true }).click();
  await expectEditorReady(page, errors);
  const url = page.url();
  const fileId = url.split("/").at(-1) as string;
  const ben = await openAs(browser, url, testInfo);

  await page.bringToFront();
  const field = await fieldPoint(page, 240, 716);
  await page.mouse.click(field.x, field.y);
  await typeIntoField(page, "name", "Anna Berger");
  await page.mouse.click(field.x, field.y + 250);

  await ben.page.bringToFront();
  await ben.page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Notiz", exact: true })
    .click();
  await ben.page.getByLabel("Notiz zur Seite").fill("Ben war hier");
  await ben.page
    .getByRole("complementary")
    .getByRole("button", { name: "Kommentieren", exact: true })
    .click();

  // Anna sees Ben's note; a save by either holds both changes.
  await page.bringToFront();
  await expect(page.getByRole("button", { name: "Kommentare" })).toContainText("1", { timeout: 30_000 });
  await page.getByRole("button", { name: "Kommentare" }).click();
  await expect(page.getByRole("complementary").getByText("Ben war hier")).toBeVisible();
  await expect
    .poll(
      async () => {
        await save(page);
        const pdf = await PDFDocument.load(await storedDocx(page, fileId));
        return [pdf.getForm().getTextField("name").getText(), notesOf(pdf).join("|")];
      },
      { timeout: 30_000, intervals: [1_000] },
    )
    .toEqual(["Anna Berger", "Ben war hier"]);
  expect([...errors, ...ben.errors].filter((line) => line.includes("[engine]"))).toEqual([]);
});

test("a comment on a text box in an appended PDF is in everyone's list, also after undo and redo", async ({
  page,
  browser,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await page.getByRole("link", { name: "formular.pdf", exact: true }).click();
  await expectEditorReady(page, errors);
  const url = page.url();
  const button = (name: string) => page.getByRole("button", { name, exact: true }).first();
  const count = (who: Page) => who.getByRole("button", { name: "Kommentare", exact: true });

  // Ein neues Textfeld ist ausgewählt; die Notiz gehört dann zu ihm.
  const tools = page.getByRole("toolbar", { name: "PDF-Werkzeuge" });
  await tools.getByRole("button", { name: "Textfeld", exact: true }).click();
  await tools.getByRole("button", { name: "Notiz", exact: true }).click();
  await page.getByLabel("Notiz zur Seite").fill("Zum Textfeld");
  await page.getByRole("complementary").getByRole("button", { name: "Kommentieren", exact: true }).click();
  await expect(count(page)).toHaveText("1");
  await save(page);
  const commented = testInfo.outputPath("kommentiert.pdf");
  await writeFile(commented, await storedDocx(page, url.split("/").at(-1) as string));

  await page.getByTestId("append-pdf-input").setInputFiles(commented);
  await expect(page.getByTestId("pdf-position")).toHaveText(/von 4$/);
  await expect(count(page)).toHaveText("2");
  await button("Rückgängig").click();
  await expect(page.getByTestId("pdf-position")).toHaveText(/von 2$/);
  await expect(count(page)).toHaveText("1");
  await button("Wiederholen").click();
  await expect(page.getByTestId("pdf-position")).toHaveText(/von 4$/);
  await expect(count(page)).toHaveText("2");

  const ben = await openAs(browser, url, testInfo);
  await expect(ben.page.getByTestId("pdf-position")).toHaveText(/von 4$/);
  await expect(count(ben.page)).toHaveText("2");
  expect([...errors, ...ben.errors].filter((line) => line.includes("[engine]"))).toEqual([]);
});

/**
 * Ein PDF mit einer Notiz und einer Antwort darauf ohne Datum, wie andere Programme es schreiben (#344).
 * Die Engine bricht das Einlesen an der Antwort ab (pdf/src/document.js ReadAnnotReplyJSON).
 */
const withUndatedReply = async (): Promise<Uint8Array> => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const annotation = (text: string, answers = {}) =>
    pdf.context.register(
      pdf.context.obj({
        Type: "Annot",
        Subtype: "Text",
        Rect: [50, 780, 70, 800],
        Contents: PDFString.of(text),
        ...answers,
      }),
    );
  const note = annotation("Notiz");
  page.node.set(PDFName.of("Annots"), pdf.context.obj([note, annotation("Antwort", { IRT: note })]));
  return pdf.save({ useObjectStreams: false });
};

test("someone else's new note is in the list, also after appending a PDF with a reply without a date", async ({
  page,
  browser,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await page.getByRole("link", { name: "formular.pdf", exact: true }).click();
  await expectEditorReady(page, errors);
  const ben = await openAs(browser, page.url(), testInfo);
  const writeNote = async (who: Page, text: string) => {
    const tools = who.getByRole("toolbar", { name: "PDF-Werkzeuge" });
    await tools.getByRole("button", { name: "Notiz", exact: true }).click();
    await who.getByLabel("Notiz zur Seite").fill(text);
    await who.getByRole("complementary").getByRole("button", { name: "Kommentieren", exact: true }).click();
  };

  const undated = testInfo.outputPath("ohne-datum.pdf");
  await writeFile(undated, await withUndatedReply());
  await page.getByTestId("append-pdf-input").setInputFiles(undated);
  await expect(page.getByTestId("pdf-position")).toHaveText(/von 3$/);
  // Erst nach Annas nächster Änderung überträgt die Engine wieder: Der Abbruch hat sie aufgehalten.
  await writeNote(page, "Von Anna");
  await expect(ben.page.getByTestId("pdf-position")).toHaveText(/von 3$/);
  await writeNote(ben.page, "Von Ben");
  await expect(ben.page.getByRole("article").getByText("Von Ben")).toBeVisible();
  await expect(page.getByRole("article").getByText("Von Ben")).toBeVisible();
});
