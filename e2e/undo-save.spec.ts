import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  storedDocx,
  storedXml,
  upload,
} from "./app";
import { paragraphTexts, partXml } from "./docx";
import { isInField } from "./pdf-page";
import { goTo } from "./sheet";
import { test } from "./test";

/*
 * Rückgängig nach dem Speichern (#303): Die Engine streicht dabei Änderungen, die sie schon gesendet
 * hat, aus dem Protokoll des Relays (`deleteIndex`, docs/collaboration.md). Danach entsteht genau
 * eine neue Version, mit dem Stand nach dem Rückgängig.
 */

const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);

/** Länger, als eine Speicherschleife bis zur nächsten Version braucht (AUTOSAVE_DELAY.author: 3 s). */
const QUIET_MS = 5_000;

type Editor = {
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

const word: Editor = {
  name: "Text",
  open: openUploaded("hello.docx"),
  type: async (page, text) => {
    await clickEngine(page, () => [640, 210]);
    await page.keyboard.press("Control+Home");
    await page.keyboard.type(text);
  },
  stored: async (page, fileId) => paragraphTexts(await storedXml(page, fileId)).join("|"),
};

const sheet: Editor = {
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

const slides: Editor = {
  name: "Präsentation",
  open: openUploaded("vortrag.pptx"),
  type: async (page, text) => {
    // In den Titel, rechts von der Folienliste (presentation.spec.ts editTitle).
    await clickEngine(page, ({ width, height }) => [260 + (width - 260) / 2, height * 0.4]);
    await page.keyboard.press("End");
    await page.keyboard.type(text);
  },
  stored: async (page, fileId) => partXml(await storedDocx(page, fileId), "ppt/slides/slide1.xml"),
};

const pdf: Editor = {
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

const versionOf = async (page: Page, fileId: string): Promise<number> => {
  const response = await page.request.get(`/api/files/${fileId}/content`);
  return Number(response.headers()["x-schreibzeug-version"]);
};

const button = (page: Page, name: "Rückgängig" | "Wiederholen" | "Speichern") =>
  page.getByRole("button", { name, exact: true }).click();

/** Der Text steht in der neuesten Version (oder nicht mehr), und der Editor sagt „Gespeichert“. */
const expectStored = async (page: Page, check: () => Promise<boolean>) => {
  await expect.poll(check, { timeout: 30_000, intervals: [500] }).toBe(true);
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");
};

/** Danach entsteht keine weitere Version. */
const expectQuiet = async (page: Page, fileId: string) => {
  const version = await versionOf(page, fileId);
  await page.waitForTimeout(QUIET_MS);
  expect(await versionOf(page, fileId)).toBe(version);
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");
};

/** Öffnet das Dokument und tippt „Weg“. */
const typed = async (editor: Editor, page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await editor.open(page, errors);
  const fileId = openFileId(page);
  const has = async (text: string) => (await editor.stored(page, fileId)).includes(text);
  await editor.type(page, "Weg");
  return { errors, fileId, has };
};
/** Dazu gespeichert, von selbst: Dann hat die Engine die Änderung auch schon gesendet. */
const typedAndStored = async (editor: Editor, page: Page, testInfo: TestInfo) => {
  const opened = await typed(editor, page, testInfo);
  await expectStored(page, () => opened.has("Weg"));
  return { ...opened, version: await versionOf(page, opened.fileId) };
};

const engineErrors = (errors: string[]) => errors.filter((line) => line.includes("[engine]"));

for (const editor of [word, sheet, slides, pdf]) {
  test(`${editor.name}, Rückgängig nach dem Speichern wird einmal gespeichert`, async ({
    page,
  }, testInfo) => {
    const { errors, fileId, has, version } = await typedAndStored(editor, page, testInfo);
    await button(page, "Rückgängig");
    await expectStored(page, async () => !(await has("Weg")));
    await expectQuiet(page, fileId);
    expect(await versionOf(page, fileId)).toBe(version + 1);
    expect(engineErrors(errors)).toEqual([]);
  });

  test(`${editor.name}, gleich viel Neues nach dem Rückgängig wird gespeichert`, async ({
    page,
  }, testInfo) => {
    const { errors, fileId, has, version } = await typedAndStored(editor, page, testInfo);
    // Gleich viele Tasten: Das Protokoll ist danach so lang wie vorher.
    await button(page, "Rückgängig");
    await editor.type(page, "Neu");
    await expectStored(page, async () => (await has("Neu")) && !(await has("Weg")));
    await expectQuiet(page, fileId);
    expect(await versionOf(page, fileId)).toBe(version + 1);
    expect(engineErrors(errors)).toEqual([]);
  });
}

for (const editor of [word, sheet, pdf]) {
  test(`${editor.name}, Rückgängig gleich nach dem Speichern von Hand`, async ({ page }, testInfo) => {
    const { fileId, has } = await typed(editor, page, testInfo);
    // Das Speichern lässt die Engine zuerst senden (editor-core send-pending.ts), das Rückgängig kürzt
    // also das Protokoll. Den Fall ohne Senden prüft editor-core word.test.ts.
    const stored = page.waitForResponse((response) => response.request().method() === "PUT");
    await button(page, "Speichern");
    await stored;
    await button(page, "Rückgängig");
    await expectStored(page, async () => !(await has("Weg")));
    await expectQuiet(page, fileId);
  });
}

/**
 * Das Relay erlaubt das Senden erst spät (`saveLock`), so lange wartet kein Speichern. Danach gibt es
 * nichts mehr zu senden, und im Protokoll steht nie etwas davon, dass die Version „Weg“ enthält.
 */
const holdSending = async (page: Page) => {
  const held: (() => void)[] = [];
  const relay = { holding: false };
  await page.context().routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      if (relay.holding && String(message).includes('"type":"saveLock"'))
        held.push(() => socket.send(message));
      else socket.send(message);
    });
  });
  const hold = () => {
    relay.holding = true;
  };
  const release = () => {
    relay.holding = false;
    for (const send of held.splice(0)) send();
  };
  return { hold, release };
};

