import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { collectErrors, expectEditorReady, openAs, openDocument, openOwnFolder, save, upload } from "./app";
import { pagePoint } from "./pdf-page";
import { test } from "./test";

/** Antworten von zwei Personen auf denselben Kommentar: Jede ändert nur ihre eigene (#511). */

const insertComment = async (page: Page) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menu", { name: "Einfügen" }).getByRole("menuitem", { name: "Kommentar" }).click();
};

const tool = (page: Page, name: string) =>
  page.getByRole("toolbar", { name: "PDF-Werkzeuge" }).getByRole("button", { name, exact: true });

type Editor = {
  editor: string;
  file: string;
  /** Beginnt einen Kommentar. */
  begin: (page: Page) => Promise<void>;
  finish?: (page: Page) => Promise<void>;
};

const EDITORS: Editor[] = [
  {
    editor: "text document",
    file: "hello.docx",
    begin: async (page: Page) => {
      await page.getByRole("button", { name: "Alles auswählen" }).click();
      await insertComment(page);
    },
  },
  { editor: "spreadsheet", file: "preise.xlsx", begin: insertComment },
  { editor: "presentation", file: "vortrag.pptx", begin: insertComment },
  { editor: "PDF", file: "formular.pdf", begin: (page: Page) => tool(page, "Notiz").click() },
  {
    editor: "PDF, on a text box,",
    file: "formular.pdf",
    begin: async (page: Page) => {
      await tool(page, "Textfeld").click();
      await tool(page, "Notiz").click();
    },
    // Ein Klick daneben schließt das Textfeld; solange es offen ist, geht nichts an die anderen.
    finish: async (page: Page) => {
      const beside = await pagePoint(page, 300, 300);
      await page.mouse.click(beside.x, beside.y);
    },
  },
];

const card = (page: Page) => page.getByRole("complementary").getByRole("article");
const texts = (page: Page) => card(page).locator("p");
const openComments = (page: Page) => page.getByRole("button", { name: "Kommentare", exact: true }).click();

const write = (page: Page, text: string) => card(page).getByRole("textbox", { name: "Antworten" }).fill(text);
const send = (page: Page) => card(page).getByRole("button", { name: "Antworten", exact: true }).click();

const answer = async (from: Page, text: string, other: Page) => {
  await from.bringToFront();
  await write(from, text);
  await send(from);
  for (const page of [from, other]) await expect(texts(page).last()).toHaveText(text);
};

/** Solange die Engine speichert oder auf eine Sperre wartet, übergeht sie „Rückgängig“ (word/Editor/Document.js Document_Undo). */
const canUndo = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  await expect
    .poll(() =>
      frame.evaluate(() => {
        type Editing = { Get_GlobalLock?(): boolean };
        const { editor } = (
          window as unknown as {
            Asc: {
              editor: {
                canSave: boolean;
                WordControl?: { m_oLogicDocument?: { CollaborativeEditing?: Editing } };
              };
            };
          }
        ).Asc;
        return (
          editor.canSave && !editor.WordControl?.m_oLogicDocument?.CollaborativeEditing?.Get_GlobalLock?.()
        );
      }),
    )
    .toBe(true);
};

/** Was diese Person sendet, lässt sich anhalten und später zustellen. */
const slowLine = async (page: Page) => {
  const held: Array<() => void> = [];
  const line = { slow: false };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const relay = socket.connectToServer();
    socket.onMessage((message) => {
      if (line.slow) held.push(() => relay.send(message));
      else relay.send(message);
    });
  });
  return {
    hold: () => {
      line.slow = true;
    },
    release: () => {
      line.slow = false;
      for (const deliver of held.splice(0)) deliver();
    },
  };
};

/** Sperrt die Engine oder gibt sie frei, wie sie es selbst um eine Änderung von anderen tut. */
const lockEngine = async (page: Page, isLocked: boolean) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  await frame.evaluate((locked) => {
    type Lock = { Set_GlobalLock(isLocked: boolean): void };
    const { AscCommon, Asc } = window as unknown as {
      AscCommon: { CollaborativeEditing?: Lock };
      Asc: { editor: { collaborativeEditing?: Lock } };
    };
    const lock = Asc.editor.collaborativeEditing ?? AscCommon.CollaborativeEditing;
    if (!lock) throw new Error("No lock.");
    lock.Set_GlobalLock(locked);
  }, isLocked);
};

