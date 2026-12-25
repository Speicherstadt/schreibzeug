import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo, type WebSocketRoute } from "@playwright/test";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  openOwnFolder,
  row,
  rowAction,
  rowMenuButton,
  save,
  signUp,
  storedXml,
  upload,
} from "./app";
import { paragraphTexts } from "./docx";
import { pagePoint } from "./pdf-page";
import { test } from "./test";

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");

/**
 * The text the engine shows, read from its document model (word/Editor/DocumentContentBase.js
 * GetText; word/api.js keeps the API on `window.editor`). Only a test looks there.
 */
const documentText = async (page: Page): Promise<string> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    const engine = (
      window as unknown as { editor?: { WordControl: { m_oLogicDocument: { GetText(): string } } } }
    ).editor;
    return engine?.WordControl.m_oLogicDocument.GetText() ?? "";
  });
};

/** A second person, in a browser of their own, with an account of their own. */
const signUpBen = async (browser: Browser, testInfo: TestInfo): Promise<{ page: Page; email: string }> => {
  const own = credentialsFor(testInfo);
  const email = own.email.replace("@", "-ben@");
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signUp(page, { name: "Ben Krämer", email, password: own.password });
  return { page, email };
};

/** Shares the row's folder or file through its dialog. */
const share = async (page: Page, name: string, email: string, role: "Darf bearbeiten" | "Darf ansehen") => {
  await page.getByRole("button", { name: `${name} teilen` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("E-Mail des Kontos").fill(email);
  await dialog.getByLabel("Recht", { exact: true }).selectOption({ label: role });
  await dialog.getByRole("button", { name: "Teilen", exact: true }).click();
  await expect(dialog.locator(`[data-share="${email}"]`)).toContainText("Ben Krämer");
  await dialog.getByRole("button", { name: "Fertig" }).click();
};

/** Annas test folder, with one of the test files in it, shared with Ben. */
const shareFolderWithBen = async (
  page: Page,
  browser: Browser,
  testInfo: TestInfo,
  role: "Darf bearbeiten" | "Darf ansehen",
  file = "hello.docx",
) => {
  const folder = await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files", file), file);
  const ben = await signUpBen(browser, testInfo);
  await page.getByRole("link", { name: "Meine Dateien" }).first().click();
  await share(page, folder, ben.email, role);
  return { folder, ben };
};

test("a folder shared to look at opens read-only for the other person", async ({
  page,
  browser,
}, testInfo) => {
  const { folder, ben } = await shareFolderWithBen(page, browser, testInfo, "Darf ansehen");

  await ben.page.goto("/shared");
  await expect(row(ben.page, folder)).toContainText("von Anna Berger · darf ansehen");
  await ben.page.getByRole("link", { name: folder, exact: true }).click();
  await expect(ben.page.getByRole("navigation", { name: "Pfad" })).toContainText("Für mich freigegeben");
  await expect(ben.page.getByRole("button", { name: "Neu", exact: true })).toHaveCount(0);
  // Who may only look still downloads and copies (into their own files), but renames nothing.
  await rowMenuButton(ben.page, "hello.docx").click();
  const viewMenu = ben.page.getByRole("menu", { name: "Aktionen für hello.docx" });
  await expect(viewMenu.getByRole("menuitem", { name: "Herunterladen" })).toBeVisible();
  await expect(viewMenu.getByRole("menuitem", { name: "Kopie erstellen" })).toBeVisible();
  await expect(viewMenu.getByRole("menuitem", { name: "Umbenennen" })).toHaveCount(0);
  // The copy goes into Ben's own files, not into Anna's folder: the list says where.
  await viewMenu.getByRole("menuitem", { name: "Kopie erstellen" }).click();
  await expect(ben.page.getByTestId("node-table-status")).toHaveText(
    "„hello (Kopie).docx“ in Meine Dateien angelegt",
  );
  await expect(row(ben.page, "hello (Kopie).docx")).toHaveCount(0);

  const errors = collectErrors(ben.page);
  await ben.page.getByRole("link", { name: "hello.docx", exact: true }).click();
  await expectEditorReady(ben.page, errors);
  await expect(ben.page.getByTestId("editor-status")).toHaveText("Nur ansehen");
  await expect(ben.page.getByRole("button", { name: "Speichern", exact: true })).toHaveCount(0);
  await expect(ben.page.getByRole("toolbar")).toHaveCount(0);

  // Anna edits; Ben's read-only engine follows along (a live viewer, common/apiBase.js).
  const annaErrors = collectErrors(page);
  await page.goto(ben.page.url());
  await expectEditorReady(page, annaErrors);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("Anna schreibt. ");
  await expect.poll(() => documentText(ben.page), { timeout: 30_000 }).toContain("Anna schreibt.");
});

/**
 * Was die Engine von einem PDF zeigt: den Text der Formularfelder „name“ und „ort“, ob ein Feld offen
 * ist, und die Notizen (pdf/src/document.js GetField, activeForm, annots); nur für Tests.
 */
const pdfState = async (
  page: Page,
): Promise<{ name: string; ort: string; open: boolean; notes: string[]; steps: number }> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    const win = window as unknown as {
      Asc: {
        editor: {
          getPDFDoc(): {
            GetField(name: string): { GetValue(): string };
            activeForm?: object | null;
            annots: Array<{ GetContents(): string }>;
          };
        };
      };
      AscCommon: { History: { Points: unknown[] } };
    };
    const doc = win.Asc.editor.getPDFDoc();
    return {
      name: doc.GetField("name").GetValue(),
      ort: doc.GetField("ort").GetValue(),
      open: Boolean(doc.activeForm),
      notes: doc.annots.map((annot) => annot.GetContents()),
      steps: win.AscCommon.History.Points.length,
    };
  });
};

