import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFString } from "pdf-lib";
import { openAs, storedDocx } from "./app";
import { goTo } from "./sheet";
import { test } from "./test";
import {
  button,
  copiesOf,
  type Editor,
  engineErrors,
  expectStored,
  joinRightAfterUndo,
  pdf,
  sheet,
  slides,
  typedAndStored,
  word,
} from "./undo-editors";

/*
 * „Rückgängig“ zu zweit nimmt nur Eigenes zurück, auch wenn jemand vorher allein Gesendetes zurückgenommen
 * hat (editor-core own-changes.ts, docs/collaboration.md „Undo with several people“).
 */

type Guest = Editor & {
  /** Wie die andere Person „Ben“ dazuschreibt. */
  add: (page: Page) => Promise<void>;
  /** Der Text der Datei, wenn nur noch steht, was am Anfang da war, und „Ben“. */
  left: string;
};

/** Der Text zwischen `<t>` und `</t>`, in einer Tabelle wie auf einer Folie (`<a:t>`). */
const textIn = (xml: string) =>
  [...xml.matchAll(/<(?:a:)?t(?: [^>]*)?>([^<]*)</g)].map(([, text]) => text).join("|");

const notesIn = async (page: Page, fileId: string) => {
  const file = await PDFDocument.load(await storedDocx(page, fileId));
  const annotations = file.getPage(0).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [];
  return annotations
    .map((ref) => file.context.lookup(ref, PDFDict).lookup(PDFName.of("Contents")) as PDFString | undefined)
    .map((contents) => contents?.decodeText() ?? "")
    .filter((text) => text !== "")
    .join("|");
};

const editors: Guest[] = [
  {
    ...word,
    left: "Hallo Schreibzeug|Zweiter Absatz mit kursivem Text.Ben",
    add: async (page) => {
      await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
      await page.keyboard.press("Control+End");
      await page.keyboard.type("Ben");
    },
  },
  {
    ...sheet,
    left: "Ben",
    stored: async (page, fileId) => textIn(await sheet.stored(page, fileId)),
    add: async (page) => {
      await goTo(page, "B4");
      await page.keyboard.type("Ben");
      await page.keyboard.press("Enter");
    },
  },
  {
    ...slides,
    // Vor dem Titel: Hinter dem Ende träfe ein zweites Zurücknehmen nichts, und niemand sähe es.
    type: (page, text) => slides.type(page, text, "Home"),
    left: "LagerverwaltungBen|Projektstart · Oktober 2026",
    add: (page) => slides.type(page, "Ben"),
    stored: async (page, fileId) => textIn(await slides.stored(page, fileId)),
  },
  {
    ...pdf,
    left: "|Ben",
    add: async (page) => {
      await page
        .getByRole("toolbar", { name: "PDF-Werkzeuge" })
        .getByRole("button", { name: "Notiz", exact: true })
        .click();
      await page.getByLabel("Notiz zur Seite").fill("Ben");
      await page
        .getByRole("complementary")
        .getByRole("button", { name: "Kommentieren", exact: true })
        .click();
    },
    stored: async (page, fileId) => `${await pdf.stored(page, fileId)}|${await notesIn(page, fileId)}`,
  },
];

/** Zu zweit nimmt erst das nächste Speichern der Engine etwas zurück; bis dahin zählte ein weiterer Klick nicht. */
const UNDO_MS = 1_500;

/** „Eins“ kann in mehreren Teilen gesendet sein, und zu zweit ist jeder ein Schritt. */
const MOST_STEPS = 6;

/** Klickt „Rückgängig“ öfter, als Anna noch Schritte hat; in Tabellen bleibt der Knopf zu zweit an. */
const undoAll = async (page: Page) => {
  await page.bringToFront();
  const undo = page.getByRole("button", { name: "Rückgängig", exact: true });
  for (let clicks = 0; clicks < MOST_STEPS && (await undo.isEnabled()); clicks++) {
    await undo.click();
    await page.waitForTimeout(UNDO_MS);
  }
};

/** Anna schreibt allein „Eins“ und „Weg“; beides ist gesendet und gespeichert. */
const twoSteps = async (editor: Editor, page: Page, testInfo: TestInfo) => {
  const opened = await typedAndStored(editor, page, testInfo, "Eins");
  await editor.type(page, "Weg");
  await expectStored(page, () => opened.has("Weg"));
  return opened;
};

const joins: Record<string, (page: Page, browser: Browser, testInfo: TestInfo) => ReturnType<typeof openAs>> =
  {
    später: async (page, browser, testInfo) => {
      await button(page, "Rückgängig");
      await page.waitForTimeout(5_000);
      return openAs(browser, page.url(), testInfo);
    },
    "direkt danach": joinRightAfterUndo,
  };

for (const editor of editors)
  for (const [when, join] of Object.entries(joins))
    test(`${editor.name}, wer ${when} dazukommt, behält sein Geschriebenes bei jedem Rückgängig`, async ({
      page,
      browser,
    }, testInfo) => {
      const { errors, fileId, has } = await twoSteps(editor, page, testInfo);
      const ben = await join(page, browser, testInfo);
      await ben.page.bringToFront();
      await editor.add(ben.page);
      await expectStored(page, () => has("Ben"));
      await undoAll(page);
      for (const copy of await copiesOf([page, ben.page], () => editor.stored(page, fileId)))
        expect(copy).toBe(editor.left);
      expect(engineErrors([...errors, ...ben.errors])).toEqual([]);
    });

test("Tabelle, wer nach einem Rückgängig als Dritter dazukommt, sieht auch, was davor geschrieben war", async ({
  page,
  browser,
}, testInfo) => {
  const [, table] = editors as [Guest, Guest];
  const { errors, fileId, has } = await twoSteps(table, page, testInfo);
  const ben = await joinRightAfterUndo(page, browser, testInfo);
  await ben.page.bringToFront();
  await table.add(ben.page);
  await expectStored(page, () => has("Ben"));
  const carla = await openAs(browser, page.url(), testInfo);
  for (const copy of await copiesOf([page, ben.page, carla.page], () => table.stored(page, fileId)))
    expect(copy).toBe("Eins|Ben");
  expect(engineErrors([...errors, ...ben.errors, ...carla.errors])).toEqual([]);
});
