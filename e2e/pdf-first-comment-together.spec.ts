import { writeFile } from "node:fs/promises";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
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
import { canUndo, card, send, slowLine, texts, write } from "./comments-together";
import { pagePoint } from "./pdf-page";
import { test } from "./test";

/** Zwei Personen kommentieren im selben Moment zum ersten Mal dieselbe Form (#635). */

const tool = (page: Page, name: string) =>
  page.getByRole("toolbar", { name: "PDF-Werkzeuge" }).getByRole("button", { name, exact: true });

type Shape = {
  name: string;
  /** Die Form in der Datei. */
  fields: Record<string, unknown>;
  /** Wo ein Klick sie auswählt. */
  at: [x: number, y: number];
};

const RECTANGLE: Shape = {
  name: "a rectangle",
  fields: { Subtype: "Square", Rect: [72, 700, 240, 760], C: [1, 0, 0], BS: { W: 4 } },
  at: [74, 730],
};
const BOX_TEXT = "Im Textfeld";
const SHAPES: Shape[] = [
  RECTANGLE,
  {
    name: "a highlight",
    fields: {
      Subtype: "Highlight",
      Rect: [72, 700, 240, 720],
      QuadPoints: [72, 720, 240, 720, 72, 700, 240, 700],
      C: [1, 1, 0],
    },
    at: [150, 710],
  },
  {
    name: "a text box",
    // Der Text steht auf der Seite; der Kommentar ist eine eigene Anmerkung.
    fields: {
      Subtype: "FreeText",
      Rect: [72, 700, 240, 760],
      Contents: PDFString.of(BOX_TEXT),
      DA: PDFString.of("/Helv 12 Tf 0 g"),
    },
    at: [73, 730],
  },
];

/** Öffnet ein PDF mit dieser Form. */
const openWith = async (page: Page, testInfo: TestInfo, shape: Shape) => {
  const pdf = await PDFDocument.create();
  const fields = { Type: "Annot", F: 4, ...shape.fields };
  pdf.addPage([595, 842]).node.addAnnot(pdf.context.register(pdf.context.obj(fields as never)));
  const path = testInfo.outputPath("form.pdf");
  await writeFile(path, await pdf.save());
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "form.pdf");
  await openDocument(page, "form.pdf", errors);
  return errors;
};

/** Öffnet für beide ein PDF mit dieser Form und die Kommentarspalte; Annas Leitung lässt sich anhalten. */
const openTogether = async (anna: Page, browser: Browser, testInfo: TestInfo, shape: Shape) => {
  const line = await slowLine(anna);
  const errors = await openWith(anna, testInfo, shape);
  const { page: ben, errors: bensErrors } = await openAs(browser, anna.url(), testInfo);

  /** Beide sehen genau das, und es steht in der Datei, egal wer speichert, auch nach dem Öffnen. */
  const expectForAll = async (thread: string[]) => {
    for (const page of [anna, ben]) await expect(texts(page)).toHaveText(thread);
    for (const page of [anna, ben]) {
      await page.bringToFront();
      await canUndo(page);
      await save(page);
      expect((await stored(page)).toSorted()).toEqual(thread.toSorted());
    }
    const url = anna.url();
    for (const page of [anna, ben]) await page.goto("/");
    await anna.goto(url);
    await expectEditorReady(anna, errors);
    await anna.getByRole("button", { name: "Kommentare", exact: true }).click();
    await expect(texts(anna)).toHaveText(thread);
    expect([...errors, ...bensErrors].filter((entry) => entry.includes("[engine]"))).toEqual([]);
  };
  return { ben, line, expectForAll };
};

/** Die Texte aller Anmerkungen in der gespeicherten Datei. */
const stored = async (page: Page) => {
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  return pdf
    .getPage(0)
    .node.lookup(PDFName.of("Annots"), PDFArray)
    .asArray()
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) !== PDFName.of("Popup"))
    .map((dict) => (dict.lookup(PDFName.of("Contents")) as PDFString | undefined)?.decodeText() ?? "")
    .filter((text) => text && text !== BOX_TEXT);
};

/** Wählt die Form aus und schreibt den Kommentar, ohne ihn abzuschicken. */
const begin = async (page: Page, { at }: Shape, text: string) => {
  await page.bringToFront();
  const point = await pagePoint(page, ...at);
  await page.mouse.move(point.x, point.y + 30);
  await page.mouse.click(point.x, point.y);
  await tool(page, "Notiz").click();
  await page.getByLabel("Notiz zur Seite").fill(text);
};
const comment = (page: Page) => page.getByRole("button", { name: "Kommentieren", exact: true }).click();
const undo = async (page: Page) => {
  await page.bringToFront();
  await canUndo(page);
  await page.getByRole("button", { name: "Rückgängig" }).click();
};

/** Annas Kommentar hängt noch in der Leitung, während Bens schon beim Relay ist. */
const crossing = async (anna: Page, browser: Browser, testInfo: TestInfo, shape: Shape) => {
  const together = await openTogether(anna, browser, testInfo, shape);
  const { ben, line } = together;
  await begin(anna, shape, "Von Anna");
  await begin(ben, shape, "Von Ben");
  await canUndo(anna);
  line.hold();
  await comment(anna);
  await expect(texts(anna)).toHaveText(["Von Anna"]);
  await comment(ben);
  await expect(texts(ben)).toHaveText(["Von Ben"]);
  await line.othersFirst();
  return together;
};

