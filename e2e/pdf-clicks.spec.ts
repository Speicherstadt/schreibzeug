import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, type TestInfo, type WebSocketRoute } from "@playwright/test";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  openDocument,
  openOwnFolder,
  signIn,
  upload,
} from "./app";
import { pagePoint } from "./pdf-page";
import { test } from "./test";

/**
 * Klicks in ein PDF, die warten müssen (packages/editor-core/src/pdf-paint.ts): bis die Engine
 * gezeichnet hat, bis das Relay eine Sperre beantwortet oder bis die Verbindung wieder da ist.
 */

/** Die Mitten zweier Kästchen auf der ersten Seite, in PDF-Punkten von links unten. */
const BOXES = { a: [400, 640], b: [400, 540] } as const;
const NAME_FIELD = [240, 716] as const;
const CITY_FIELD = [240, 698] as const;
const EMPTY = [500, 790] as const;

type Pdf = {
  activeForm: { GetFullName(): string } | null;
  widgets: Array<{ GetFullName(): string; IsChecked?(): boolean; GetValue(): string }>;
  Viewer: { paint(before: null, after: () => void): void; canInteract(): boolean };
  fontLoader: { isFontLoadInProgress(): boolean };
  CollaborativeEditing: { Get_GlobalLock(): boolean; Is_SingleUser(): boolean };
  IsSelectionLocked(type: number, pages: number[]): boolean;
};
type PdfFrame = {
  Asc: { editor: { getPDFDoc(): Pdf } };
  AscDFH: { historydescription_Pdf_EditPage: number };
};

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

/**
 * Holt beim Relay die Sperre für die zweite Seite, wie bevor jemand sie bearbeitet (pdf/src/document.js
 * IsSelectionLocked). Ein Formular auszufüllen fragt nach keiner (pdf-form-together.ts).
 */
const askForLock = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    const { Asc, AscDFH } = window as unknown as PdfFrame;
    Asc.editor.getPDFDoc().IsSelectionLocked(AscDFH.historydescription_Pdf_EditPage, [1]);
  });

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

/** Wo ein Punkt der ersten Seite im Fenster ist, wie page.mouse ihn nimmt. */
const onPage = async (page: Page, [x, y]: readonly [number, number]) => {
  const point = await pagePoint(page, x, y);
  return [point.x, point.y] as const;
};

/** Lädt ein PDF hoch und öffnet es. */
const openPdf = async (page: Page, testInfo: TestInfo, pdf: Uint8Array) => {
  const path = testInfo.outputPath("formular.pdf");
  await writeFile(path, pdf);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
};

const openBoxes = async (page: Page, testInfo: TestInfo) => {
  const pdf = await PDFDocument.load(await readFile(join(import.meta.dirname, "../test-files/formular.pdf")));
  for (const [name, [x, y]] of Object.entries(BOXES))
    pdf
      .getForm()
      .createCheckBox(name)
      .addToPage(pdf.getPage(0), { x: x - 15, y: y - 15, width: 30, height: 30 });
  await openPdf(page, testInfo, await pdf.save());
};

test("what waits for the drawing is kept when the next drawing is already due", async ({
  page,
}, testInfo) => {
  await openBoxes(page, testInfo);
  // Wie ein Klick, der sich beim Abrufen wieder anstellen muss (pdf/src/document.js OnMouseDown).
  expect(await paintTwice(page)).toBe(true);
});

test("a click while the relay has not answered a lock hits nothing, also not where the mouse went", async ({
  page,
  browser,
}, testInfo) => {
  // Eine langsame Leitung: Jede Antwort des Relays kommt später, lange nach dem nächsten Zeichnen.
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => void setTimeout(() => socket.send(message), 1_000));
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
  await askForLock(page);
  expect(await isLocked(page)).toBe(true);
  await page.mouse.click(...(await onPage(page, BOXES.a)));
  await page.mouse.move(...(await onPage(page, BOXES.b)));
  await expect.poll(() => isLocked(page)).toBe(false);
  expect(await paintTwice(page)).toBe(true);
  expect(await ticked(page)).toEqual([]);
  // Danach zählt schon der erste Klick wieder, auch aus dem offenen Feld heraus.
  await page.mouse.click(...(await onPage(page, BOXES.b)));
  await expect.poll(() => ticked(page)).toEqual(["b"]);
  await context.close();
});

const CITY = "Anna Berger aus Hamburg";