/** Eine Person allein, mit einem Kommentar „Frage“. */
const askAlone = async (page: Page, testInfo: TestInfo, { file, begin, finish }: Editor) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files", file), file);
  await openDocument(page, file, errors);
  await openComments(page);
  await begin(page);
  await page.getByRole("complementary").getByRole("textbox").fill("Frage");
  await page.getByRole("button", { name: "Kommentieren", exact: true }).click();
  await finish?.(page);
  await expect(texts(page)).toHaveText(["Frage"]);
  return errors;
};

/** Anna und Ben haben dieselbe Datei offen, mit einem Kommentar „Frage“ von Anna. */
const askTogether = async (
  anna: Page,
  browser: Browser,
  testInfo: TestInfo,
  { file, begin, finish }: Editor,
) => {
  const errors = collectErrors(anna);
  await openOwnFolder(anna, testInfo);
  await upload(anna, join(import.meta.dirname, "../test-files", file), file);
  await openDocument(anna, file, errors);
  const ben = await openAs(browser, anna.url(), testInfo);
  await openComments(ben.page);
  await anna.bringToFront();
  await begin(anna);
  await anna.getByRole("complementary").getByRole("textbox").fill("Frage");
  await anna.getByRole("button", { name: "Kommentieren", exact: true }).click();
  await finish?.(anna);
  for (const page of [anna, ben.page]) await expect(texts(page)).toHaveText(["Frage"]);

  /** Beide sehen genau diese Texte, und sie stehen auch in der Datei. */
  const expectForAll = async (thread: string[]) => {
    const expectThread = (page: Page) =>
      expect.poll(async () => (await texts(page).allTextContents()).sort()).toEqual(thread.toSorted());
    for (const page of [anna, ben.page]) await expectThread(page);
    // Und bei beiden in derselben Reihenfolge, der des Relays.
    await expect
      .poll(async () => (await texts(ben.page).allTextContents()).join())
      .toBe((await texts(anna).allTextContents()).join());
    await anna.bringToFront();
    await save(anna);
    const url = anna.url();
    for (const page of [anna, ben.page]) await page.goto("/");
    await anna.goto(url);
    await expectEditorReady(anna, errors);
    await openComments(anna);
    await expectThread(anna);
    expect([...errors, ...ben.errors].filter((line) => line.includes("[engine]"))).toEqual([]);
  };
  return { ben: ben.page, expectForAll };
};