for (const shape of SHAPES) {
  test(`first comments on ${shape.name} at the same moment both stay`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    const { ben, expectForAll } = await openTogether(anna, browser, testInfo, shape);
    await begin(anna, shape, "Von Anna");
    await begin(ben, shape, "Von Ben");
    await Promise.all([comment(anna), comment(ben)]);
    for (const page of [anna, ben]) await expect(texts(page)).toHaveCount(2);
    const thread = await texts(anna).allTextContents();
    expect(thread.toSorted()).toEqual(["Von Anna", "Von Ben"]);
    await expectForAll(thread);
  });

  test(`a first comment on ${shape.name} sent late becomes an answer to the other one`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    const { line, expectForAll } = await crossing(anna, browser, testInfo, shape);
    line.release();
    await expectForAll(["Von Ben", "Von Anna"]);
  });
}

test("undoing one of two first comments leaves the other", async ({ page: anna, browser }, testInfo) => {
  const { ben, line, expectForAll } = await crossing(anna, browser, testInfo, RECTANGLE);
  line.release();
  for (const page of [anna, ben]) await expect(texts(page)).toHaveText(["Von Ben", "Von Anna"]);
  await undo(ben);
  await expectForAll(["Von Anna"]);
});

test("deleting a first comment while someone else writes one takes only that one", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben, line, expectForAll } = await crossing(anna, browser, testInfo, RECTANGLE);
  await card(ben).getByRole("button", { name: "Kommentar löschen" }).click();
  await expect(texts(ben)).toHaveCount(0);
  line.release();
  for (const page of [anna, ben]) await expect(texts(page)).toHaveText(["Von Anna"]);
  await undo(ben);
  await expectForAll(["Von Anna", "Von Ben"]);
});

test("a first comment undone before it was sent stays away", async ({ page: anna, browser }, testInfo) => {
  const { line, expectForAll } = await crossing(anna, browser, testInfo, RECTANGLE);
  await anna.getByRole("button", { name: "Rückgängig" }).click();
  await expect(texts(anna)).toHaveCount(0);
  line.release();
  await expectForAll(["Von Ben"]);
});

test("answers to one of two first comments stay with both", async ({ page: anna, browser }, testInfo) => {
  const { ben, line, expectForAll } = await crossing(anna, browser, testInfo, RECTANGLE);
  await write(anna, "Anna dazu");
  await send(anna);
  await write(ben, "Ben dazu");
  await send(ben);
  await expect(texts(ben)).toHaveText(["Von Ben", "Ben dazu"]);
  line.release();
  await expectForAll(["Von Ben", "Ben dazu", "Von Anna", "Anna dazu"]);
});

test("someone who joins later sees both first comments, and the undo of one", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben, line, expectForAll } = await crossing(anna, browser, testInfo, RECTANGLE);
  line.release();
  await expect(texts(anna)).toHaveText(["Von Ben", "Von Anna"]);
  const { page: cara, errors } = await openAs(browser, anna.url(), testInfo);
  await cara.getByRole("button", { name: "Kommentare", exact: true }).click();
  await expect(texts(cara)).toHaveText(["Von Ben", "Von Anna"]);
  await undo(ben);
  for (const page of [anna, ben, cara]) await expect(texts(page)).toHaveText(["Von Anna"]);
  await undo(anna);
  for (const page of [anna, ben, cara]) await expect(texts(page)).toHaveCount(0);
  await cara.goto("/");
  expect(errors.filter((entry) => entry.includes("[engine]"))).toEqual([]);
  await begin(ben, RECTANGLE, "Noch einmal");
  await comment(ben);
  await expectForAll(["Noch einmal"]);
});

test("a comment begun on a shape someone else then deletes becomes a note on the page", async ({
  page: anna,
  browser,
}, testInfo) => {
  const { ben } = await openTogether(anna, browser, testInfo, RECTANGLE);
  const errors = collectErrors(anna);
  await begin(anna, RECTANGLE, "Zu spät");
  await ben.bringToFront();
  const point = await pagePoint(ben, ...RECTANGLE.at);
  await ben.mouse.click(point.x, point.y);
  await ben.keyboard.press("Delete");
  const shapes = (page: Page) =>
    page
      .frames()
      .at(-1)
      ?.evaluate(
        () =>
          (
            window as unknown as { Asc: { editor: { getPDFDoc(): { annots: unknown[] } } } }
          ).Asc.editor.getPDFDoc().annots.length,
      );
  await expect.poll(() => shapes(anna)).toBe(0);
  await anna.bringToFront();
  await comment(anna);
  await ben.getByRole("button", { name: "Kommentare", exact: true }).click();
  for (const page of [anna, ben]) await expect(texts(page)).toHaveText(["Zu spät"]);
  expect(errors.filter((entry) => entry.includes("[engine]"))).toEqual([]);
});

test("a first comment alone goes with undo, comes back with redo and can be deleted", async ({
  page,
}, testInfo) => {
  const errors = await openWith(page, testInfo, RECTANGLE);
  await begin(page, RECTANGLE, "Allein");
  await comment(page);
  await expect(texts(page)).toHaveText(["Allein"]);
  const press = async (name: string, thread: string[]) => {
    await canUndo(page);
    await page.getByRole("button", { name }).click();
    await expect(texts(page)).toHaveText(thread);
  };
  await press("Rückgängig", []);
  await press("Wiederholen", ["Allein"]);
  await press("Kommentar löschen", []);
  await press("Rückgängig", ["Allein"]);
  await save(page);
  expect(await stored(page)).toEqual(["Allein"]);
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});
