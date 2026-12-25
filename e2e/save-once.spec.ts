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
import { callTool, writeToken } from "./mcp";
import { isInField } from "./pdf-page";
import { goTo } from "./sheet";
import { test } from "./test";

/*
 * Speichern gleich nach einer Änderung (#414): Die Engine sendet sie von selbst erst nach ein bis zwei
 * Sekunden. Speicherte der Editor vorher, zählte das Protokoll sie danach als neu, und das Autosave
 * legte dieselbe Version ein zweites Mal an.
 */

/** Länger als das Senden ans Relay (1–2 s) und das Autosave danach (3 s). */
const QUIET_MS = 8_000;

const versionsOf = async (page: Page) =>
  ((await (await page.request.get(`/api/files/${openFileId(page)}/versions`)).json()) as unknown[]).length;

/** Der Text in der neuesten Version: eines Dokuments, sonst einer Tabelle. */
const storedText = async (page: Page, fileId = openFileId(page)): Promise<string> => {
  const bytes = await storedDocx(page, fileId);
  for (const part of ["word/document.xml", "xl/sharedStrings.xml"]) {
    try {
      return partXml(bytes, part);
    } catch {
      // Den Teil gibt es in dieser Datei nicht, in einer Tabelle ohne Text keinen von beiden.
    }
  }
  return "";
};

const openWord = async (page: Page) => {
  await upload(page, join(import.meta.dirname, "../test-files/hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", collectErrors(page));
};
const openSheet = async (page: Page) => {
  await createFile(page, "Tabelle", "Haushalt");
  await expectEditorReady(page, collectErrors(page));
};
const openSlides = async (page: Page) => {
  await upload(page, join(import.meta.dirname, "../test-files/vortrag.pptx"), "vortrag.pptx");
  await openDocument(page, "vortrag.pptx", collectErrors(page));
};

const openPdf = async (page: Page) => {
  await upload(page, join(import.meta.dirname, "../test-files/formular.pdf"), "formular.pdf");
  await openDocument(page, "formular.pdf", collectErrors(page));
};

const typeText = async (page: Page, text: string) => {
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.type(text);
};
const typeCell = async (page: Page) => {
  await goTo(page, "A1");
  await page.keyboard.type("Miete");
  await page.keyboard.press("Enter");
};
const typeTitle = async (page: Page) => {
  const frame = page.getByTestId("engine-frame");
  const box = await frame.boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  // In den Titel, rechts von der Folienliste (presentation.spec.ts editTitle).
  await frame.click({ position: { x: 260 + (box.width - 260) / 2, y: box.height * 0.4 } });
  await page.keyboard.press("End");
  await page.keyboard.type("Neu");
};

/** Klickt auf die erste Seite des PDFs, `y` in Punkten von unten (pdf.spec.ts onPage). */
const clickPdf = async (page: Page, y: number) => {
  const frame = page.getByTestId("engine-frame");
  const box = await frame.boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const scale = (box.width - 180 - 40 - 14) / 595;
  await frame.click({ position: { x: 200 + 240 * scale, y: 20 + (842 - y) * scale } });
};

/** Ins Feld „name“; es bleibt offen, erst das Speichern übernimmt den Wert. */
const typeField = async (page: Page) => {
  await clickPdf(page, 716);
  await page.keyboard.type("Tristan");
};

/** Lässt den Assistenten ändern und erlaubt es ihm in der offenen Datei. */
const assistant = (tool: string, args: Record<string, unknown>) => async (page: Page) => {
  const token = await writeToken(page.request);
  const job = callTool(page.request, token, tool, { id: openFileId(page), ...args });
  await page.getByRole("button", { name: "Erlauben" }).click();
  expect((await job).isError ?? false).toBe(false);
};

const cells = { sheet: "Tabelle1", range: "A1", values: [["Miete", 900]] };
const words = { search: "Schreibzeug", replace: "Claude" };

/** Öffnet die Datei, ändert sie mit `change` und nennt, wie viele Versionen es danach mehr sind. */
const newVersions = async (
  page: Page,
  testInfo: TestInfo,
  open: (page: Page) => Promise<void>,
  change: (page: Page) => Promise<void>,
) => {
  await openOwnFolder(page, testInfo);
  await open(page);
  const before = await versionsOf(page);
  await change(page);
  await expect.poll(() => versionsOf(page)).toBeGreaterThan(before);
  await page.waitForTimeout(QUIET_MS);
  return (await versionsOf(page)) - before;
};

for (const [name, open, change] of [
  ["Text", openWord, assistant("replace_text", words)],
  ["Tabelle", openSheet, assistant("set_cells", cells)],
] as const)
  test(`${name}, ein Auftrag des Assistenten legt eine Version an`, async ({ page }, testInfo) => {
    expect(await newVersions(page, testInfo, open, change)).toBe(1);
  });

for (const [name, open, change] of [
  ["Text", openWord, (page: Page) => typeText(page, "x")],
  ["Tabelle", openSheet, typeCell],
  ["Präsentation", openSlides, typeTitle],
  ["PDF", openPdf, typeField],
] as const)
  test(`${name}, tippen und sofort Strg+S legt eine Version an`, async ({ page }, testInfo) => {
    const typeAndSave = async () => {
      await change(page);
      await page.keyboard.press("Control+s");
    };
    expect(await newVersions(page, testInfo, open, typeAndSave)).toBe(1);
  });

test("Kam die Kopie an und nur die Antwort nicht, bleibt es bei einer Version", async ({
  page,
}, testInfo) => {
  let isLost = false;
  await page.route("**/content", async (route) => {
    if (isLost || route.request().method() !== "PUT") return route.continue();
    isLost = true;
    await route.fetch();
    await route.abort();
  });
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", collectErrors(page));
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("Eins");
  const before = await versionsOf(page);
  await page.keyboard.press("Control+s");
  await expect.poll(() => versionsOf(page)).toBe(before + 1);
  // Nach einem Fehler speichert der Editor von selbst erst nach 15 s wieder (session-progress.ts).
  await page.waitForTimeout(20_000);
  expect(await versionsOf(page)).toBe(before + 1);
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");
});

test("Wer während des Speicherns weitertippt, bekommt auch das gespeichert", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await openWord(page);
  await typeText(page, "Eins");
  await page.keyboard.press("Control+s");
  await page.keyboard.type("Zwei");
  await expect
    .poll(async () => paragraphTexts(await storedXml(page, openFileId(page))).join("|"))
    .toContain("EinsZwei");
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");
});

