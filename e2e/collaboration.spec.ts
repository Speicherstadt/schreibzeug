import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type WebSocketRoute } from "@playwright/test";
import { unzipSync } from "fflate";
import {
  chooseImage,
  collectErrors,
  createFile,
  credentialsFor,
  expectEditorReady,
  openAs,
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
import { solidPng } from "./png";
import { goTo } from "./sheet";
import { test } from "./test";

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");

/** The images in a page's engine (word/Editor/DocumentContentBase.js Get_AllImageUrls); tests only. */
const imageUrls = async (page: Page): Promise<string[]> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    const engine = (
      window as unknown as {
        editor?: { WordControl: { m_oLogicDocument: { Get_AllImageUrls(): string[] } } };
      }
    ).editor;
    return engine?.WordControl.m_oLogicDocument.Get_AllImageUrls() ?? [];
  });
};

/**
 * Das Textfeld, das in der Folie einer Seite bearbeitet wird: sein Text und der markierte Teil, ohne
 * Zeilenende; null, solange kein Textfeld bearbeitet wird (slide/Editor/Format/Presentation.js
 * GetCurrentController, common/Drawings/CommonController.js getTargetDocContent,
 * word/Editor/DocumentContent.js GetSelectedText, DocumentContentBase.js GetText); nur für Tests.
 */
const textBoxState = async (page: Page): Promise<{ text: string; selected: string } | null> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    type Content = { GetText(pr: object): string; GetSelectedText(clear: boolean, pr: object): string };
    const engine = (
      window as unknown as {
        editor?: {
          WordControl: {
            m_oLogicDocument: { GetCurrentController(): { getTargetDocContent(): Content | null } | null };
          };
        };
      }
    ).editor;
    const content = engine?.WordControl.m_oLogicDocument.GetCurrentController()?.getTargetDocContent();
    if (!content) return null;
    const line = (value: string) => value.replace(/\r?\n$/, "");
    return { text: line(content.GetText({})), selected: line(content.GetSelectedText(false, {})) };
  });
};

/**
 * Types at the start of the document. The page comes to the front first: of two windows only the
 * front one gets keys into the engine.
 */
const typeAtStart = async (page: Page, text: string) => {
  await page.bringToFront();
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.type(text);
};

test("two people edit the same document and see each other's text", async ({ page, browser }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await page.getByRole("link", { name: "hello.docx", exact: true }).click();
  await expectEditorReady(page, errors);
  const url = page.url();
  const fileId = url.split("/").at(-1) as string;

  const ben = await openAs(browser, url, testInfo);

  await typeAtStart(page, "Anna schreibt. ");
  // Changes travel on their own in fast co-editing; Ben's copy has them once his save stores them.
  await expect
    .poll(
      async () => {
        await save(ben.page);
        return paragraphTexts(await storedXml(ben.page, fileId)).join("|");
      },
      { timeout: 30_000, intervals: [1_000] },
    )
    .toContain("Anna schreibt.");

  await typeAtStart(ben.page, "Ben auch. ");
  await expect
    .poll(
      async () => {
        await save(page);
        return paragraphTexts(await storedXml(page, fileId)).join("|");
      },
      { timeout: 30_000, intervals: [1_000] },
    )
    .toContain("Ben auch. Anna schreibt.");
  expect([...errors, ...ben.errors].filter((line) => line.includes("[engine]"))).toEqual([]);
});