/** Klickt auf einen Punkt der ersten Seite eines PDFs. */
const clickPage = async (page: Page, x: number, y: number) => {
  const point = await pagePoint(page, x, y);
  await page.mouse.click(point.x, point.y);
};

/** Das Feld „name“ in formular.pdf. */
const clickNameField = (page: Page) => clickPage(page, 240, 716);

/** Das Feld „ort“ darunter. */
const clickOrtField = (page: Page) => clickPage(page, 240, 698);

/**
 * Verlässt das Feld: Solange eins offen ist, sendet die Engine nichts (pdf/api.js _autoSaveInner).
 * Einen Klick gleich nach dem Tippen kann sie verwerfen; dann noch einmal.
 */
const leaveField = (page: Page) =>
  expect(async () => {
    await clickPage(page, 500, 790);
    expect((await pdfState(page)).open).toBe(false);
  }).toPass();

test("someone who may only look at a PDF sees what others fill in and note, and changes nothing", async ({
  page,
  browser,
}, testInfo) => {
  const { folder, ben } = await shareFolderWithBen(page, browser, testInfo, "Darf ansehen", "formular.pdf");
  await page.getByRole("link", { name: folder, exact: true }).click();
  const annaErrors = collectErrors(page);
  await page.getByRole("link", { name: "formular.pdf", exact: true }).click();
  await expectEditorReady(page, annaErrors);
  // Was vor Ben da ist, bekommt er beim Öffnen aus dem Verlauf der Sitzung.
  await clickNameField(page);
  await page.keyboard.type("Anna");
  await leaveField(page);

  const errors = collectErrors(ben.page);
  await ben.page.goto(page.url());
  await expectEditorReady(ben.page, errors);
  await expect(ben.page.getByTestId("editor-status")).toHaveText("Nur ansehen");
  await expect.poll(() => pdfState(ben.page)).toMatchObject({ name: "Anna" });

  // Und was danach kommt, ohne neu zu laden.
  await page.bringToFront();
  await clickNameField(page);
  await page.keyboard.press("Control+End");
  await page.keyboard.type("!");
  await leaveField(page);
  await page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Notiz", exact: true })
    .click();
  await page.getByLabel("Notiz zur Seite").fill("Bitte bis Freitag");
  await page.getByRole("complementary").getByRole("button", { name: "Kommentieren", exact: true }).click();
  await expect
    .poll(() => pdfState(ben.page), { timeout: 30_000 })
    .toMatchObject({ name: "Anna!", notes: ["Bitte bis Freitag"] });

  // Ben tippt, löscht und nimmt zurück: Nichts davon ändert das PDF, bei ihm nicht und bei Anna nicht.
  // Auch im Feld „ort“: „name“ trägt bei Ben noch Annas Sperre, solange sie allein bearbeitet; dort
  // scheiterte das Tippen schon daran.
  await ben.page.bringToFront();
  const seen = await pdfState(ben.page);
  const keys = ["Backspace", "Delete", "Control+A", "Control+B", "Control+Z", "Control+Y", "Alt+Equal"];
  for (const clickField of [clickNameField, clickOrtField]) {
    await clickField(ben.page);
    await ben.page.keyboard.type("Ben");
    for (const key of keys) await ben.page.keyboard.press(key);
    await leaveField(ben.page);
  }
  expect(await pdfState(ben.page)).toEqual(seen);
  expect(await pdfState(page)).toMatchObject({ name: "Anna!", notes: ["Bitte bis Freitag"] });
  expect([...errors, ...annaErrors].filter((line) => line.includes("[engine]"))).toEqual([]);
});