test("Schweigt das Relay, wird trotzdem gespeichert, auch was danach kommt", async ({ page }, testInfo) => {
  let silent = false;
  await page.context().routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => (silent ? undefined : socket.send(message)));
  });
  await openOwnFolder(page, testInfo);
  await openSheet(page);
  const stored = () => storedText(page);
  silent = true;
  await typeCell(page);
  await page.keyboard.press("Control+s");
  await expect.poll(stored).toContain("Miete");
  await page.keyboard.type("Strom");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
  const versions = await versionsOf(page);
  await page.waitForTimeout(QUIET_MS); // langsam, nicht alle paar Sekunden (AUTOSAVE_DELAY.fallback)
  expect(await versionsOf(page)).toBeLessThanOrEqual(versions + 1);
  await expect.poll(stored, { timeout: 20_000 }).toContain("Strom");
});

/** Eine langsame Verbindung zum Relay: Jede Nachricht braucht 150 ms je Richtung. */
const slowRelay = (page: Page) =>
  page.context().routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => void setTimeout(() => server.send(message), 150));
    server.onMessage((message) => void setTimeout(() => socket.send(message), 150));
  });

const clickBack = (page: Page) => page.getByRole("button", { name: "Zurück", exact: true }).click();
/** Nach einem Augenblick, wie von Hand: Ganz ohne Pause kommt das Speichern auch ohne Warten zu spät. */
const goBack = async (page: Page) => {
  await page.waitForTimeout(250);
  await page.evaluate(() => history.back());
};

