import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFString } from "pdf-lib";
import {
  collectErrors,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { partXml } from "./docx";
import { formulaBar, goTo } from "./sheet";

/**
 * Die Tastenkürzel der Engine in Präsentation, Tabelle und PDF (docs/internals/engine-interface.md „Keyboard
 * shortcuts“, #221). Die des Texteditors prüfen die Specs zu Word.
 */

const open = async (page: Page, testInfo: TestInfo, name: string) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files", name), name);
  await openDocument(page, name, errors);
  return { errors, fileId: openFileId(page) };
};

const engineErrors = (errors: string[]) => errors.filter((line) => line.includes("[engine]"));

const frameBox = async (page: Page) => {
  const box = await page.getByTestId("engine-frame").boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  return box;
};

const boldButton = (page: Page) => page.getByRole("button", { name: "Fett", exact: true });

/** Speichert, was gerade geändert ist, und zeigt danach die Version davor (`?version=1`, nur ansehen). */
const openFirstVersion = async (page: Page, fileId: string, errors: string[]) => {
  await save(page);
  await page.goto(`/edit/${fileId}?version=1`);
  await expectEditorReady(page, errors);
  await expect(page.getByTestId("editor-status")).toHaveText("Nur ansehen");
};

const engineFrame = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame;
};

/** Wie viele Schritte die Engine in ihrer History hat (common/History.js); nur für Tests. */
const historySteps = async (page: Page): Promise<number> =>
  (await engineFrame(page)).evaluate(
    () =>
      (window as unknown as { AscCommon: { History: { Points: unknown[] } } }).AscCommon.History.Points
        .length,
  );

/**
 * Wirft im Frame einen Fehler, den niemand fängt: Die Engine trennt darauf die Verbindung und stellt
 * auf „nur ansehen“ (common/apiBase.js sendUnhandledError), auch bei jemandem, der bearbeiten darf.
 */
const failEngine = async (page: Page) => {
  const frame = await engineFrame(page);
  await frame.evaluate(() => {
    setTimeout(() => {
      throw new Error("Fehler aus dem Test");
    });
  });
  const isViewMode = () =>
    frame.evaluate(
      () => (window as unknown as { Asc: { editor: { isViewMode: boolean } } }).Asc.editor.isViewMode,
    );
  await expect.poll(isViewMode).toBe(true);
};

test.describe("presentation", () => {
  /** Klickt in den Titel der gezeigten Folie (presentation.spec.ts editTitle). */
  const clickTitle = async (page: Page) => {
    const box = await frameBox(page);
    await page.mouse.click(box.x + 260 + (box.width - 260) / 2, box.y + box.height * 0.4);
  };

  test("Strg+A, Strg+B and Strg+Z work in a title", async ({ page }, testInfo) => {
    const { errors, fileId } = await open(page, testInfo, "vortrag.pptx");
    await clickTitle(page);
    await page.keyboard.press("Control+A");
    await page.keyboard.type("Neuer Titel");
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Control+B");
    await expect(boldButton(page)).toHaveAttribute("aria-pressed", "true");
    // Genau ein Schritt zurück: fett ist weg, der Text bleibt.
    await page.keyboard.press("Control+Z");
    await expect(boldButton(page)).toHaveAttribute("aria-pressed", "false");
    await save(page);

    const xml = partXml(await storedDocx(page, fileId), "ppt/slides/slide1.xml");
    expect(xml).toContain("<a:t>Neuer Titel</a:t>");
    expect(xml).not.toContain("Lagerverwaltung");
    expect(engineErrors(errors)).toEqual([]);
  });

  test("no shortcut changes an older version, which is only shown", async ({ page }, testInfo) => {
    const { errors, fileId } = await open(page, testInfo, "vortrag.pptx");
    await page.getByRole("button", { name: "Folie duplizieren" }).click();
    await openFirstVersion(page, fileId, errors);
    await clickTitle(page);
    // Strg+E und Strg+Alt+E prüfen in der Engine das Recht zu bearbeiten nicht.
    for (const keys of ["Control+E", "Control+Alt+E", "Control+B", "Control+D"]) {
      await page.keyboard.press(keys);
    }
    await expect(page.getByTestId("slide-position")).toHaveText("Folie 1 von 3");
    expect(await historySteps(page)).toBe(0);
    expect(engineErrors(errors)).toEqual([]);
  });

  test("no shortcut changes a slide once the engine has given up on an error", async ({ page }, testInfo) => {
    await open(page, testInfo, "vortrag.pptx");
    await clickTitle(page);
    await failEngine(page);
    // Ein € stünde in der Folie, die App zeigte „Gespeichert“, und nach dem Neuladen wäre es weg.
    for (const keys of ["Control+Alt+E", "Control+E"]) await page.keyboard.press(keys);
    expect(await historySteps(page)).toBe(0);
  });
});