test("Rückgängig während eines Speicherns, dessen Antwort verloren geht, wird danach gespeichert", async ({
  page,
}, testInfo) => {
  // Der Server speichert die Kopie, aber der Editor erfährt es nicht (api/client.ts isLost).
  const kept = Promise.withResolvers<void>();
  const undone = Promise.withResolvers<void>();
  let lost = false;
  await page.route(/\/api\/files\/[^/]+\/content$/, async (route) => {
    if (lost || route.request().method() !== "PUT") return route.continue();
    lost = true;
    await route.fetch();
    kept.resolve();
    await undone.promise;
    await route.abort();
  });
  const { hold, release } = await holdSending(page);
  await openOwnFolder(page, testInfo);
  await sheet.open(page, collectErrors(page));
  const fileId = openFileId(page);
  const has = async (text: string) => (await sheet.stored(page, fileId)).includes(text);
  hold();
  await sheet.type(page, "Weg");
  await button(page, "Speichern");
  await kept.promise;
  expect(await has("Weg")).toBe(true);
  await button(page, "Rückgängig");
  release();
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "false");
  undone.resolve();
  await expectStored(page, async () => !(await has("Weg")));
  await expectQuiet(page, fileId);
});

for (const editor of [word, sheet]) {
  test(`${editor.name}, Rückgängig nach dem Speichern, bevor die Engine senden durfte`, async ({
    page,
  }, testInfo) => {
    const { hold, release } = await holdSending(page);
    await openOwnFolder(page, testInfo);
    await editor.open(page, collectErrors(page));
    const fileId = openFileId(page);
    const has = async (text: string) => (await editor.stored(page, fileId)).includes(text);
    hold();
    await editor.type(page, "Weg");
    await button(page, "Speichern");
    await expect.poll(() => has("Weg")).toBe(true);
    await button(page, "Rückgängig");
    release();
    await expectStored(page, async () => !(await has("Weg")));
    await expectQuiet(page, fileId);
  });
}

test("Wiederholen nach dem Rückgängig wird einmal gespeichert", async ({ page }, testInfo) => {
  const { fileId, has, version } = await typedAndStored(word, page, testInfo);
  await button(page, "Rückgängig");
  await expectStored(page, async () => !(await has("Weg")));
  await button(page, "Wiederholen");
  await expectStored(page, () => has("Weg"));
  await expectQuiet(page, fileId);
  expect(await versionOf(page, fileId)).toBe(version + 2);
});

for (const editor of [word, sheet]) {
  test(`${editor.name}, Rückgängig während eines Speicherns wird danach gespeichert`, async ({
    page,
  }, testInfo) => {
    // Das Speichern bleibt unterwegs, bis das Relay das Protokoll gekürzt hat. Wo es kürzt, hängt vom
    // Tippen ab: Auf einem langsamen Rechner geht „Weg“ in zwei Sendungen hinaus, und Rückgängig nimmt
    // nur die zweite zurück. Auch sie nennt einen `deleteIndex`, das Ende des Protokolls: kürzt nichts.
    const cut = new Promise<void>((resolve) => {
      let length = 0;
      page.on("websocket", (socket) =>
        socket.on("framesent", ({ payload }) => {
          const message = JSON.parse(String(payload)) as Record<string, unknown>;
          if (message.type !== "saveChanges") return;
          const from = typeof message.deleteIndex === "number" ? message.deleteIndex : length;
          if (from < length) resolve();
          length = from + (JSON.parse(String(message.changes)) as unknown[]).length;
        }),
      );
    });
    const uploading = page.waitForRequest((request) => request.method() === "PUT");
    await page.route(/\/api\/files\/[^/]+\/content$/, async (route) => {
      if (route.request().method() === "PUT") await cut;
      await route.continue();
    });

    const { fileId, has } = await typed(editor, page, testInfo);
    await uploading;
    await button(page, "Rückgängig");
    await cut;
    // Zuerst landet die Kopie von vorher, mit „Weg“; danach muss der neue Stand folgen.
    await expect.poll(() => versionOf(page, fileId)).toBeGreaterThan(1);
    await expectStored(page, async () => !(await has("Weg")));
    await expectQuiet(page, fileId);
    expect(await has("Weg")).toBe(false);
  });
}

test("Zu zweit, eine macht rückgängig, der andere tippt", async ({ page, browser }, testInfo) => {
  const { errors, fileId, has } = await typed(word, page, testInfo);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  // Eine Taste: Zu zweit ist jedes Senden ein eigener Schritt für „Rückgängig“ (sdkjs
  // common/collaborativeHistory.js AddOwnChanges), und mehrere verteilten sich auf zwei.
  await word.type(page, "Q");
  await expectStored(page, () => has("Q"));

  await button(page, "Rückgängig");
  await ben.page.bringToFront();
  await word.type(ben.page, "Ben ");
  await expectStored(page, async () => (await has("Ben")) && !(await has("Q")));
  await expect(ben.page.getByTestId("editor-status")).toHaveText("Gespeichert");
  await expectQuiet(page, fileId);
  await expect(ben.page.getByTestId("editor-status")).toHaveText("Gespeichert");
  expect(engineErrors([...errors, ...ben.errors])).toEqual([]);
});