/** Ein leeres Feld „name“ und „ort“ mit Text in Calibri, dessen Schrift erst beim Klick lädt. */
const formInCalibri = async () => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const form = pdf.getForm();
  form.createTextField("name").addToPage(sheet, { x: 70, y: 700, width: 400, height: 30 });
  const city = form.createTextField("ort");
  city.setText(CITY);
  city.addToPage(sheet, { x: 70, y: 640, width: 400, height: 30 });
  await pdf.flush();
  form.updateFieldAppearances();
  const calibri = { Type: "Font", Subtype: "TrueType", BaseFont: "Calibri", Encoding: "WinAnsiEncoding" };
  const fonts = {
    Calibri: pdf.context.register(pdf.context.obj(calibri)),
    Helvetica: form.getDefaultFont().ref,
  };
  form.acroForm.dict.set(PDFName.of("DR"), pdf.context.obj({ Font: fonts }));
  for (const { dict } of [city.acroField, ...city.acroField.getWidgets()])
    dict.set(PDFName.of("DA"), PDFString.of("/Calibri 18 Tf 0 g"));
  return pdf.save({ updateFieldAppearances: false });
};

/** Was im Feld „ort“ steht, ob noch eine Schrift lädt und ob die Engine Klicks annimmt (pdf/src/viewer.js). */
const cityField = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    const pdf = (window as unknown as PdfFrame).Asc.editor.getPDFDoc();
    return {
      text: pdf.widgets.find((widget) => widget.GetFullName() === "ort")?.GetValue(),
      isLoading: pdf.fontLoader.isFontLoadInProgress(),
      isReady: pdf.Viewer.canInteract(),
    };
  });

test("a click into a field whose font still loads puts the cursor where it was made", async ({
  page,
}, testInfo) => {
  await openPdf(page, testInfo, await formInCalibri());
  await page.mouse.click(...(await onPage(page, [200, 715])));
  await expect.poll(() => openField(page)).toBe("name");
  await page.keyboard.type("A");
  await expect.poll(async () => (await cityField(page)).isReady).toBe(true);
  await page.route(/\/fonts\//, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.continue();
  });
  // Das Verlassen von „name“ zeichnet, während die Schrift von „ort“ lädt; die Maus geht weiter.
  await page.mouse.click(...(await onPage(page, [73, 655])));
  expect((await cityField(page)).isLoading).toBe(true);
  await page.mouse.move(...(await onPage(page, [440, 655])));
  await expect.poll(() => openField(page)).toBe("ort");
  await expect.poll(async () => (await cityField(page)).isReady).toBe(true);
  await page.keyboard.type("X");
  await expect.poll(async () => (await cityField(page)).text).toBe(`X${CITY}`);
});

/** Schreibt „X“, sobald ein Feld offen ist, und sagt, in welchem es steht. */
const typeIntoOpenField = async (page: Page) => {
  await expect.poll(() => openField(page)).toBeTruthy();
  await expect.poll(async () => (await cityField(page)).isReady).toBe(true);
  await page.keyboard.type("X");
  const written = async () =>
    (await engineFrame(page)).evaluate(() =>
      (window as unknown as PdfFrame).Asc.editor
        .getPDFDoc()
        .widgets.filter((widget) => widget.GetValue()?.includes("X"))
        .map((widget) => widget.GetFullName()),
    );
  await expect.poll(async () => (await written()).length).toBe(1);
  return written();
};

test("a click into a field whose font still loads does not open the one the mouse went to", async ({
  page,
}, testInfo) => {
  await openPdf(page, testInfo, await formInCalibri());
  await page.route(/\/fonts\//, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.continue();
  });
  await page.mouse.click(...(await onPage(page, [200, 655])));
  expect((await cityField(page)).isLoading).toBe(true);
  await page.mouse.move(...(await onPage(page, [200, 715])));
  expect(await typeIntoOpenField(page)).toEqual(["ort"]);
});

test("a click while the engine keeps drawing does not open the field the mouse went to", async ({
  page,
}, testInfo) => {
  await openPdf(page, testInfo, await readFile(join(import.meta.dirname, "../test-files/formular.pdf")));
  // Die Schriften vorab laden, damit nur das Zeichnen den Klick aufhält.
  await page.mouse.click(...(await onPage(page, NAME_FIELD)));
  await expect.poll(() => openField(page)).toBe("name");
  await page.mouse.click(...(await onPage(page, EMPTY)));
  await expect.poll(() => openField(page)).toBeUndefined();
  await expect.poll(async () => (await cityField(page)).isReady).toBe(true);
  const [from, to] = [await onPage(page, NAME_FIELD), await onPage(page, CITY_FIELD)];
  await (await engineFrame(page)).evaluate(() => {
    const { Viewer } = (window as unknown as PdfFrame).Asc.editor.getPDFDoc();
    const end = Date.now() + 600;
    const draw = () => Viewer.paint(null, () => {});
    const timer = setInterval(() => (Date.now() > end ? clearInterval(timer) : draw()), 1);
    draw();
  });
  await page.mouse.click(...from);
  await page.mouse.move(...to);
  expect(await typeIntoOpenField(page)).toEqual(["name"]);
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