for (const editor of EDITORS) {
  test(`undoing an answer in a ${editor.editor} leaves the later one of someone else`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    // Annas Uhr geht fünf Minuten vor; die Reihenfolge bleibt trotzdem die, in der sie schreiben.
    await anna.addInitScript(() => {
      const now = Date.now.bind(Date);
      Date.now = () => now() + 5 * 60_000;
    });
    const { ben, expectForAll } = await askTogether(anna, browser, testInfo, editor);
    await answer(anna, "Von Anna", ben);
    await answer(ben, "Von Ben", anna);
    for (const page of [anna, ben]) await expect(texts(page)).toHaveText(["Frage", "Von Anna", "Von Ben"]);

    await anna.bringToFront();
    await canUndo(anna);
    await anna.getByRole("button", { name: "Rückgängig" }).click();
    for (const page of [anna, ben]) await expect(texts(page)).toHaveText(["Frage", "Von Ben"]);
    await expectForAll(["Frage", "Von Ben"]);
  });

  test(`two answers at the same moment in a ${editor.editor} both stay`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    const { ben, expectForAll } = await askTogether(anna, browser, testInfo, editor);
    await write(anna, "Von Anna");
    await write(ben, "Von Ben");
    await Promise.all([send(anna), send(ben)]);
    await expectForAll(["Frage", "Von Anna", "Von Ben"]);
  });

  test(`what someone does to a comment in a ${editor.editor} waits for a change of others`, async ({
    page,
  }, testInfo) => {
    const errors = await askAlone(page, testInfo, editor);

    // So sperrt die Engine, solange sie Änderungen anderer einspielt (common/CollaborativeEditingBase.js).
    await lockEngine(page, true);
    await write(page, "Eins");
    await send(page);
    await lockEngine(page, false);
    await expect(texts(page)).toHaveText(["Frage", "Eins"]);

    await lockEngine(page, true);
    await page.getByRole("button", { name: "Als erledigt markieren" }).click();
    await lockEngine(page, false);
    await expect(page.getByRole("button", { name: "Wieder öffnen" })).toBeVisible();

    await lockEngine(page, true);
    await page.getByRole("button", { name: "Kommentar löschen" }).click();
    await lockEngine(page, false);
    await expect(texts(page)).toHaveCount(0);
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });

  test(`an answer in a ${editor.editor} leaves the comment resolved, sent late and when undone`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    // So antwortet Anna, bevor sie von „Erledigt“ hört.
    const line = await slowLine(anna);
    const { ben, expectForAll } = await askTogether(anna, browser, testInfo, editor);
    line.hold();
    await write(anna, "Von Anna");
    await send(anna);
    await expect(texts(anna)).toHaveText(["Frage", "Von Anna"]);
    await ben.bringToFront();
    await card(ben).getByRole("button", { name: "Als erledigt markieren" }).click();
    await expect(card(ben)).toHaveAttribute("data-resolved", "true");
    // Erst wenn das Relay „Erledigt“ hat, kommt Annas Antwort dort an.
    await ben.waitForTimeout(1_500);
    line.release();
    const expectResolved = async (thread: string[]) => {
      for (const page of [anna, ben]) await expect(texts(page)).toHaveText(["Erledigt", ...thread]);
    };
    await expectResolved(["Frage", "Von Anna"]);

    await anna.bringToFront();
    await canUndo(anna);
    await anna.getByRole("button", { name: "Rückgängig" }).click();
    await expectResolved(["Frage"]);
    await expectForAll(["Erledigt", "Frage"]);
  });

  test(`an answer in a ${editor.editor} sent late comes after the one the others already have`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    const line = await slowLine(anna);
    const { ben, expectForAll } = await askTogether(anna, browser, testInfo, editor);
    line.hold();
    await write(anna, "Von Anna");
    await send(anna);
    await expect(texts(anna)).toHaveText(["Frage", "Von Anna"]);
    await write(ben, "Von Ben");
    await send(ben);
    await expect(texts(ben)).toHaveText(["Frage", "Von Ben"]);
    // Erst wenn das Relay Bens Antwort hat, kommt Annas dort an.
    await ben.waitForTimeout(1_500);
    line.release();
    // Bens rückt bei Anna über ihre eigene.
    for (const page of [anna, ben]) await expect(texts(page)).toHaveText(["Frage", "Von Ben", "Von Anna"]);
    await expectForAll(["Frage", "Von Ben", "Von Anna"]);
    // Die Tabelle sortiert beim Öffnen nach der Uhrzeit.
    if (editor.editor !== "spreadsheet")
      await expect(texts(anna)).toHaveText(["Frage", "Von Ben", "Von Anna"]);
  });

  test(`undo and redo of answers in a ${editor.editor} go step by step when working alone`, async ({
    page,
  }, testInfo) => {
    await askAlone(page, testInfo, editor);
    for (const text of ["Eins", "Zwei"]) {
      await write(page, text);
      await send(page);
      await expect(texts(page).last()).toHaveText(text);
    }
    for (const [button, thread] of [
      ["Rückgängig", ["Frage", "Eins"]],
      ["Rückgängig", ["Frage"]],
      ["Wiederholen", ["Frage", "Eins"]],
      ["Wiederholen", ["Frage", "Eins", "Zwei"]],
    ] as const) {
      await canUndo(page);
      await page.getByRole("button", { name: button }).click();
      await expect(texts(page)).toHaveText([...thread]);
    }
  });
}

test("an answer in a spreadsheet arrives while someone else holds the comment's lock", async ({
  page,
}, testInfo) => {
  const spreadsheet = EDITORS.find(({ editor }) => editor === "spreadsheet") as Editor;
  await askAlone(page, testInfo, spreadsheet);
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  // Jede Anfrage nach der Sperre wird abgelehnt (cell/model/CellComment.js isLockedComment).
  await frame?.evaluate(() => {
    const { CCellCommentator } = (
      window as unknown as {
        AscCommonExcel: {
          CCellCommentator: {
            prototype: { isLockedComment(comment: unknown, answer: (isGranted: boolean) => void): void };
          };
        };
      }
    ).AscCommonExcel;
    CCellCommentator.prototype.isLockedComment = (_comment, answer) => answer(false);
  });
  await write(page, "Antwort");
  await send(page);
  await expect(texts(page)).toHaveText(["Frage", "Antwort"]);
  // Löschen fragt weiter danach; sonst hätte der Test die Sperre gar nicht getroffen.
  await page.getByRole("button", { name: "Kommentar löschen" }).click();
  await page.waitForTimeout(500);
  await expect(texts(page)).toHaveText(["Frage", "Antwort"]);
});
