import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { devices, expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFDocument, PDFString } from "pdf-lib";
import { collectErrors, openDocument, openFileId, openOwnFolder, save, storedDocx, upload } from "./app";

/**
 * Langer Druck auf Feld oder Notiz eines PDFs, bei dem sich der Finger ein wenig bewegt (#340). Die
 * Engine erkennt Berührung am Gerät an der Kennung des Browsers (common/browser.js), auch in Chromium.
 */

const { defaultBrowserType: _, ...ANDROID } = devices["Pixel 7"] as (typeof devices)[string];

const NOTE = "Stimmt der Ort?";

const engineFrame = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame;
};

type Pdf = {
  activeForm: { GetFullName(): string } | null;
  annots: Array<{
    GetContents(): string;
    GetPage(): number;
    GetRect(): [left: number, top: number, right: number, bottom: number];
  }>;
  Viewer: {
    getPageByCoords(x: number, y: number): { x: number; y: number; index: number } | null;
    getPageFieldByCoords(x: number, y: number, page: number): { GetFullName(): string } | null;
  };
};
type EngineWindow = { Asc: { editor: { getPDFDoc(): Pdf } } };

/** Das Feld, in das gerade geschrieben wird (pdf/src/document.js activeForm); nur für Tests. */
const openField = async (page: Page) =>
  (await engineFrame(page)).evaluate(() =>
    (window as unknown as EngineWindow).Asc.editor.getPDFDoc().activeForm?.GetFullName(),
  );

/** Wo ein Feld (Name) oder eine Notiz (Text) im Fenster ist: Die Engine sagt, was an einer Stelle liegt (pdf/src/viewer.js). */
const pointOf = async (page: Page, name: string) => {
  const box = await page.getByTestId("engine-frame").boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const inFrame = await (await engineFrame(page)).evaluate((target) => {
    const { Viewer, annots } = (window as unknown as EngineWindow).Asc.editor.getPDFDoc();
    const note = annots.find((it) => it.GetContents() === target);
    const onNote = (at: { x: number; y: number; index: number }) => {
      if (note?.GetPage() !== at.index) return false;
      const [left, top, right, bottom] = note.GetRect();
      return at.x > left && at.x < right && at.y > top && at.y < bottom;
    };
    const hits: Array<{ x: number; y: number }> = [];
    for (let y = 0; y < window.innerHeight; y += 3)
      for (let x = 0; x < window.innerWidth; x += 3) {
        const at = Viewer.getPageByCoords(x, y);
        if (!at) continue;
        if (onNote(at) || Viewer.getPageFieldByCoords(at.x, at.y, at.index)?.GetFullName() === target)
          hits.push({ x, y });
      }
    return hits[Math.floor(hits.length / 2)];
  }, name);
  if (!inFrame) throw new Error(`${name} is not in view.`);
  return { x: box.x + inFrame.x, y: box.y + inFrame.y };
};

/** Hält den Finger so lange auf Feld oder Notiz und bewegt ihn dann um `move` Pixel, bevor er ihn hebt. */
const press = async (page: Page, target: string, { hold, move }: { hold: number; move: number }) => {
  const { x, y } = await pointOf(page, target);
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await page.waitForTimeout(hold);
  if (move > 0) {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x + move, y }],
    });
    await page.waitForTimeout(50);
  }
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
};

const tap = (page: Page, field: string) => press(page, field, { hold: 80, move: 0 });

/** Ab 750 ms wird aus einer kleinen Bewegung das Verschieben des Cursors (mobileTouchManagerBase.js ReadingGlassTime). */
const longPress = (page: Page, target: string, move: number) => press(page, target, { hold: 900, move });

/** formular.pdf mit einem Kombifeld „farbe“, in das man auch frei schreiben kann, und einer Notiz. */
const openForm = async (page: Page, testInfo: TestInfo) => {
  const pdf = await PDFDocument.load(await readFile(join(import.meta.dirname, "../test-files/formular.pdf")));
  const colour = pdf.getForm().createDropdown("farbe");
  colour.addOptions(["rot", "blau"]);
  colour.enableEditing();
  colour.addToPage(pdf.getPage(0), { x: 130, y: 600, width: 220, height: 30 });
  const note = {
    Type: "Annot",
    Subtype: "Text",
    Rect: [320, 660, 344, 684],
    F: 4,
    Contents: PDFString.of(NOTE),
  };
  pdf.getPage(0).node.addAnnot(pdf.context.register(pdf.context.obj(note)));
  const path = testInfo.outputPath("formular.pdf");
  await writeFile(path, await pdf.save());
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  return { errors, fileId: openFileId(page) };
};

const engineErrors = (errors: string[]) => errors.filter((line) => line.includes("[engine]"));

test.describe("on a phone", () => {
  test.use(ANDROID);

  for (const { field, kind } of [
    { field: "name", kind: "text field" },
    { field: "farbe", kind: "combo box" },
  ])
    test(`a long press that moves a little on a ${kind} leaves the PDF editable`, async ({
      page,
    }, testInfo) => {
      const { errors } = await openForm(page, testInfo);
      await longPress(page, field, 3);
      await expect.poll(() => openField(page)).toBe(field);
      // Wo das Menü stehen soll, fragt die Engine erst 500 ms später (SendShowContextMenu).
      await page.waitForTimeout(700);
      expect(engineErrors(errors)).toEqual([]);
      await tap(page, "ort");
      await expect.poll(() => openField(page)).toBe("ort");
    });

  test("a long press that moves a little on a note leaves the PDF editable", async ({ page }, testInfo) => {
    const { errors } = await openForm(page, testInfo);
    await longPress(page, NOTE, 3);
    await page.waitForTimeout(700);
    expect(engineErrors(errors)).toEqual([]);
    await tap(page, "ort");
    await expect.poll(() => openField(page)).toBe("ort");
  });
});

test.describe("on a tablet", () => {
  test.use({ ...ANDROID, viewport: { width: 820, height: 1180 } });

  test("after a long press that moves a little, the next field is filled in and saved", async ({
    page,
  }, testInfo) => {
    const { errors, fileId } = await openForm(page, testInfo);
    await longPress(page, "name", 3);
    await page.waitForTimeout(700);
    await tap(page, "ort");
    await expect.poll(() => openField(page)).toBe("ort");
    // Nach einem Tipp ist das Eingabefeld kurz schreibgeschützt (common/text_input2.js preventVirtualKeyboard).
    await expect(page.getByTestId("engine-frame").contentFrame().locator("#area_id")).toBeEditable();
    await page.keyboard.type("Kiel");
    await save(page);
    const form = (await PDFDocument.load(await storedDocx(page, fileId))).getForm();
    expect(form.getTextField("ort").getText()).toBe("Kiel");
    expect(engineErrors(errors)).toEqual([]);
  });
});