test("each sees the other's name over their cursor, and it stays", async ({ page, browser }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await page.getByRole("link", { name: "hello.docx", exact: true }).click();
  await expectEditorReady(page, errors);
  const ben = await openAs(browser, page.url(), testInfo);

  // Anna puts her cursor at the end of the first line; the engine sends it in her next pause.
  await page.bringToFront();
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("End");
  const label = ben.page.getByTestId("cursor-labels").getByText("Anna Berger", { exact: true });
  await expect(label).toBeVisible({ timeout: 30_000 });
  // The engine would take it down after 1.5 s (FOREIGN_CURSOR_LABEL_HIDETIME).
  await ben.page.waitForTimeout(3_000);
  await expect(label).toBeVisible();
  // On top of her cursor, inside the document.
  const box = await label.boundingBox();
  const frame = await ben.page.getByTestId("engine-frame").boundingBox();
  expect(box && frame && box.y > frame.y && box.x > frame.x).toBe(true);

  // When she leaves, her name goes.
  await page.close();
  await expect(label).toBeHidden({ timeout: 30_000 });
  expect([...errors, ...ben.errors].filter((line) => line.includes("[engine]"))).toEqual([]);
});

test("someone who loses the connection waits, reconnects and edits on", async ({
  page,
  browser,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await page.getByRole("link", { name: "hello.docx", exact: true }).click();
  await expectEditorReady(page, errors);
  const url = page.url();
  const fileId = url.split("/").at(-1) as string;

  // Ben's connection runs through the test, so the test can cut it.
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const links: WebSocketRoute[] = [];
  const server = { away: false };
  await context.routeWebSocket(/\/api\/collab\//, (socket) => {
    if (server.away) return void socket.close();
    socket.connectToServer();
    links.push(socket);
  });
  const ben = await context.newPage();
  await signIn(ben, credentialsFor(testInfo));
  const benErrors = collectErrors(ben);
  await ben.goto(url);
  await expectEditorReady(ben, benErrors);

  const status = ben.getByTestId("editor-status");
  const linksBefore = links.length;
  // Direkt vor dem Abriss getippt: Nach der Rückkehr muss es noch gespeichert werden.
  await typeAtStart(ben, "Kurz davor. ");
  server.away = true;
  await (links.at(-1) as WebSocketRoute).close();
  // The engine takes no edits while the others cannot see them; the status line says why.
  await expect(status).toHaveAttribute("data-connected", "false");
  // Länger als die 3,5 Sekunden, nach denen er früher für immer aufgab (#448).
  await ben.waitForTimeout(6_000);
  await expect(status).toHaveAttribute("data-connected", "false");
  server.away = false;
  await expect.poll(() => links.length, { timeout: 15_000 }).toBeGreaterThan(linksBefore);
  await expect(status).toHaveAttribute("data-connected", "true", { timeout: 15_000 });

  await typeAtStart(ben, "Wieder da. ");
  await expect
    .poll(
      async () => {
        await save(page);
        return paragraphTexts(await storedXml(page, fileId)).join("|");
      },
      { timeout: 30_000, intervals: [1_000] },
    )
    .toContain("Wieder da. Kurz davor. Hallo Schreibzeug");
  expect([...errors, ...benErrors].filter((line) => line.includes("[engine]"))).toEqual([]);
});

/**
 * Verliert ab `lose()` die nächste Bestätigung des Relays mit der Verbindung: Die Änderung kommt an, die
 * Antwort nicht, und die Engine schickt sie nach der Rückkehr noch einmal.
 */
const loseAnswer = async (page: Page, awayMs = 0) => {
  const answer = { due: false, lost: false, backAt: 0 };
  await page.context().routeWebSocket(/\/api\/collab\//, (socket) => {
    if (Date.now() < answer.backAt) return void socket.close();
    const link = { cut: false };
    const server = socket.connectToServer();
    server.onMessage((message) => {
      if (link.cut) return;
      if (!answer.due || !String(message).includes('"type":"unSaveLock"')) return socket.send(message);
      Object.assign(answer, { due: false, lost: true, backAt: Date.now() + awayMs });
      link.cut = true;
      void socket.close();
    });
  });
  return {
    lose: () => {
      answer.due = true;
    },
    lost: () => answer.lost,
  };
};

