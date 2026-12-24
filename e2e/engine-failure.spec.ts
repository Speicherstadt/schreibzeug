import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import {
  collectErrors,
  createFile,
  credentialsFor,
  downloadWithName,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  signIn,
  storedXml,
  upload,
} from "./app";
import { violations } from "./axe";
import { documentXml, paragraphTexts, partXml } from "./docx";
import { callTool, writeToken } from "./mcp";
import { formulaBar, goTo } from "./sheet";

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");
const formular = join(import.meta.dirname, "../test-files/formular.pdf");

/** So lange wartet das Autosave höchstens (editor-core AUTOSAVE_DELAY.fallback), dazu etwas Luft. */
const LONGER_THAN_AUTOSAVE = 19_000;

const engineFrame = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame;
};

/**
 * Ein Fehler im Rahmen der Engine, den niemand fängt: Ihr `window.onerror` meldet ihn als
 * EditingError und stellt sie auf „nur ansehen“ (sdkjs common/apiBase.js sendUnhandledError).
 */
const failEngine = async (page: Page) => {
  const frame = await engineFrame(page);
  await frame.evaluate(() => {
    setTimeout(() => {
      throw new Error("Absichtlicher Fehler (E2E)");
    });
  });
};

const notice = (page: Page) =>
  page.getByRole("alert").filter({ hasText: "Im Editor ist ein Fehler aufgetreten" });

const expectFailed = async (page: Page) => {
  await expect(notice(page)).toBeVisible();
  await expect(page.getByTestId("editor-status")).toHaveText("Fehler im Editor");
  await expect(page.getByRole("button", { name: "Speichern", exact: true })).toHaveCount(0);
};

/** Zählt, wie oft diese Seite von jetzt an eine Version speichert. */
const countSaves = (page: Page) => {
  const saves: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().endsWith("/content")) saves.push(request.url());
  });
  return saves;
};

const reload = async (page: Page, errors: string[]) => {
  await page.getByRole("button", { name: "Neu laden", exact: true }).click();
  await expect(notice(page)).toHaveCount(0);
  await expectEditorReady(page, errors);
};

const downloadCopy = async (page: Page) => {
  const { file, name } = await downloadWithName(page, () =>
    page.getByRole("button", { name: "Kopie herunterladen", exact: true }).click(),
  );
  return { name, bytes: new Uint8Array(await readFile(await file.path())) };
};

const typeAtStart = async (page: Page, text: string) => {
  await page.bringToFront();
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.type(text);
};

/** Der erste Absatz in der Engine einer Seite (word/Editor/Paragraph.js GetText); nur für Tests. */
const firstParagraph = async (page: Page): Promise<string> =>
  (await engineFrame(page)).evaluate(() => {
    type Logic = { Content: { GetText(): string }[] };
    const { editor } = window as unknown as { editor: { WordControl: { m_oLogicDocument: Logic } } };
    return editor.WordControl.m_oLogicDocument.Content[0]?.GetText() ?? "";
  });

/**
 * Tippt am Anfang, bis der Text im Dokument steht: Übernimmt die Engine gerade Änderungen der anderen
 * Person, verwirft sie Tasten, auch ohne jeden Ausfall (common/CollaborativeEditingBase.js
 * OnStart_Load_Objects sperrt so lange).
 */
const typeUntilThere = (page: Page, text: string) =>
  expect(async () => {
    if (!(await firstParagraph(page)).includes(text)) await typeAtStart(page, text);
    expect(await firstParagraph(page)).toContain(text);
  }).toPass({ timeout: 20_000 });

const openAs = async (browser: Browser, url: string, testInfo: TestInfo) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, credentialsFor(testInfo));
  const errors = collectErrors(page);
  await page.goto(url);
  await expectEditorReady(page, errors);
  return page;
};

