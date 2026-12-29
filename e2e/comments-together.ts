import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { collectErrors, expectEditorReady, openAs, openDocument, openOwnFolder, save, upload } from "./app";
import { pagePoint } from "./pdf-page";

/** Zwei Personen an demselben Kommentar, für comments-together.spec.ts und comments-undone.spec.ts (#511). */

const insertComment = async (page: Page) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menu", { name: "Einfügen" }).getByRole("menuitem", { name: "Kommentar" }).click();
};

const tool = (page: Page, name: string) =>
  page.getByRole("toolbar", { name: "PDF-Werkzeuge" }).getByRole("button", { name, exact: true });

export type Editor = {
  editor: string;
  file: string;
  /** Beginnt einen Kommentar. */
  begin: (page: Page) => Promise<void>;
  finish?: (page: Page) => Promise<void>;
};

export const EDITORS: Editor[] = [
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

export const card = (page: Page) => page.getByRole("complementary").getByRole("article");
export const texts = (page: Page) => card(page).locator("p");
const openComments = (page: Page) => page.getByRole("button", { name: "Kommentare", exact: true }).click();

export const write = (page: Page, text: string) =>
  card(page).getByRole("textbox", { name: "Antworten" }).fill(text);
export const send = (page: Page) =>
  card(page).getByRole("button", { name: "Antworten", exact: true }).click();

export const answer = async (from: Page, text: string, other: Page) => {
  await from.bringToFront();
  await write(from, text);
  await send(from);
  for (const page of [from, other]) await expect(texts(page).last()).toHaveText(text);
};

/** Solange die Engine speichert oder auf eine Sperre wartet, übergeht sie „Rückgängig“ (word/Editor/Document.js Document_Undo). */
export const canUndo = async (page: Page) => {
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

/** Ob das Relay damit etwas weitergibt, was jemand anderes geändert hat (docs/internals/collaboration-protocol.md, saveChanges). */
const bringsChanges = (message: string | Buffer): boolean => {
  const { type, changes } = JSON.parse(message.toString()) as { type?: string; changes?: unknown };
  return type === "saveChanges" && JSON.stringify(changes).length > 4;
};

const typeOf = (message: string | Buffer): string =>
  (JSON.parse(message.toString()) as { type?: string }).type ?? "";

/**
 * Was diese Person sendet, lässt sich anhalten und später zustellen. Erst anhalten, wenn sie nichts mehr sendet
 * (`canUndo`): Hat sie schon die Speichersperre, wartet das Relay mit den anderen auf sie. `passes` nennt Arten
 * von Nachrichten, die trotzdem gleich durchgehen, etwa die Frage nach einer Sperre.
 */
export const slowLine = async (page: Page, passes: string[] = []) => {
  const held: Array<() => void> = [];
  const line = { slow: false, heard: 0 };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const relay = socket.connectToServer();
    relay.onMessage((message) => {
      if (bringsChanges(message)) line.heard += 1;
      socket.send(message);
    });
    socket.onMessage((message) => {
      if (line.slow && !passes.includes(typeOf(message))) held.push(() => relay.send(message));
      else relay.send(message);
    });
  });
  return {
    hold: () => {
      line.slow = true;
      line.heard = 0;
    },
    /** Bis das Relay seit `hold` die Änderung von jemand anderem hat; erst danach soll die eigene dort ankommen. */
    othersFirst: () => expect.poll(() => line.heard).toBeGreaterThan(0),
    release: () => {
      line.slow = false;
      for (const deliver of held.splice(0)) deliver();
    },
  };
};

/** Sperrt die Engine oder gibt sie frei, wie sie es selbst um eine Änderung von anderen tut. */
export const lockEngine = async (page: Page, isLocked: boolean) => {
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
export const askAlone = async (page: Page, testInfo: TestInfo, { file, begin, finish }: Editor) => {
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
export const askTogether = async (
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