test("reißt die Verbindung vor der Antwort des Relays, steht das Getippte danach nur einmal da", async ({
  page,
  browser,
}, testInfo) => {
  const answer = await loseAnswer(page);
  answer.lose();
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", collectErrors(page));
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await typeAtStart(page, "Einmal. ");
  await expect.poll(answer.lost).toBe(true);
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-connected", "true");
  await page.waitForTimeout(3_000); // die Engine schickt nach dem Beitritt noch einmal
  await ben.page.bringToFront();
  await typeAtStart(ben.page, "Ben. ");
  await save(ben.page);
  const text = paragraphTexts(await storedXml(ben.page, openFileId(ben.page))).join("|");
  expect(text).toContain("Ben. Einmal. Hallo Schreibzeug");
});

test("geht eine Änderung unterwegs verloren, zählt sie nach der Rückkehr, auch wenn sie der letzten gleicht", async ({
  page,
  browser,
}, testInfo) => {
  // Zweimal „Entf“ im „ll“ von „Hallo“ sind zwei gleiche Änderungen; nur die zweite kommt nicht an.
  const saves: string[] = [];
  await page.context().routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const data = JSON.parse(String(message));
      if (data.type === "saveChanges" && data.changes !== "[]") saves.push(data.changes);
      if (saves.length !== 2 || data.type !== "saveChanges") return server.send(message);
      void server.close();
      void socket.close();
    });
  });
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", collectErrors(page));
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Delete");
  await expect.poll(() => saves.length).toBe(1);
  await page.waitForTimeout(1_000); // die Antwort auf das erste ist da
  await page.keyboard.press("Delete");
  await expect.poll(() => saves.length).toBe(3); // die Engine schickt es nach dem Beitritt noch einmal
  expect(saves[1]).toBe(saves[0]);
  await ben.page.bringToFront();
  await typeAtStart(ben.page, "Ben. ");
  await save(ben.page);
  const text = paragraphTexts(await storedXml(ben.page, openFileId(ben.page))).join("|");
  expect(text).toContain("Ben. Hao Schreibzeug");
});

/** Fügt über der ersten Zeile eine ein und liest die Werte der Spalte A (cell/api.js); nur für Tests. */
const insertRowOnTop = async (page: Page) => {
  await goTo(page, "A1");
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  await frame?.evaluate(() => {
    const { Asc } = window as unknown as {
      Asc: { editor: { asc_insertCells(how: number): void }; c_oAscInsertOptions: { InsertRows: number } };
    };
    Asc.editor.asc_insertCells(Asc.c_oAscInsertOptions.InsertRows);
  });
};

const columnA = async (page: Page, rows: number): Promise<string[]> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate((count) => {
    type Sheet = { getCell2(address: string): { getValueWithFormat(): string } };
    const { Asc } = window as unknown as {
      Asc: { editor: { wbModel: { getWorksheet(index: number): Sheet } } };
    };
    const sheet = Asc.editor.wbModel.getWorksheet(0);
    return Array.from({ length: count }, (_, row) => sheet.getCell2(`A${row + 1}`).getValueWithFormat());
  }, rows);
};

test("reißt die Verbindung vor der Antwort des Relays, ist eine eingefügte Zeile danach nur einmal da", async ({
  page,
  browser,
}, testInfo) => {
  const answer = await loseAnswer(page);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Kasse");
  await expectEditorReady(page, errors);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await goTo(page, "A1");
  await page.keyboard.type("Brot");
  await page.keyboard.press("Enter");
  await expect.poll(() => columnA(ben.page, 4)).toEqual(["Brot", "", "", ""]);

  answer.lose();
  await insertRowOnTop(page);
  await expect.poll(answer.lost).toBe(true);
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-connected", "true", {
    timeout: 20_000,
  });
  await page.waitForTimeout(3_000); // die Engine schickt nach dem Beitritt noch einmal
  const late = await openAs(browser, page.url(), testInfo);
  for (const who of [page, ben.page, late.page]) expect(await columnA(who, 4)).toEqual(["", "Brot", "", ""]);
});