test("what the other person types after one's engine failed stays in the newest version", async ({
  page,
  browser,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", errors);
  const fileId = openFileId(page);
  const ben = await openAs(browser, page.url(), testInfo);
  const stored = async () => paragraphTexts(await storedXml(ben, fileId)).join("|");

  await typeAtStart(page, "Anna. ");
  await failEngine(page);
  const saves = countSaves(page);
  await typeUntilThere(ben, "Ben. ");
  await expect.poll(stored, { timeout: 30_000, intervals: [500] }).toContain("Ben. ");
  await page.bringToFront();
  await page.keyboard.press("Control+s");
  await page.waitForTimeout(LONGER_THAN_AUTOSAVE);
  expect(await stored()).toContain("Ben. ");
  expect(saves).toEqual([]);
  await expectFailed(page);

  // Neu geladen ist Anna wieder dabei: mit Bens Text, und ihr eigener kommt wieder an.
  await reload(page, errors);
  await typeUntilThere(page, "Wieder da. ");
  await expect.poll(stored, { timeout: 30_000, intervals: [500] }).toMatch(/Wieder da\. .*Ben\. /);
});

test("a spreadsheet stops saving over and over, and the copy has what was typed", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Kasse");
  await expectEditorReady(page, errors);
  await goTo(page, "A1");
  await page.keyboard.type("Anna");
  await page.keyboard.press("Enter");
  await failEngine(page);
  await expectFailed(page);
  const saves = countSaves(page);
  await page.waitForTimeout(8_000);
  expect(saves).toEqual([]);
  // Was nicht gespeichert ist, meldet der Browser weiter vor dem Schließen (save-status.tsx).
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
  const copy = await downloadCopy(page);
  expect(copy.name).toBe("Kasse.xlsx");
  expect(partXml(copy.bytes, "xl/sharedStrings.xml")).toContain("Anna");
  await reload(page, errors);
  await expect(page.getByRole("button", { name: "Speichern", exact: true })).toBeVisible();
});

test("a presentation says that its engine failed and opens again", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Präsentation", "Vortrag");
  await expectEditorReady(page, errors);
  await page.getByRole("toolbar").getByRole("button", { name: "Folie duplizieren", exact: true }).click();
  await expect(page.getByTestId("slide-position")).toHaveText(/von 2$/);
  await failEngine(page);
  await expectFailed(page);
  const copy = await downloadCopy(page);
  expect(copy.name).toBe("Vortrag.pptx");
  expect(partXml(copy.bytes, "ppt/slides/slide2.xml")).toContain("<p:sld");
  await reload(page, errors);
  await expect(page.getByRole("toolbar").first()).toBeVisible();
});

test("a PDF says that its engine failed and opens again", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  await page.getByRole("toolbar").getByRole("button", { name: "Leere Seite einfügen", exact: true }).click();
  await expect(page.getByTestId("pdf-position")).toHaveText(/von 3$/);
  await failEngine(page);
  await expectFailed(page);
  const copy = await downloadCopy(page);
  expect((await PDFDocument.load(copy.bytes)).getPageCount()).toBe(3);
  await reload(page, errors);
  await expect(page.getByRole("toolbar").first()).toBeVisible();
});

/**
 * Was beim Ausfall noch in einer offenen Zelle oder einem Formularfeld steht, hat das Relay nicht:
 * Nur die Kopie rettet es. Vorher klickt die Person noch woanders hin, was die Eingabe in der
 * ausgefallenen Engine sonst verwirft.
 */
test("the copy of a spreadsheet has the cell that was still being typed", async ({
  page,
  browser,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Kasse");
  await expectEditorReady(page, errors);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await goTo(page, "B3");
  await page.keyboard.type("Noch offen");
  await expect(formulaBar(page)).toHaveValue("Noch offen");
  await failEngine(page);
  await expectFailed(page);
  await page.getByTestId("engine-frame").click({ position: { x: 500, y: 400 } });
  const copy = await downloadCopy(page);
  expect(partXml(copy.bytes, "xl/sharedStrings.xml")).toContain("Noch offen");
  await ben.close();
});

test("the copy of a PDF has the form field that was still being typed", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  // Das Feld „Name“ auf der ersten Seite, die auf die Breite rechts der Seitenleiste passt.
  const box = await page.getByTestId("engine-frame").boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const scale = (box.width - 180 - 40 - 14) / 595;
  await page.mouse.click(box.x + 200 + 240 * scale, box.y + 20 + (842 - 716) * scale);
  await page.keyboard.type("Anna Berger", { delay: 80 });
  await failEngine(page);
  await expectFailed(page);
  await page.mouse.click(box.x + 200 + 240 * scale, box.y + 20 + (842 - 516) * scale);
  const copy = await downloadCopy(page);
  const form = (await PDFDocument.load(copy.bytes)).getForm();
  expect(form.getTextField("name").getText()).toBe("Anna Berger");
});