test("someone who only looks at a PDF follows an undo that something new comes right after", async ({
  page,
  browser,
}, testInfo) => {
  const { folder, ben } = await shareFolderWithBen(page, browser, testInfo, "Darf ansehen", "formular.pdf");
  await page.getByRole("link", { name: folder, exact: true }).click();
  const annaErrors = collectErrors(page);
  await page.getByRole("link", { name: "formular.pdf", exact: true }).click();
  await expectEditorReady(page, annaErrors);
  const errors = collectErrors(ben.page);
  await ben.page.goto(page.url());
  await expectEditorReady(ben.page, errors);

  const tool = (name: string) =>
    page.getByRole("toolbar", { name: "PDF-Werkzeuge" }).getByRole("button", { name, exact: true });
  await page.bringToFront();
  await tool("Leere Seite einfügen").click();
  await expect(ben.page.getByTestId("pdf-position")).toHaveText("Seite 1 von 3");

  // Beides geht in einer Nachricht ans Relay: Die Engine sendet etwa einmal in der Sekunde.
  await tool("Rückgängig").click();
  await tool("Notiz").click();
  await page.getByLabel("Notiz zur Seite").fill("Doch keine Seite");
  await page.getByRole("complementary").getByRole("button", { name: "Kommentieren", exact: true }).click();
  await expect
    .poll(() => pdfState(ben.page), { timeout: 30_000 })
    .toMatchObject({ notes: ["Doch keine Seite"] });
  await expect(ben.page.getByTestId("pdf-position")).toHaveText("Seite 1 von 2");
  expect([...errors, ...annaErrors].filter((line) => line.includes("[engine]"))).toEqual([]);
});

test("a copy of a file shared from the owner's top level says it landed in one's own files", async ({
  page,
  browser,
}, testInfo) => {
  // Anna's file lies directly in "Meine Dateien" (no parent folder), shared with Ben to look at.
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, helloDocx, "hello.docx");
  const ben = await signUpBen(browser, testInfo);
  await share(page, "hello.docx", ben.email, "Darf ansehen");

  // Ben copies it from "Für mich freigegeben": the copy goes into his own files, not next to the
  // original (server repository.ts copyFile), and the list must say so.
  await ben.page.goto("/shared");
  await rowAction(ben.page, "hello.docx", "Kopie erstellen");
  await expect(ben.page.getByTestId("node-table-status")).toHaveText(
    "„hello (Kopie).docx“ in Meine Dateien angelegt",
  );
});