test("wird die Sitzung nach einem Neustart nicht fortgesetzt, sagt es die Statuszeile (#288)", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  // Nach dem Trennen nennt das Relay eine andere Version, wie eine neue Sitzung nach einem Neustart.
  const links: WebSocketRoute[] = [];
  let restarted = false;
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    links.push(socket);
    server.onMessage((data) => {
      const message = JSON.parse(String(data));
      const moved = restarted && message.type === "schreibzeug:session";
      socket.send(moved ? JSON.stringify({ ...message, baseVersion: message.baseVersion + 1 }) : data);
    });
  });
  await openOwnFolder(page, testInfo);
  const name = "Protokoll der Besprechung vom Dezember.docx";
  const [mimeType, buffer] = ["application/octet-stream", readFileSync(helloDocx)];
  await page.getByTestId("upload-input").setInputFiles({ name, mimeType, buffer });
  await page.getByRole("link", { name, exact: true }).click();
  await expectEditorReady(page, errors);
  const status = page.getByTestId("editor-status");
  await expect(status).toHaveText("Gespeichert");

  restarted = true;
  await (links.at(-1) as WebSocketRoute).close();
  await expect(status).toHaveText("Seite neu laden", { timeout: 15_000 });
  await expect(page.getByTestId("save-notice")).toHaveText("Seite neu laden: Bearbeiten beendet");
  // Auf einem schmalen Handy verdrängt der lange Dateiname nicht, was zu tun ist.
  await page.setViewportSize({ width: 360, height: 700 });
  const text = status.getByText("Seite neu laden");
  await expect(text).toBeInViewport({ ratio: 1 });
  expect(await text.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test("changes are stored on their own, and everyone sees when they are", async ({
  page,
  browser,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await page.getByRole("link", { name: "hello.docx", exact: true }).click();
  await expectEditorReady(page, errors);
  const url = page.url();
  const fileId = url.split("/").at(-1) as string;
  const ben = await openAs(browser, url, testInfo);

  await typeAtStart(ben.page, "Von selbst. ");
  // Nobody presses "Speichern": Ben's editor stores his change a few seconds after he stops.
  await expect
    .poll(async () => paragraphTexts(await storedXml(page, fileId)).join("|"), {
      timeout: 30_000,
      intervals: [1_000],
    })
    .toContain("Von selbst. Hallo Schreibzeug");
  for (const someone of [page, ben.page]) {
    await expect(someone.getByTestId("editor-status")).toHaveAttribute("data-modified", "false");
    await expect(someone.getByTestId("editor-status")).toHaveText("Gespeichert");
  }
  expect([...errors, ...ben.errors].filter((line) => line.includes("[engine]"))).toEqual([]);
});

/** The texts of a workbook; empty before the first save, as the blank file has none. */
const sharedStrings = (xlsx: Uint8Array): string => {
  try {
    return partXml(xlsx, "xl/sharedStrings.xml");
  } catch {
    return "";
  }
};

test("two people fill the same spreadsheet", async ({ page, browser }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Gemeinsam");
  await expectEditorReady(page, errors);
  const url = page.url();
  const fileId = url.split("/").at(-1) as string;
  const ben = await openAs(browser, url, testInfo);

  const typeInto = async (who: Page, reference: string, text: string) => {
    await who.bringToFront();
    const box = who.frameLocator('[data-testid="engine-frame"]').locator("#name-box");
    await box.fill(reference);
    await box.press("Enter");
    await who.keyboard.type(text);
    await who.keyboard.press("Enter");
  };
  const valueAt = async (who: Page, reference: string) => {
    const frame = who.frameLocator('[data-testid="engine-frame"]');
    await frame.locator("#name-box").fill(reference);
    await frame.locator("#name-box").press("Enter");
    return frame.locator("#ce-cell-content").inputValue();
  };

  await typeInto(page, "A1", "Anna");
  await expect.poll(() => valueAt(ben.page, "A1"), { timeout: 30_000 }).toBe("Anna");
  await typeInto(ben.page, "B1", "Ben");
  await expect.poll(() => valueAt(page, "B1"), { timeout: 30_000 }).toBe("Ben");

  // Stored on its own, with both texts (spreadsheets keep texts in the shared strings).
  await expect
    .poll(async () => sharedStrings(await storedDocx(page, fileId)), {
      timeout: 30_000,
      intervals: [1_000],
    })
    .toMatch(/Anna[\s\S]*Ben|Ben[\s\S]*Anna/);
  expect([...errors, ...ben.errors].filter((line) => line.includes("[engine]"))).toEqual([]);
});

test("two people edit different parts of one slide", async ({ page, browser }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/vortrag.pptx"), "vortrag.pptx");
  await page.getByRole("link", { name: "vortrag.pptx", exact: true }).click();
  await expectEditorReady(page, errors);
  const url = page.url();
  const fileId = url.split("/").at(-1) as string;
  const ben = await openAs(browser, url, testInfo);

  /**
   * Klickt in ein Textfeld der gezeigten Folie (bei einem Anteil ihrer Höhe) und ersetzt seine eine
   * Zeile. Jeder Schritt wartet auf die Engine: Feld in Bearbeitung, Zeile markiert, Text drin.
   */
  const replaceText = async (who: Page, heightShare: number, text: string) => {
    await who.bringToFront();
    const frame = who.getByTestId("engine-frame");
    const box = await frame.boundingBox();
    if (!box) throw new Error("The engine frame is not visible.");
    await frame.click({ position: { x: 260 + (box.width - 260) / 2, y: box.height * heightShare } });
    await expect.poll(() => textBoxState(who)).not.toBeNull();
    await who.keyboard.press("Control+A");
    await expect
      .poll(async () => {
        const state = await textBoxState(who);
        return state !== null && state.selected !== "" && state.selected === state.text;
      })
      .toBe(true);
    await who.keyboard.type(text);
    await expect.poll(() => textBoxState(who)).toEqual({ text, selected: "" });
  };

  await replaceText(page, 0.4, "Annas Titel");
  await replaceText(ben.page, 0.51, "Bens Untertitel");

  await expect
    .poll(async () => partXml(await storedDocx(page, fileId), "ppt/slides/slide1.xml"), {
      timeout: 45_000,
      intervals: [1_000],
    })
    .toMatch(/<a:t>Annas Titel<\/a:t>[\s\S]*<a:t>Bens Untertitel<\/a:t>/);
  expect([...errors, ...ben.errors].filter((line) => line.includes("[engine]"))).toEqual([]);
});

test("an image one person puts in is saved by the other", async ({ page, browser }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await page.getByRole("link", { name: "hello.docx", exact: true }).click();
  await expectEditorReady(page, errors);
  const url = page.url();
  const fileId = url.split("/").at(-1) as string;
  const ben = await openAs(browser, url, testInfo);

  // Ben puts the image in; it reaches Anna by name, and the relay tells her engine where it is.
  const logo = solidPng(80, 40, [20, 90, 200]);
  await typeAtStart(ben.page, "Logo: ");
  await chooseImage(ben.page, () => ben.page.getByRole("button", { name: "Bild einfügen" }).click(), logo);
  await expect.poll(() => imageUrls(page), { timeout: 30_000 }).toHaveLength(1);

  await expect
    .poll(
      async () => {
        await save(page);
        const files = unzipSync(await storedDocx(page, fileId));
        return Object.entries(files).some(
          ([name, bytes]) => name.startsWith("word/media/") && Buffer.from(bytes).equals(Buffer.from(logo)),
        );
      },
      { timeout: 30_000, intervals: [1_000] },
    )
    .toBe(true);
  expect(ben.errors).toEqual([]);
});