test("the notice works with the keyboard, on a phone and in the dark", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await typeAtStart(page, "Anna. ");
  await failEngine(page);
  await expectFailed(page);

  // Aus dem Dokument führt F6 in die Menüs, Tab von dort zum Hinweis.
  await page.keyboard.press("F6");
  await expect(page.getByRole("menuitem", { name: "Datei" })).toBeFocused();
  const copy = page.getByRole("button", { name: "Kopie herunterladen", exact: true });
  for (let i = 0; i < 8 && !(await copy.evaluate((button) => button === document.activeElement)); i++)
    await page.keyboard.press("Tab");
  await expect(copy).toBeFocused();
  const download = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  const bytes = new Uint8Array(await readFile(await (await download).path()));
  expect(paragraphTexts(documentXml(bytes)).join("|")).toContain("Anna. Hallo Schreibzeug");

  expect(await violations(page, "header")).toEqual([]);
  await page.emulateMedia({ colorScheme: "dark" });
  // Erst wenn die Seite umgestellt hat (public/theme.js), laufen die Übergänge, auf die axe wartet.
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await violations(page, "header")).toEqual([]);
  await page.setViewportSize({ width: 360, height: 740 });
  for (const name of ["Kopie herunterladen", "Neu laden"]) {
    const box = await page.getByRole("button", { name, exact: true }).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 360 && box.height >= 44, name).toBe(true);
  }
});

test("on a phone F6 leads to the notice, which keeps the focus and is readable when the copy fails", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByTestId("engine-frame").click({ position: { x: 100, y: 60 } });
  await failEngine(page);
  await expect(notice(page)).toBeVisible();
  // Menüs und Werkzeugleiste sind hier zugeklappt; Tab gehört dem Dokument.
  await page.keyboard.press("F6");
  const copy = page.getByRole("button", { name: "Kopie herunterladen", exact: true });
  await expect(copy).toBeFocused();
  const download = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  await download;
  await expect(copy).not.toHaveAttribute("aria-disabled", "true");
  await expect(copy).toBeFocused();

  await page.evaluate(() => {
    URL.createObjectURL = () => {
      throw new Error("Kein Speicher");
    };
  });
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "Kein Speicher" })).toBeVisible();
  expect(await violations(page, "header")).toEqual([]);
});

test("a dialog for editing makes way for the notice, and a comment begun stays to be copied", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await typeAtStart(page, "Anna. ");
  await page.keyboard.press("Shift+Home");
  await page.getByRole("button", { name: "Kommentar hinzufügen" }).click();
  const draft = page.getByRole("textbox", { name: "Kommentar zur Auswahl" });
  await draft.fill("Mein langer Kommentar");
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Link einfügen" })).toBeVisible();
  await failEngine(page);
  // Hinter einem modalen Dialog sagt ein Screenreader den Hinweis nicht an.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(notice(page)).toBeVisible();
  await expect(draft).toHaveValue("Mein langer Kommentar");
  await expect(draft).toHaveAttribute("readonly");
  await expect(page.getByRole("button", { name: "Kommentieren", exact: true })).toBeDisabled();
});

test("an assistant gets no more jobs for a document whose engine failed", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", errors);
  const fileId = openFileId(page);
  const token = await writeToken(page.request);
  const outline = async () =>
    (await callTool(page.request, token, "outline", { id: fileId })).content[0]?.text;
  await expect.poll(outline).toContain("Hallo Schreibzeug");
  await failEngine(page);
  await expectFailed(page);
  await expect.poll(outline).toContain("in keinem Tab geöffnet");
});

test("someone who only looks is told as well, and reloads the view", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", errors);
  const fileId = openFileId(page);
  await typeAtStart(page, "Neu. ");
  await expect
    .poll(async () => paragraphTexts(await storedXml(page, fileId)).join("|"), { timeout: 30_000 })
    .toContain("Neu. ");

  await page.goto(`/edit/${fileId}?version=1`);
  await expectEditorReady(page, errors);
  await failEngine(page);
  await expect(notice(page)).toContainText("Lade neu, um die Datei weiter anzusehen.");
  await expect(notice(page)).not.toContainText("Speichern");
  await reload(page, errors);
  await expect(page.getByTestId("editor-status")).toHaveText("Nur ansehen");
  await expect(page.getByRole("region", { name: "Ältere Version" })).toBeVisible();
});