test.describe("spreadsheet", () => {
  /** Eine Zelle mitten im Blatt; das Namensfeld nähme den Fokus, den die Leiste der Version hält. */
  const cellPoint = async (page: Page): Promise<[number, number]> => {
    const box = await frameBox(page);
    return [box.x + 120, box.y + 200];
  };

  test("Strg+A, Strg+B and Strg+Z work in the cells", async ({ page }, testInfo) => {
    const { errors } = await open(page, testInfo, "preise.xlsx");
    await goTo(page, "H20");
    await page.keyboard.type("Neu");
    await page.keyboard.press("Enter");
    await goTo(page, "H20");
    await expect(formulaBar(page)).toHaveValue("Neu");
    await page.keyboard.press("Control+B");
    await expect(boldButton(page)).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Control+Z");
    await expect(boldButton(page)).toHaveAttribute("aria-pressed", "false");
    await expect(formulaBar(page)).toHaveValue("Neu");
    await page.keyboard.press("Control+Z");
    await expect(formulaBar(page)).toHaveValue("");

    // Das ganze Blatt ist markiert: Auch eine leere Zelle weit weg wird fett.
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Control+B");
    await goTo(page, "K40");
    await expect(boldButton(page)).toHaveAttribute("aria-pressed", "true");
    expect(engineErrors(errors)).toEqual([]);
  });

  test("the numeric keypad's decimal key types one decimal comma", async ({ page }, testInfo) => {
    await open(page, testInfo, "preise.xlsx");
    await goTo(page, "H20");
    // Mit Num-Taste, die Playwrights Tastatur nicht kennt: Taste 110, wie sie eine deutsche schickt.
    const session = await page.context().newCDPSession(page);
    const decimal = { code: "NumpadDecimal", key: ",", windowsVirtualKeyCode: 110, location: 3 };
    await page.keyboard.type("3");
    await session.send("Input.dispatchKeyEvent", { type: "keyDown", text: ",", ...decimal });
    await session.send("Input.dispatchKeyEvent", { type: "keyUp", ...decimal });
    await page.keyboard.type("5");
    await page.keyboard.press("Enter");
    await goTo(page, "H20");
    await expect(formulaBar(page)).toHaveValue("3,5");
  });

  test("no shortcut changes an older version, which is only shown", async ({ page }, testInfo) => {
    const { errors, fileId } = await open(page, testInfo, "preise.xlsx");
    await goTo(page, "H20");
    await page.keyboard.type("Neu");
    await page.keyboard.press("Enter");
    await openFirstVersion(page, fileId, errors);
    await page.mouse.click(...(await cellPoint(page)));
    // F9 und Umschalt+F9 rechnen neu, ohne in der Engine das Recht zu bearbeiten zu prüfen.
    for (const keys of ["F9", "Shift+F9", "Control+B", "Alt+Equal", "Control+Shift+Digit1"]) {
      await page.keyboard.press(keys);
    }
    expect(await historySteps(page)).toBe(0);
    expect(engineErrors(errors)).toEqual([]);
  });

  test("no shortcut recalculates once the engine has given up on an error", async ({ page }, testInfo) => {
    await open(page, testInfo, "preise.xlsx");
    await page.mouse.click(...(await cellPoint(page)));
    await failEngine(page);
    // Die Tabelle gälte danach für immer als geändert, und die App speicherte sie immer wieder.
    for (const keys of ["F9", "Shift+F9"]) await page.keyboard.press(keys);
    expect(await historySteps(page)).toBe(0);
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "false");
  });
});