for (const [name, open, change, expected, leave] of [
  ["Text", openWord, (page: Page) => typeText(page, "Neu"), "Neu", clickBack],
  ["Tabelle", openSheet, typeCell, "Miete", clickBack],
  ["Text, mit der Zurück-Taste des Browsers", openWord, (page: Page) => typeText(page, "Neu"), "Neu", goBack],
] as const)
  test(`${name}, Strg+S und gleich zurück zum Ordner: Die Änderung ist gespeichert`, async ({
    page,
  }, testInfo) => {
    await slowRelay(page);
    await openOwnFolder(page, testInfo);
    await open(page);
    const fileId = openFileId(page);
    await change(page);
    await page.keyboard.press("Control+s");
    await leave(page);
    await expect(page.getByRole("button", { name: "Neuer Ordner" })).toBeVisible();
    await expect.poll(() => storedText(page, fileId)).toContain(expected);
  });

test("Speichern schneidet kein PDF-Feld ab, das inzwischen offen ist", async ({ page }, testInfo) => {
  // Die Kopie nimmt das offene Feld heraus (pdf/src/viewer.js CHtmlPage.Save → BlurActiveObject), und die
  // Tasten danach gehen ins Leere: Erst nach dem Senden genommen, träfe sie das nächste Feld.
  await slowRelay(page);
  await openOwnFolder(page, testInfo);
  await openPdf(page);
  await typeField(page);
  await page.keyboard.press("Control+s");
  // Einen Klick ins Feld oder hinaus nimmt die Engine nicht immer an (undo-save.spec.ts).
  const clickUntil = (y: number, inField: boolean) =>
    expect(async () => {
      await clickPdf(page, y);
      expect(await isInField(page)).toBe(inField);
    }).toPass({ timeout: 10_000 });
  await clickUntil(698, true); // „ort“, gleich darunter
  await page.keyboard.type("Friedrichshafen", { delay: 100 });
  await clickUntil(500, false);
  const field = async (name: string) =>
    (await PDFDocument.load(await storedDocx(page, openFileId(page)))).getForm().getTextField(name).getText();
  await expect.poll(() => field("ort"), { timeout: 30_000 }).toBeTruthy();
  expect(await field("ort")).toBe("Friedrichshafen");
  expect(await field("name")).toBe("Tristan");
});

test("Speichern schneidet keine Zelle ab, die inzwischen offen ist", async ({ page }, testInfo) => {
  // Das Autosave der Engine sendet gerade, Strg+S wartet darauf; bis dahin ist schon die übernächste
  // Zelle offen. Sendete das Speichern den Rest, schlösse die Engine sie (cell/api.js _prepareSave),
  // und die nächste Taste überschriebe, was darin steht.
  await slowRelay(page);
  const sending = Promise.withResolvers<void>();
  await openOwnFolder(page, testInfo);
  page.on("websocket", (socket) =>
    socket.on("framesent", ({ payload }) => {
      if (String(payload).includes('"type":"isSaveLock"')) sending.resolve();
    }),
  );
  await openSheet(page);
  await typeCell(page);
  await sending.promise;
  await page.keyboard.press("Control+s");
  await page.keyboard.type("Strom");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Heizungsrechnung", { delay: 100 });
  await page.keyboard.press("Enter");
  await expect.poll(() => storedText(page), { timeout: 30_000 }).toContain("rechnung");
  expect(await storedText(page)).toContain("Heizungsrechnung");
});

test("Strg+S mitten in einer Zelle lässt sie offen", async ({ page }, testInfo) => {
  // Die Zelle davor ist noch nicht gesendet: Sendete das Speichern sie, schlösse die Engine die offene.
  await openOwnFolder(page, testInfo);
  await openSheet(page);
  await typeCell(page);
  await page.keyboard.type("Heizungs");
  await page.keyboard.press("Control+s");
  await page.keyboard.type("rechnung", { delay: 100 });
  await page.keyboard.press("Enter");
  await expect.poll(() => storedText(page), { timeout: 30_000 }).toContain("rechnung");
  expect(await storedText(page)).toContain("Heizungsrechnung");
});

