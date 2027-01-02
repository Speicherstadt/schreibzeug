import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, type PDFHexString, PDFName, type PDFRef, PDFString } from "pdf-lib";
import { collectErrors, openDocument, openOwnFolder, storedDocx, upload } from "./app";
import { card } from "./comments-together";
import { clickMark } from "./pdf-page";
import { chooseMenu } from "./signed-pdf";

/** PDFs mit Anmerkungen aus anderen Programmen, für pdf-comment-author.spec.ts und pdf-new-file-comments.spec.ts. */

/** „Jörg Fremd“, wie viele Programme es schreiben: ein Zeichen je Byte (PDFDocEncoding). */
export const JOERG = PDFString.of("J\\366rg Fremd");
export const ANNA = "Anna Berger";

export const KINDS = {
  note: { Subtype: "Text", Rect: [190, 610, 210, 630], Name: "Comment", Contents: PDFString.of("") },
  highlight: {
    Subtype: "Highlight",
    Rect: [100, 600, 300, 640],
    QuadPoints: [100, 640, 300, 640, 100, 600, 300, 600],
    C: [1, 1, 0],
  },
  shape: { Subtype: "Square", Rect: [100, 600, 300, 640], C: [1, 0, 0], IC: [1, 1, 0] },
};
export const kinds = Object.keys(KINDS) as (keyof typeof KINDS)[];

export type Fields = Record<string, unknown>;

/** Ein leeres Blatt A4 mit diesen Anmerkungen; `replyTo` nennt die, auf die eine antwortet. */
export const pdfWithNotes = async (notes: { fields: Fields; replyTo?: number }[]) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const refs: PDFRef[] = [];
  for (const { fields, replyTo } of notes) {
    const parent = replyTo === undefined ? {} : { IRT: refs[replyTo] };
    refs.push(pdf.context.register(pdf.context.obj({ Type: "Annot", F: 4, ...fields, ...parent } as never)));
  }
  if (refs.length > 0) sheet.node.set(PDFName.of("Annots"), pdf.context.obj(refs));
  return pdf.save({ useObjectStreams: false });
};

export const openForeignPdf = async (page: Page, testInfo: TestInfo, pdf: Uint8Array) => {
  const path = testInfo.outputPath("fremd.pdf");
  await writeFile(path, pdf);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "fremd.pdf");
  await openDocument(page, "fremd.pdf", collectErrors(page));
};

export const comment = async (page: Page, text: string) => {
  await page.bringToFront();
  // Ginge der Klick daneben, entstünde still eine zweite Notiz statt eines Kommentars an dieser.
  await expect(() => clickMark(page, [200, 620])).toPass({ timeout: 60_000 });
  await page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Notiz", exact: true })
    .click();
  await page.getByLabel("Notiz zur Seite").fill(text);
  await page.keyboard.press("Control+Enter");
  await expect(card(page).filter({ hasText: text })).toBeVisible();
};

/** pdf-lib kennt die Kennung von UTF-8 nicht (ISO 32000-2, 7.9.2.2). */
export const decoded = (text: PDFString | PDFHexString) => {
  const bytes = Buffer.from(text.asBytes());
  return bytes.toString("latin1").startsWith("\xef\xbb\xbf") ? bytes.toString("utf8", 3) : text.decodeText();
};

/** Autor und Text jeder Anmerkung auf der ersten Seite. */
export const notesIn = async (bytes: Uint8Array) => {
  const pdf = await PDFDocument.load(bytes);
  const textIn = (dict: PDFDict, key: string) => {
    const text = dict.lookup(PDFName.of(key)) as PDFString | undefined;
    return text ? decoded(text) : "";
  };
  return (pdf.getPage(0).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [])
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) !== PDFName.of("Popup"))
    .map((dict) => [textIn(dict, "T"), textIn(dict, "Contents")]);
};

/** „Seiten → Als neues PDF speichern“ für die aktuelle Seite, einmal je Ordner (sonst gibt es den Namen schon). */
export const saveAsNewPdf = async (page: Page) => {
  const created = page.waitForResponse(
    (response) => response.request().method() === "POST" && /\/api\/files(\?|$)/.test(response.url()),
  );
  await chooseMenu(page, "Seiten", "Als neues PDF speichern");
  const { id } = (await (await created).json()) as { id: string };
  return storedDocx(page, id);
};