test.describe("PDF", () => {
  /**
   * Wartet, bis das PDF Klicks annimmt: Solange ein Neuzeichnen ansteht oder das Relay eine Sperre noch
   * nicht bestätigt hat, verwirft die Engine sie (pdf/src/viewer.js canInteract); nur für Tests.
   */
  const waitUntilClickable = async (page: Page) => {
    const frame = await engineFrame(page);
    const canInteract = () =>
      frame.evaluate(() => {
        type Api = { getDocumentRenderer(): { canInteract(): boolean } };
        return (window as unknown as { Asc: { editor: Api } }).Asc.editor.getDocumentRenderer().canInteract();
      });
    await expect.poll(canInteract).toBe(true);
  };

  /** Ein Punkt der ersten Seite in PDF-Punkten (pdf.spec.ts onPage). */
  const clickPage = async (page: Page, x: number, y: number) => {
    await waitUntilClickable(page);
    const box = await frameBox(page);
    const scale = (box.width - 180 - 40 - 14) / 595;
    await page.mouse.click(box.x + 200 + x * scale, box.y + 20 + (842 - y) * scale);
  };

  /**
   * Welches Formularfeld ausgefüllt wird, ob eins ausgewählt ist, und ob die Engine auf eine Sperre vom
   * Relay wartet (pdf/src/document.js, pdf/src/GraphicObjects.js, common/CollaborativeEditingBase.js);
   * nur für Tests.
   */
  const formState = async (page: Page) =>
    (await engineFrame(page)).evaluate(() => {
      type Doc = {
        activeForm: { GetFullName(): string } | null;
        GetController(): { selectedObjects: Array<{ IsForm(): boolean }> };
        CollaborativeEditing: { Get_GlobalLock(): boolean };
      };
      const doc = (window as unknown as { Asc: { editor: { getPDFDoc(): Doc } } }).Asc.editor.getPDFDoc();
      return {
        filling: doc.activeForm?.GetFullName() ?? null,
        selected: doc.GetController().selectedObjects.some((object) => object.IsForm()),
        waiting: doc.CollaborativeEditing.Get_GlobalLock(),
      };
    });

  /**
   * Klickt, bis das Feld ausgefüllt wird (null: bis keins mehr ausgefüllt wird und das Relay geantwortet
   * hat). Zwischen dem Warten in clickPage und dem Klick kann noch ein Neuzeichnen beginnen.
   */
  const clickUntilFilling = async (page: Page, name: string | null, x: number, y: number) =>
    expect(async () => {
      await clickPage(page, x, y);
      expect(await formState(page)).toMatchObject({ filling: name, waiting: false });
    }).toPass({ intervals: [100] });

  /** Das Feld „name“ in formular.pdf. */
  const clickNameField = (page: Page) => clickPage(page, 240, 716);

  /** Rechts neben der Überschrift, wo auf der Seite nichts steht. */
  const clickEmptyPage = (page: Page) => clickPage(page, 500, 800);

  const storedPdf = async (page: Page, fileId: string) => PDFDocument.load(await storedDocx(page, fileId));

  const fieldsIn = async (page: Page, fileId: string) => {
    const form = (await storedPdf(page, fileId)).getForm();
    const textOf = (name: string) => form.getTextField(name).getText() ?? "";
    return { name: textOf("name"), ort: textOf("ort") };
  };

  test("Strg+A and Strg+Z work in a form field", async ({ page }, testInfo) => {
    const { errors, fileId } = await open(page, testInfo, "formular.pdf");
    await clickNameField(page);
    await page.keyboard.type("Ben");
    await page.keyboard.press("Control+A");
    await page.keyboard.type("Anna");
    await page.keyboard.press("Tab");
    // Im nächsten Feld: Solange es ausgefüllt wird, nimmt Strg+Z Taste für Taste zurück, …
    await page.keyboard.type("Kiel");
    await page.keyboard.press("Control+Z");
    await page.keyboard.type("n");
    // … und wenn es verlassen ist, seinen ganzen Inhalt.
    await page.keyboard.press("Tab");
    await save(page);
    expect(await fieldsIn(page, fileId)).toEqual({ name: "Anna", ort: "Kien" });

    await clickEmptyPage(page);
    await page.keyboard.press("Control+Z");
    await save(page);
    expect(await fieldsIn(page, fileId)).toEqual({ name: "Anna", ort: "" });
    expect(engineErrors(errors)).toEqual([]);
  });

  test("the keys for bold and alignment leave a form field usable", async ({ page }, testInfo) => {
    const { errors, fileId } = await open(page, testInfo, "formular.pdf");
    await clickNameField(page);
    await page.keyboard.type("Anna");
    // Ein Feld hat keine Schrift für einzelne Zeichen; die Engine wirft hier einen Fehler und
    // trennt die Verbindung (pdf/src/GraphicObjects.js applyTextFunction).
    for (const keys of ["Control+B", "Control+E", "Control+BracketRight", "Control+Comma", "Control+M"]) {
      await page.keyboard.press(keys);
    }
    await page.keyboard.type(" Berger");
    await page.keyboard.press("Tab");
    await save(page);
    expect(await fieldsIn(page, fileId)).toEqual({ name: "Anna Berger", ort: "" });
    expect(engineErrors(errors)).toEqual([]);
  });

  test("the keys for bold leave a field usable that Strg+Y selected again", async ({ page }, testInfo) => {
    const { errors, fileId } = await open(page, testInfo, "formular.pdf");
    await clickUntilFilling(page, "name", 240, 716);
    await page.keyboard.type("Anna");
    await clickUntilFilling(page, null, 500, 800);
    await clickUntilFilling(page, "ort", 240, 698);
    await page.keyboard.press("Control+Z");
    await page.keyboard.press("Control+Y");
    // Kein Feld wird mehr ausgefüllt, „ort“ ist aber noch ausgewählt (pdf/src/document.js DoRedo).
    await expect.poll(() => formState(page)).toEqual({ filling: null, selected: true, waiting: false });
    await page.keyboard.press("Control+B");
    await clickUntilFilling(page, "ort", 240, 698);
    await page.keyboard.type("Kiel");
    await page.keyboard.press("Tab");
    await save(page);
    expect(await fieldsIn(page, fileId)).toEqual({ name: "Anna", ort: "Kiel" });
    expect(engineErrors(errors)).toEqual([]);
  });

  test("Strg+B makes the text of a text box bold", async ({ page }, testInfo) => {
    const { errors, fileId } = await open(page, testInfo, "formular.pdf");
    const toolbar = page.getByRole("toolbar", { name: "PDF-Werkzeuge" });
    await toolbar.getByRole("button", { name: "Textfeld", exact: true }).click();
    // Es liegt mitten im sichtbaren Teil der Seite (pdf/src/document.js AddFreeTextAnnot); der Klick
    // hinein gibt der Engine die Tasten.
    const box = await frameBox(page);
    await page.mouse.click(box.x + 200 + (box.width - 180 - 40 - 14) / 2, box.y + 10 + box.height / 2);
    await page.keyboard.type("Notiz");
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Control+B");
    await clickEmptyPage(page);
    await save(page);

    const pdf = await storedPdf(page, fileId);
    const notes = (pdf.getPage(0).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [])
      .map((ref) => pdf.context.lookup(ref, PDFDict))
      .filter((dict) => dict.lookup(PDFName.of("Subtype")) === PDFName.of("FreeText"))
      .map((dict) => (dict.lookup(PDFName.of("RC")) as PDFString | undefined)?.decodeText() ?? "");
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("Notiz");
    expect(notes[0]).toMatch(/font-weight:\s*bold/);
    expect(engineErrors(errors)).toEqual([]);
  });

  test("no shortcut changes the content of a page", async ({ page }, testInfo) => {
    const { errors } = await open(page, testInfo, "formular.pdf");
    await clickEmptyPage(page);
    // Alt+= setzt in der Engine eine Formel auf die Seite, ohne die Einschränkung zu prüfen.
    for (const keys of ["Alt+Equal", "Control+A", "Control+B", "Control+K", "Control+M"]) {
      await page.keyboard.press(keys);
    }
    // Die Formel käme erst, wenn ihre Schrift geladen ist (word/api.js asc_AddMath).
    await page.waitForTimeout(3_000);
    expect(await historySteps(page)).toBe(0);
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "false");
    expect(engineErrors(errors)).toEqual([]);
  });
});