test("someone a folder is shared with to edit changes a document in it", async ({
  page,
  browser,
}, testInfo) => {
  const { folder, ben } = await shareFolderWithBen(page, browser, testInfo, "Darf bearbeiten");

  await ben.page.goto("/shared");
  await ben.page.getByRole("link", { name: folder, exact: true }).click();
  // An editor may rename, but moving, sharing and the trash stay with the owner.
  await rowMenuButton(ben.page, "hello.docx").click();
  const editMenu = ben.page.getByRole("menu", { name: "Aktionen für hello.docx" });
  await expect(editMenu.getByRole("menuitem", { name: "Umbenennen" })).toBeVisible();
  await expect(editMenu.getByRole("menuitem", { name: "Verschieben" })).toHaveCount(0);
  await expect(editMenu.getByRole("menuitem", { name: "In den Papierkorb" })).toHaveCount(0);
  await ben.page.keyboard.press("Escape");

  const errors = collectErrors(ben.page);
  await ben.page.getByRole("link", { name: "hello.docx", exact: true }).click();
  await expectEditorReady(ben.page, errors);
  const fileId = ben.page.url().split("/").at(-1) as string;
  await ben.page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await ben.page.keyboard.press("Control+Home");
  await ben.page.keyboard.type("Ben war hier. ");
  await save(ben.page);

  // Anna reads her own file, which now holds Ben's text.
  expect(paragraphTexts(await storedXml(page, fileId)).join("|")).toContain("Ben war hier.");
});

test("someone without an account follows a link, signs up and gets the folder", async ({
  page,
  browser,
}, testInfo) => {
  const folder = await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await page.getByRole("link", { name: "Meine Dateien" }).first().click();
  await page.getByRole("button", { name: `${folder} teilen` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Recht des Links").selectOption({ label: "Darf bearbeiten" });
  await dialog.getByRole("button", { name: "Link erstellen" }).click();
  const url = await dialog.getByLabel("Link", { exact: true }).inputValue();
  expect(url).toMatch(/\/invite\/[\w-]{32}$/);

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ben = await context.newPage();
  await ben.goto(url);
  await expect(ben.getByTestId("invitation")).toHaveText(
    `Anna Berger teilt den Ordner „${folder}“ mit dir. Du darfst bearbeiten.`,
  );
  await ben.getByRole("link", { name: "Konto anlegen" }).click();
  const email = credentialsFor(testInfo).email.replace("@", "-link@");
  await ben.getByLabel("Name").fill("Ben Krämer");
  await ben.getByLabel("E-Mail").fill(email);
  await ben.getByLabel("Passwort").fill("geheim-genug");
  await ben.getByRole("button", { name: "Konto anlegen" }).click();
  await ben.getByRole("button", { name: "Einladung annehmen" }).click();
  await expect(ben.getByRole("heading", { level: 1 })).toHaveText(folder);
  await expect(row(ben, "hello.docx")).toBeVisible();

  // The owner sees Ben among the people the folder is shared with.
  await page.reload();
  await page.getByRole("button", { name: `${folder} teilen` }).click();
  await expect(page.getByRole("dialog").locator(`[data-share="${email}"]`)).toContainText("Ben Krämer");
});

test("wer nur ansieht, ist nach einem kurzen Abriss wieder da, auch wenn vorher alles zurückgenommen wurde", async ({
  page,
  browser,
}, testInfo) => {
  const { folder, ben } = await shareFolderWithBen(page, browser, testInfo, "Darf ansehen");
  const links: WebSocketRoute[] = [];
  await ben.page.routeWebSocket(/\/api\/collab\//, (socket) => {
    socket.connectToServer();
    links.push(socket);
  });
  await ben.page.goto("/shared");
  await ben.page.getByRole("link", { name: folder, exact: true }).click();
  await ben.page.getByRole("link", { name: "hello.docx", exact: true }).click();
  await expectEditorReady(ben.page, collectErrors(ben.page));

  await page.goto(ben.page.url());
  await expectEditorReady(page, collectErrors(page));
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("X");
  await expect.poll(() => documentText(ben.page), { timeout: 30_000 }).toContain("XHallo");
  await page.keyboard.press("Control+z");
  await expect.poll(() => documentText(ben.page), { timeout: 30_000 }).not.toContain("XHallo");

  const status = ben.page.getByTestId("editor-status");
  await links.at(-1)?.close();
  await expect.poll(() => links.length, { timeout: 15_000 }).toBeGreaterThan(1);
  await ben.page.waitForTimeout(4_000);
  await expect(status).toHaveText("Nur ansehen");
  await page.keyboard.type("Y");
  await expect.poll(() => documentText(ben.page), { timeout: 30_000 }).toContain("YHallo");
});