/**
 * Hält Annas Änderung auf dem Weg zum Relay an, bis eine von Ben bei ihr ist: Das Protokoll zählt dann
 * beide, ihre Engine hat Bens aber noch nicht übernommen.
 */
const holdOwnChanges = async (page: Page) => {
  const state = { holding: false, release: undefined as (() => void) | undefined };
  const others = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  await page.context().routeWebSocket(/\/api\/collab\//, (socket) => {
    const isChange = (message: string | Buffer) => String(message).includes('"type":"saveChanges"');
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      if (!state.holding || !isChange(message)) return server.send(message);
      state.release = () => server.send(message);
      held.resolve();
    });
    server.onMessage((message) => {
      socket.send(message);
      if (state.release && isChange(message)) others.resolve();
    });
  });
  return { state, held: held.promise, others: others.promise };
};

for (const [name, open, prepare, change, finish] of [
  [
    "Text",
    openWord,
    async (ben: Page) => {
      await ben.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
      await ben.keyboard.press("Control+End");
    },
    (page: Page) => typeText(page, "Anna"),
    (ben: Page) => ben.keyboard.type("Ben"),
  ],
  [
    "Tabelle",
    openSheet,
    async (ben: Page) => {
      await goTo(ben, "C5");
      await ben.keyboard.type("Ben");
    },
    typeCell,
    (ben: Page) => ben.keyboard.press("Enter"),
  ],
] as const)
  test(`${name}, was beim Speichern gerade von anderen kommt, geht nicht verloren`, async ({
    page,
    browser,
  }, testInfo) => {
    const { state, held, others } = await holdOwnChanges(page);
    await openOwnFolder(page, testInfo);
    await open(page);
    const ben = await openAs(browser, page.url(), testInfo);
    await ben.page.bringToFront();
    await prepare(ben.page);
    await page.bringToFront();
    state.holding = true;
    await change(page);
    await page.keyboard.press("Control+s");
    await held;
    await ben.page.bringToFront();
    await finish(ben.page);
    await others;
    state.holding = false;
    state.release?.();
    await expect.poll(() => storedText(page), { timeout: 30_000 }).toContain("Ben");
  });

test("Wer mit offener Zelle speichert, zählt Änderungen anderer nicht mit", async ({
  page,
  browser,
}, testInfo) => {
  // Bei offener Zelle übernimmt die Engine nichts (cell/api.js _autoSaveInner): Ben muss selbst speichern.
  const arrived = Promise.withResolvers<void>();
  page.on("websocket", (socket) =>
    socket.on("framereceived", ({ payload }) => {
      if (String(payload).includes('"type":"saveChanges"')) arrived.resolve();
    }),
  );
  await openOwnFolder(page, testInfo);
  await openSheet(page);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await goTo(page, "A1");
  await page.keyboard.type("Offen");
  await ben.page.bringToFront();
  await goTo(ben.page, "C5");
  await ben.page.keyboard.type("Ben");
  await ben.page.keyboard.press("Enter");
  await arrived.promise;
  await page.bringToFront();
  await page.keyboard.press("Control+s");
  await expect.poll(() => storedText(page), { timeout: 30_000 }).toContain("Ben");
});

test("Zu zweit speichert nach einer Änderung nur einer", async ({ page, browser }, testInfo) => {
  const typeForTwo = async () => {
    await openAs(browser, page.url(), testInfo);
    await page.bringToFront();
    await typeText(page, "x");
    await page.keyboard.press("Control+s");
    await page.waitForTimeout(10_000); // die andere Person speichert erst nach 15 s (AUTOSAVE_DELAY.fallback)
  };
  expect(await newVersions(page, testInfo, openWord, typeForTwo)).toBe(1);
});
