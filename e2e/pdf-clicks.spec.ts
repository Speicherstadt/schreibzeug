import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo, test, type WebSocketRoute } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  openDocument,
  openOwnFolder,
  signIn,
  upload,
} from "./app";

/**
 * Klicks in ein PDF, die warten müssen (packages/editor-core/src/pdf-paint.ts): bis die Engine
 * gezeichnet hat, bis das Relay eine Sperre beantwortet oder bis die Verbindung wieder da ist.
 */

/** Die Mitten zweier Kästchen auf der ersten Seite, in PDF-Punkten von links unten. */
const BOXES = { a: [400, 640], b: [400, 540] } as const;
const NAME_FIELD = [240, 716] as const;

type Pdf = {
  activeForm: { GetFullName(): string } | null;
  widgets: Array<{ GetFullName(): string; IsChecked?(): boolean }>;
  Viewer: { paint(before: null, after: () => void): void };
  CollaborativeEditing: { Get_GlobalLock(): boolean; Is_SingleUser(): boolean };
};
type PdfFrame = { Asc: { editor: { getPDFDoc(): Pdf } } };

const engineFrame = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame;
};

/** Welche Kästchen angekreuzt sind (pdf/src/forms/base/basecheckbox.js). */
const ticked = async (page: Page) =>
  (await engineFrame(page)).evaluate(() =>
    (window as unknown as PdfFrame).Asc.editor
      .getPDFDoc()
      .widgets.filter((widget) => widget.IsChecked?.())
      .map((widget) => widget.GetFullName()),
  );

/** Ob die Engine auf eine Sperre oder die Verbindung wartet (common/CollaborativeEditingBase.js). */
const isLocked = async (page: Page) =>
  (await engineFrame(page)).evaluate(() =>
    (window as unknown as PdfFrame).Asc.editor.getPDFDoc().CollaborativeEditing.Get_GlobalLock(),
  );

/** Das Formularfeld, in das gerade geschrieben wird (pdf/src/document.js activeForm). */
const openField = async (page: Page) =>
  (await engineFrame(page)).evaluate(() =>
    (window as unknown as PdfFrame).Asc.editor.getPDFDoc().activeForm?.GetFullName(),
  );

/** Ob niemand sonst in der Datei ist (common/CollaborativeEditingBase.js). */
const isAlone = async (page: Page) =>
  (await engineFrame(page)).evaluate(() =>
    (window as unknown as PdfFrame).Asc.editor.getPDFDoc().CollaborativeEditing.Is_SingleUser(),
  );

/**
 * Lässt die Engine zweimal zeichnen; danach ist auch dran gewesen, was sich dazwischen neu anstellt.
 * `false`, wenn der zweite Rückruf ausbleibt.
 */
const paintTwice = async (page: Page) =>
  (await engineFrame(page)).evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const { Viewer } = (window as unknown as PdfFrame).Asc.editor.getPDFDoc();
        Viewer.paint(null, () => Viewer.paint(null, () => resolve(true)));
        setTimeout(() => resolve(false), 5_000);
      }),
  );

/** Wo ein Punkt der ersten Seite im Fenster ist (pdf.spec.ts onPage). */
const onPage = async (page: Page, [x, y]: readonly [number, number]) => {
  const box = await page.getByTestId("engine-frame").boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const scale = (box.width - 180 - 40 - 14) / 595;
  return [box.x + 200 + x * scale, box.y + 20 + (842 - y) * scale] as const;
};

const openBoxes = async (page: Page, testInfo: TestInfo) => {
  const pdf = await PDFDocument.load(await readFile(join(import.meta.dirname, "../test-files/formular.pdf")));
  for (const [name, [x, y]] of Object.entries(BOXES))
    pdf
      .getForm()
      .createCheckBox(name)
      .addToPage(pdf.getPage(0), { x: x - 15, y: y - 15, width: 30, height: 30 });
  const path = testInfo.outputPath("formular.pdf");
  await writeFile(path, await pdf.save());
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
};

test("what waits for the drawing is kept when the next drawing is already due", async ({
  page,
}, testInfo) => {
  await openBoxes(page, testInfo);
  // Wie ein Klick, der sich beim Abrufen wieder anstellen muss (pdf/src/document.js OnMouseDown).
  expect(await paintTwice(page)).toBe(true);
});

/** Klickt in Kästchen a, während die Engine zu zweit auf eine Antwort des Relays wartet. */
const tickWhileWaiting = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  // Eine langsame Leitung: Jede Antwort des Relays kommt später.
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => void setTimeout(() => socket.send(message), 400));
  });
  await openBoxes(page, testInfo);
  // Erst zu zweit fragt die Engine nach Sperren.
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ben = await context.newPage();
  await signIn(ben, credentialsFor(testInfo));
  await ben.goto(page.url());
  await expectEditorReady(ben, collectErrors(ben));
  await page.bringToFront();
  await expect.poll(() => isAlone(page)).toBe(false);

  await page.mouse.click(...(await onPage(page, NAME_FIELD)));
  await expect.poll(() => openField(page)).toBe("name");
  await expect.poll(() => isLocked(page)).toBe(false);
  await page.keyboard.type("A");
  await expect.poll(() => isLocked(page), { intervals: [10] }).toBe(true);
  await page.mouse.click(...(await onPage(page, BOXES.a)));
  return context;
};

test("a click that waits for the relay ticks the box it hit", async ({ page, browser }, testInfo) => {
  const context = await tickWhileWaiting(page, browser, testInfo);
  await page.mouse.move(...(await onPage(page, BOXES.b)));
  await expect.poll(() => ticked(page)).toEqual(["a"]);
  await context.close();
});

test("a click that waits for the relay ticks the box it hit after the page scrolled", async ({
  page,
  browser,
}, testInfo) => {
  const context = await tickWhileWaiting(page, browser, testInfo);
  // Vier Schritte zu 45 px: Danach liegt Kästchen b dort, wo a war.
  for (let step = 0; step < 4; step++) await page.mouse.wheel(0, 45);
  await expect.poll(() => ticked(page)).toEqual(["a"]);
  await context.close();
});

test("a click without a connection is not made up for later, somewhere else", async ({ page }, testInfo) => {
  const links: WebSocketRoute[] = [];
  const network = { down: false };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    if (network.down) return void socket.close();
    socket.connectToServer();
    links.push(socket);
  });
  await openBoxes(page, testInfo);
  const status = page.getByTestId("editor-status");
  network.down = true;
  await links.at(-1)?.close();
  await expect(status).toHaveAttribute("data-connected", "false");
  await page.mouse.click(...(await onPage(page, BOXES.a)));
  await page.mouse.move(...(await onPage(page, BOXES.b)));
  network.down = false;
  await expect(status).toHaveAttribute("data-connected", "true", { timeout: 20_000 });
  await expect.poll(() => isLocked(page)).toBe(false);
  await paintTwice(page);
  expect(await ticked(page)).toEqual([]);
});
