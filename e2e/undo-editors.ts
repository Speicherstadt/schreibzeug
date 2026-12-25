import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import {
  collectErrors,
  createFile,
  credentialsFor,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  signIn,
  storedDocx,
  storedXml,
  upload,
} from "./app";
import { paragraphTexts, partXml } from "./docx";
import { isInField } from "./pdf-page";
import { goTo } from "./sheet";

/* Was die Tests zum Rückgängig in allen vier Editoren teilen (undo-save.spec.ts, undo-others.spec.ts). */

const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);

export type Editor = {
  name: string;
  open: (page: Page, errors: string[]) => Promise<void>;
  type: (page: Page, text: string) => Promise<void>;
  /** Der Text in der gespeicherten Datei, an der Stelle, an die `type` schreibt. */
  stored: (page: Page, fileId: string) => Promise<string>;
};

const openUploaded = (name: string) => async (page: Page, errors: string[]) => {
  await upload(page, testFile(name), name);
  await openDocument(page, name, errors);
};

const clickEngine = async (page: Page, at: (box: { width: number; height: number }) => [number, number]) => {
  const frame = page.getByTestId("engine-frame");
  const box = await frame.boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const [x, y] = at(box);
  await frame.click({ position: { x, y } });
};

const sharedStrings = (xlsx: Uint8Array): string => {
  try {
    return partXml(xlsx, "xl/sharedStrings.xml");
  } catch {
    return ""; // Eine Tabelle ohne Text hat den Teil nicht.
  }
};

export const word: Editor = {
  name: "Text",
  open: openUploaded("hello.docx"),
  type: async (page, text) => {
    await clickEngine(page, () => [640, 210]);
    await page.keyboard.press("Control+Home");
    await page.keyboard.type(text);
  },
  stored: async (page, fileId) => paragraphTexts(await storedXml(page, fileId)).join("|"),
};

export const sheet: Editor = {
  name: "Tabelle",
  open: async (page, errors) => {
    await createFile(page, "Tabelle", "Haushalt");
    await expectEditorReady(page, errors);
  },
  type: async (page, text) => {
    await goTo(page, "A1");
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  },
  stored: async (page, fileId) => sharedStrings(await storedDocx(page, fileId)),
};

export const slides = {
  name: "Präsentation",
  open: openUploaded("vortrag.pptx"),
  type: async (page: Page, text: string, at: "Home" | "End" = "End") => {
    // In den Titel, rechts von der Folienliste (presentation.spec.ts editTitle).
    await clickEngine(page, ({ width, height }) => [260 + (width - 260) / 2, height * 0.4]);
    await page.keyboard.press(at);
    await page.keyboard.type(text);
  },
  stored: async (page: Page, fileId: string) =>
    partXml(await storedDocx(page, fileId), "ppt/slides/slide1.xml"),
} satisfies Editor;

export const pdf: Editor = {
  name: "PDF",
  open: openUploaded("formular.pdf"),
  type: async (page, text) => {
    // Das Feld „name“ (pdf.spec.ts onPage); das Tippen endet erst, wenn es verlassen ist.
    const field = (width: number): [number, number] => {
      const scale = (width - 180 - 40 - 14) / 595;
      return [200 + 240 * scale, 20 + (842 - 716) * scale];
    };
    // Gleich nach einem Rückgängig nimmt die Engine einen Klick nicht immer an, weder ins Feld noch
    // hinaus. Bliebe der Cursor darin, wartete das Autosave (editor-core pdf.ts isTyping).
    await expect(async () => {
      await clickEngine(page, ({ width }) => field(width));
      expect(await isInField(page)).toBe(true);
    }).toPass();
    await page.keyboard.type(text);
    await expect(async () => {
      await clickEngine(page, ({ width }) => [field(width)[0], field(width)[1] + 200]);
      expect(await isInField(page)).toBe(false);
    }).toPass();
  },
  stored: async (page, fileId) =>
    (await PDFDocument.load(await storedDocx(page, fileId))).getForm().getTextField("name").getText() ?? "",
};

export const button = (page: Page, name: "Rückgängig" | "Wiederholen" | "Speichern") =>
  page.getByRole("button", { name, exact: true }).click();

/** Der Text steht in der neuesten Version (oder nicht mehr), und der Editor sagt „Gespeichert“. */
export const expectStored = async (page: Page, check: () => Promise<boolean>) => {
  await expect.poll(check, { timeout: 30_000, intervals: [500] }).toBe(true);
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");
};

export const versionOf = async (page: Page, fileId: string): Promise<number> => {
  const response = await page.request.get(`/api/files/${fileId}/content`);
  return Number(response.headers()["x-schreibzeug-version"]);
};

/** Öffnet das Dokument und tippt etwas. */
export const typed = async (editor: Editor, page: Page, testInfo: TestInfo, text = "Weg") => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await editor.open(page, errors);
  const fileId = openFileId(page);
  const has = async (text: string) => (await editor.stored(page, fileId)).includes(text);
  await editor.type(page, text);
  return { errors, fileId, has };
};
/** Dazu gespeichert, von selbst: Dann hat die Engine die Änderung auch schon gesendet. */
export const typedAndStored = async (editor: Editor, page: Page, testInfo: TestInfo, text = "Weg") => {
  const opened = await typed(editor, page, testInfo, text);
  await expectStored(page, () => opened.has(text));
  return { ...opened, version: await versionOf(page, opened.fileId) };
};

export const engineErrors = (errors: string[]) => errors.filter((line) => line.includes("[engine]"));

/** Öffnet das Dokument in einem zweiten Editor, dessen Engine sich erst mit `enter` anmeldet. */
export const openUpToAuth = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  const entering = Promise.withResolvers<void>();
  const joined = Promise.withResolvers<void>();
  const joining = Promise.withResolvers<void>();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage(async (message) => {
      if ((JSON.parse(String(message)) as { type: string }).type === "auth") {
        joining.resolve();
        await entering.promise;
        joined.resolve();
      }
      server.send(message);
    });
  });
  const second = await context.newPage();
  await signIn(second, credentialsFor(testInfo));
  const errors = collectErrors(second);
  await second.goto(page.url());
  await joining.promise;
  const enter = () => {
    entering.resolve();
    return joined.promise;
  };
  return { page: second, errors, enter };
};

/**
 * Öffnet das Dokument in einem zweiten Editor, dessen Engine sich genau dann anmeldet, wenn auf der
 * ersten Seite gerade `Rückgängig` geklickt ist: Deren Engine sendet das erst später.
 */
export const joinRightAfterUndo = async (
  page: Page,
  browser: Browser,
  testInfo: TestInfo,
  afterUndo: (joined: () => Promise<void>) => Promise<void> = (joined) => joined(),
) => {
  const { enter, ...second } = await openUpToAuth(page, browser, testInfo);
  await button(page, "Rückgängig");
  await afterUndo(enter);
  await expectEditorReady(second.page, second.errors);
  return second;
};

/** Was in der Kopie jeder Seite steht: Ein Speichern hält genau die Kopie dessen, der speichert. */
export const copiesOf = async (pages: Page[], stored: () => Promise<string>) => {
  const copies: string[] = [];
  for (const page of pages) {
    await page.bringToFront();
    await save(page);
    copies.push(await stored());
  }
  return copies;
};
