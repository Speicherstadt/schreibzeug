import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { devices, expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  collectErrors,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  storedXml,
  upload,
} from "./app";
import { paragraphTexts } from "./docx";

/**
 * Mit dem Finger in ein PDF schreiben (#283). Die Emulation zeigt, wohin die Tasten gehen, nicht ob
 * sich eine Bildschirmtastatur öffnet. Die Engine erkennt das Gerät an der Kennung des Browsers
 * (common/browser.js), auch in Chromium: Android nimmt die Tasten in einem kleinen Textfeld an, das
 * iPhone in einem Element über der ganzen Seite (common/text_input2.js, isSafariMobile).
 */

const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);

const withoutBrowser = ({ defaultBrowserType: _, ...device }: (typeof devices)[string]) => device;
const ANDROID = withoutBrowser(devices["Pixel 7"] as (typeof devices)[string]);
const IPHONE = withoutBrowser(devices["iPhone 14"] as (typeof devices)[string]);
const FIREFOX = "Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0";

/** Punkte der ersten Seite von formular.pdf, in PDF-Punkten von links unten (test-files/make.ts). */
const NAME_FIELD = [240, 716] as const;
const CITY_FIELD = [240, 698] as const;
const EMPTY = [500, 790] as const;
const CHECK_BOX = [400, 640] as const;
const COMBO_BOX = [240, 600] as const;

const engineFrame = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame;
};

/** Ob die Tasten an die Engine gehen: Ihr Eingabefeld (common/text_input2.js) hat den Fokus. */
const engineHasKeys = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => document.hasFocus() && document.activeElement?.id === "area_id");

/**
 * Bis das Relay die Sperre eines Felds bestätigt, stellt die Engine den nächsten Tipp zurück
 * (common/CollaborativeEditingBase.js Get_GlobalLock); nur für Tests, die gleich danach tippen.
 */
const lockAnswered = async (page: Page) => {
  const frame = await engineFrame(page);
  await expect
    .poll(() =>
      frame.evaluate(() =>
        (
          window as unknown as { AscCommon: { CollaborativeEditing: { Get_GlobalLock(): boolean } } }
        ).AscCommon.CollaborativeEditing.Get_GlobalLock(),
      ),
    )
    .toBe(false);
};

/** Das Formularfeld, in das gerade geschrieben wird (pdf/src/document.js activeForm); nur für Tests. */
const openField = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    type Pdf = { activeForm: { GetFullName(): string } | null };
    const { editor } = (window as unknown as { Asc: { editor: { getPDFDoc(): Pdf } } }).Asc;
    return editor.getPDFDoc().activeForm?.GetFullName();
  });

/** Ob ein Kästchen im Editor angekreuzt ist (pdf/src/forms/base/basecheckbox.js); nur für Tests. */
const isTicked = async (page: Page, name: string) =>
  (await engineFrame(page)).evaluate((fieldName) => {
    type Widget = { GetFullName(): string; IsChecked(): boolean };
    const { editor } = (window as unknown as { Asc: { editor: { getPDFDoc(): { widgets: Widget[] } } } }).Asc;
    return editor
      .getPDFDoc()
      .widgets.find((widget) => widget.GetFullName() === fieldName)
      ?.IsChecked();
  }, name);

/** Wie weit die Seiten gescrollt sind, in Pixeln (pdf/src/viewer.js); nur für Tests. */
const scrolledBy = async (page: Page): Promise<number> =>
  (await engineFrame(page)).evaluate(
    () =>
      (
        window as unknown as { Asc: { editor: { getPDFDoc(): { Viewer: { scrollY: number } } } } }
      ).Asc.editor.getPDFDoc().Viewer.scrollY,
  );

/**
 * Wo ein Punkt der ersten Seite im Fenster ist. Am Handy füllt sie die Breite bis auf 20 px Rand
 * (pdf/src/viewer.js), ohne die Vorschau der Seiten und ohne Rollbalken.
 */
const onPage = async (page: Page, [x, y]: readonly [number, number]) => {
  const box = await page.getByTestId("engine-frame").boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const scale = (box.width - 40) / 595;
  return { x: box.x + 20 + x * scale, y: box.y + 20 - (await scrolledBy(page)) + (842 - y) * scale };
};

/**
 * Tippt wie ein Finger, der kurz liegen bleibt (page.touchscreen.tap hebt ihn sofort). In der Zeit
 * zeichnet die Engine ein gerade übernommenes Wort; bis dahin verschiebt sie den Tipp
 * (pdf/src/viewer.js canInteract).
 */
const press = async (page: Page, point: { x: number; y: number }, hold = 80) => {
  await lockAnswered(page);
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await page.waitForTimeout(hold);
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
};

const tap = async (page: Page, point: readonly [number, number]) => press(page, await onPage(page, point));

/** Drückt so lange, dass die Engine es als Rechtsklick nimmt (mobileTouchManagerBase.js checkDesktopModeContextMenuEnd). */
const longPress = async (page: Page, point: readonly [number, number]) =>
  press(page, await onPage(page, point), 900);

/** Wischt mit einem Finger von einem Punkt der Seite nach oben. */
const swipeUp = async (page: Page, from: readonly [number, number], distance: number) => {
  const { x, y } = await onPage(page, from);
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (const step of [0.25, 0.5, 0.75, 1]) {
    const touchPoints = [{ x, y: y - distance * step }];
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints });
  }
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
};

/**
 * Tippt ein Wort wie eine Bildschirmtastatur mit Wortvorschlägen: Es bleibt vorläufig (unterstrichen),
 * bis die Person es bestätigt, etwa mit einem Leerzeichen.
 */
const compose = async (page: Page, word: string) => {
  const session = await page.context().newCDPSession(page);
  for (const end of Array.from(word, (_, index) => index + 1))
    await session.send("Input.imeSetComposition", {
      text: word.slice(0, end),
      selectionStart: end,
      selectionEnd: end,
    });
};

/** Die Mitte des Textfelds auf der ersten Seite, in PDF-Punkten (pdf/src/annotations/base.js GetRect). */
const textBoxCentre = async (page: Page): Promise<readonly [number, number]> => {
  const [left, top, right, bottom] = await (await engineFrame(page)).evaluate(() => {
    type Annotation = { GetRect(): [number, number, number, number] };
    const { editor } = (window as unknown as { Asc: { editor: { getPDFDoc(): { annots: Annotation[] } } } })
      .Asc;
    return editor.getPDFDoc().annots[0]?.GetRect() ?? [0, 0, 0, 0];
  });
  return [(left + right) / 2, 842 - (top + bottom) / 2];
};

const openPdf = async (page: Page, testInfo: TestInfo, path = testFile("formular.pdf")) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  return { errors, fileId: openFileId(page) };
};

const storedPdf = async (page: Page, fileId: string) => PDFDocument.load(await storedDocx(page, fileId));

const storedField = async (page: Page, fileId: string, field: "name" | "ort") =>
  (await storedPdf(page, fileId)).getForm().getTextField(field).getText();

const storedName = (page: Page, fileId: string) => storedField(page, fileId, "name");

/** Der Text der Textfelder auf der ersten Seite der gespeicherten Datei. */
const storedTextBoxes = async (page: Page, fileId: string) => {
  const pdf = await storedPdf(page, fileId);
  return (pdf.getPage(0).node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [])
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) === PDFName.of("FreeText"))
    .map((dict) => dict.lookupMaybe(PDFName.of("Contents"), PDFString)?.decodeText());
};

const engineErrors = (errors: string[]) => errors.filter((line) => line.includes("[engine]"));

for (const [name, device] of [
  ["Android", ANDROID],
  ["iPhone", IPHONE],
] as const) {
  test.describe(`on a phone (${name})`, () => {
    test.use(device);

    test("a tap into a form field takes the keys, a tap beside it gives them back", async ({
      page,
    }, testInfo) => {
      const { errors, fileId } = await openPdf(page, testInfo);
      await tap(page, NAME_FIELD);
      expect(await engineHasKeys(page)).toBe(true);
      await page.keyboard.type("Anna");
      await tap(page, EMPTY);
      expect(await engineHasKeys(page)).toBe(false);
      await save(page);
      expect(await storedName(page, fileId)).toBe("Anna");

      // Und noch einmal: Das Feld nimmt die Tasten auch beim zweiten Mal.
      await tap(page, NAME_FIELD);
      await page.keyboard.type("Berger");
      await tap(page, EMPTY);
      await save(page);
      expect(((await storedName(page, fileId)) ?? "").length).toBe("AnnaBerger".length);
      expect(engineErrors(errors)).toEqual([]);
    });

    test("a text box on the page takes the keys, also when it is opened again", async ({
      page,
    }, testInfo) => {
      const { errors, fileId } = await openPdf(page, testInfo);
      await page.getByRole("button", { name: "Werkzeuge" }).click();
      await page
        .getByRole("toolbar", { name: "PDF-Werkzeuge" })
        .getByRole("button", { name: "Textfeld", exact: true })
        .click();
      const middle = await textBoxCentre(page);
      await tap(page, middle);
      await page.keyboard.type("Notiz");
      await tap(page, EMPTY);
      await save(page);
      expect(await storedTextBoxes(page, fileId)).toEqual(["Notiz"]);

      // Ein Tipp wählt es aus, ein Doppeltipp öffnet es wieder (pdf/src/annotations/freeText.js).
      await tap(page, middle);
      await tap(page, middle);
      await page.keyboard.type("!");
      await tap(page, EMPTY);
      await save(page);
      const [text] = await storedTextBoxes(page, fileId);
      expect(text).toHaveLength("Notiz!".length);
      expect(text?.replace("!", "")).toBe("Notiz");
      expect(engineErrors(errors)).toEqual([]);
    });

    test("a word the keyboard has not confirmed yet is kept when a tap leaves the field", async ({
      page,
    }, testInfo) => {
      const { errors, fileId } = await openPdf(page, testInfo);
      await tap(page, NAME_FIELD);
      await compose(page, "Anna");
      await tap(page, CITY_FIELD);
      // Die Engine zeichnet erst das übernommene Wort, dann wechselt sie das Feld (pdf-paint.ts).
      await expect.poll(() => openField(page)).toBe("ort");
      await compose(page, "Kiel");
      await tap(page, EMPTY);
      await save(page);
      expect([await storedName(page, fileId), await storedField(page, fileId, "ort")]).toEqual([
        "Anna",
        "Kiel",
      ]);
      expect(engineErrors(errors)).toEqual([]);
    });

    test("an unconfirmed word in a text box is kept as well", async ({ page }, testInfo) => {
      const { errors, fileId } = await openPdf(page, testInfo);
      await page.getByRole("button", { name: "Werkzeuge" }).click();
      await page
        .getByRole("toolbar", { name: "PDF-Werkzeuge" })
        .getByRole("button", { name: "Textfeld", exact: true })
        .click();
      await tap(page, await textBoxCentre(page));
      await compose(page, "Notiz");
      await tap(page, EMPTY);
      expect(engineErrors(errors)).toEqual([]);
      await save(page);
      expect(await storedTextBoxes(page, fileId)).toEqual(["Notiz"]);
    });

    test("a quick tap beside a text box gives the keys back, also while the engine draws a word", async ({
      page,
    }, testInfo) => {
      await openPdf(page, testInfo);
      await page.getByRole("button", { name: "Werkzeuge" }).click();
      await page
        .getByRole("toolbar", { name: "PDF-Werkzeuge" })
        .getByRole("button", { name: "Textfeld", exact: true })
        .click();
      await tap(page, await textBoxCentre(page));
      const { x, y } = await onPage(page, EMPTY);
      await compose(page, "Notiz");
      expect(await engineHasKeys(page)).toBe(true);
      // Ohne Pause: Die Engine verlässt das Textfeld erst nach der Berührung (pdf/src/viewer.js canInteract).
      await page.touchscreen.tap(x, y);
      expect(await engineHasKeys(page)).toBe(false);
    });

    test("scrolling and a check box do not take the keys", async ({ page }, testInfo) => {
      const pdf = await PDFDocument.load(await readFile(testFile("formular.pdf")));
      const [x, y] = CHECK_BOX;
      const agreed = pdf.getForm().createCheckBox("agreed");
      agreed.addToPage(pdf.getPage(0), { x: x - 15, y: y - 15, width: 30, height: 30 });
      const path = testInfo.outputPath("formular.pdf");
      await writeFile(path, await pdf.save());
      const { errors, fileId } = await openPdf(page, testInfo, path);

      await tap(page, CHECK_BOX);
      expect(await engineHasKeys(page)).toBe(false);
      // Aus einem Feld heraus: Das Kästchen gibt die Tasten zurück, die Tastatur geht zu.
      await tap(page, NAME_FIELD);
      expect(await engineHasKeys(page)).toBe(true);
      await tap(page, CHECK_BOX);
      expect(await engineHasKeys(page)).toBe(false);
      await expect.poll(() => isTicked(page, "agreed")).toBe(false);
      await tap(page, CHECK_BOX);
      await expect.poll(() => isTicked(page, "agreed")).toBe(true);
      await save(page);
      expect((await storedPdf(page, fileId)).getForm().getCheckBox("agreed").isChecked()).toBe(true);

      await swipeUp(page, NAME_FIELD, 60);
      await expect.poll(() => scrolledBy(page)).toBeGreaterThan(0);
      expect(await engineHasKeys(page)).toBe(false);
      expect(engineErrors(errors)).toEqual([]);
    });

    test("a long press on a field leaves the context menu open, the next tap takes the keys", async ({
      page,
    }, testInfo) => {
      const pdf = await PDFDocument.load(await readFile(testFile("formular.pdf")));
      const [x, y] = COMBO_BOX;
      const colour = pdf.getForm().createDropdown("farbe");
      colour.addOptions(["rot", "blau"]);
      colour.enableEditing();
      colour.addToPage(pdf.getPage(0), { x: x - 100, y: y - 15, width: 200, height: 30 });
      const path = testInfo.outputPath("formular.pdf");
      await writeFile(path, await pdf.save());
      const { errors } = await openPdf(page, testInfo, path);

      const paste = page
        .getByRole("menu", { name: "Kontextmenü" })
        .getByRole("menuitem", { name: "Einfügen" });
      for (const field of [NAME_FIELD, COMBO_BOX]) {
        await longPress(page, field);
        // Das Menü schloss sich gleich wieder; ein Blick sofort danach hätte es noch gesehen.
        await page.waitForTimeout(500);
        await expect(paste).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(paste).toBeHidden();
        await tap(page, field);
        expect(await engineHasKeys(page)).toBe(true);
        await tap(page, EMPTY);
      }
      expect(engineErrors(errors)).toEqual([]);
    });
  });
}

test.describe("on a phone (Android), the rest", () => {
  test.use(ANDROID);

  test("the engine's input is editable when it gets the focus, so the keyboard can open", async ({
    page,
  }, testInfo) => {
    await openPdf(page, testInfo);
    const frame = await engineFrame(page);
    await frame.evaluate(() => {
      const input = document.getElementById("area_id") as HTMLTextAreaElement;
      const seen = window as unknown as { readOnlyOnFocus: boolean[] };
      seen.readOnlyOnFocus = [];
      input.addEventListener("focus", () => seen.readOnlyOnFocus.push(input.readOnly));
    });
    await tap(page, NAME_FIELD);
    // Nach einem Tipp macht die Engine es kurz schreibgeschützt (common/text_input2.js
    // preventVirtualKeyboard); mit diesem Fokus bliebe die Tastatur zu.
    expect(
      await frame.evaluate(() => (window as unknown as { readOnlyOnFocus: boolean[] }).readOnlyOnFocus),
    ).toEqual([false]);
  });

  test("a finger that scrolls over an open field does not call the keyboard back", async ({
    page,
  }, testInfo) => {
    await openPdf(page, testInfo);
    await tap(page, NAME_FIELD);
    // Die Person schließt die Tastatur; das Feld bleibt offen.
    await (await engineFrame(page)).evaluate(() => (document.activeElement as HTMLElement).blur());
    await swipeUp(page, NAME_FIELD, 60);
    await expect.poll(() => scrolledBy(page)).toBeGreaterThan(0);
    expect(await engineHasKeys(page)).toBe(false);
  });

  test("a finger that scrolls away and comes back over a field does not open the keyboard", async ({
    page,
  }, testInfo) => {
    await openPdf(page, testInfo);
    const { x, y } = await onPage(page, NAME_FIELD);
    const session = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", up = 0) =>
      session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y: y - up }],
      });
    await touch("touchStart");
    for (const up of [20, 40, 60, 80]) await touch("touchMove", up);
    await expect.poll(() => scrolledBy(page)).toBeGreaterThan(40);
    for (const up of [60, 40, 20, 5]) await touch("touchMove", up);
    await touch("touchEnd");
    expect(await openField(page)).toBeUndefined();
    expect(await engineHasKeys(page)).toBe(false);
  });

  test("a tap into a field takes the keys while pages move with the hand, not while a pen draws", async ({
    page,
  }, testInfo) => {
    const { fileId } = await openPdf(page, testInfo);
    await page.getByRole("button", { name: "Werkzeuge" }).click();
    const toolbar = page.getByRole("toolbar", { name: "PDF-Werkzeuge" });
    await toolbar.getByRole("button", { name: "Freihand zeichnen", exact: true }).click();
    await tap(page, NAME_FIELD);
    expect(await engineHasKeys(page)).toBe(false);

    await toolbar.getByRole("button", { name: "Verschieben", exact: true }).click();
    await tap(page, NAME_FIELD);
    await page.keyboard.type("Anna");
    await save(page);
    expect(await storedName(page, fileId)).toBe("Anna");
  });

  test("an older version, only shown, does not take the keys", async ({ page }, testInfo) => {
    const { errors, fileId } = await openPdf(page, testInfo);
    const saved = await page.request.put(`/api/files/${fileId}/content`, {
      data: await readFile(testFile("anhang.pdf")),
    });
    expect(saved.ok()).toBe(true);
    await page.goto(`/edit/${fileId}?version=1`);
    await expectEditorReady(page, errors);
    // Nur ansehen heißt in der Engine: dauernd gesperrt (word/api.js asc_setViewMode), also ohne `tap`.
    const { x, y } = await onPage(page, NAME_FIELD);
    await page.touchscreen.tap(x, y);
    // Beim ersten Mal holt sich die Leiste der Version den Fokus zurück (version-bar.tsx).
    await page.touchscreen.tap(x, y);
    expect(await engineHasKeys(page)).toBe(false);
  });

  test("a text document takes the keys after a tap, as before", async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, testFile("hello.docx"), "hello.docx");
    await openDocument(page, "hello.docx", errors);
    const fileId = openFileId(page);
    const box = await page.getByTestId("engine-frame").boundingBox();
    if (!box) throw new Error("The engine frame is not visible.");
    await page.touchscreen.tap(box.x + box.width / 2, box.y + 60);
    await expect.poll(() => engineHasKeys(page)).toBe(true);
    await page.keyboard.type("Anna");
    await save(page);
    expect(paragraphTexts(await storedXml(page, fileId)).join("\n")).toContain("Anna");
  });
});

test.describe("on a phone (Firefox on Android)", () => {
  // Die Engine geht für Firefox einen eigenen Weg (common/text_input2.js virtualKeyboardReadOnly_ShowKeyboard).
  test.use({ ...ANDROID, userAgent: FIREFOX });

  test("a form field takes the text", async ({ page }, testInfo) => {
    const { fileId } = await openPdf(page, testInfo);
    await tap(page, NAME_FIELD);
    await page.keyboard.type("Anna");
    await tap(page, EMPTY);
    await save(page);
    expect(await storedName(page, fileId)).toBe("Anna");
  });
});

/** Tippt auf der breiten Ansicht, mit der Vorschau der Seiten links und dem Rollbalken rechts (pdf.spec.ts onPage). */
const tapOnWidePage = async (page: Page, [x, y]: readonly [number, number]) => {
  const box = await page.getByTestId("engine-frame").boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const scale = (box.width - 180 - 40 - 14) / 595;
  await press(page, { x: box.x + 200 + x * scale, y: box.y + 20 + (842 - y) * scale });
};

test.describe("on a phone held sideways (iPhone)", () => {
  // Breiter als 640 px: die Ansicht wie am Rechner, ohne den mobilen Modus der Engine.
  test.use({ ...IPHONE, viewport: { width: 844, height: 390 } });

  test("a form field takes the text", async ({ page }, testInfo) => {
    const { fileId } = await openPdf(page, testInfo);
    await tapOnWidePage(page, NAME_FIELD);
    await page.keyboard.type("Anna");
    await save(page);
    expect(await storedName(page, fileId)).toBe("Anna");
  });
});

test.describe("on a tablet", () => {
  test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true });

  test("a tap into a form field takes the keys, as before", async ({ page }, testInfo) => {
    const { fileId } = await openPdf(page, testInfo);
    await tapOnWidePage(page, NAME_FIELD);
    await page.keyboard.type("Anna");
    await save(page);
    expect(await storedName(page, fileId)).toBe("Anna");
  });
});

test.describe("on a tablet (Android)", () => {
  test.use({ ...ANDROID, viewport: { width: 820, height: 1180 } });

  test("a word the keyboard has not confirmed yet is kept when a tap leaves the field", async ({
    page,
  }, testInfo) => {
    const { errors, fileId } = await openPdf(page, testInfo);
    await tapOnWidePage(page, NAME_FIELD);
    // Für etwa eine Millisekunde schreibgeschützt (common/text_input2.js preventVirtualKeyboard).
    const input = page.getByTestId("engine-frame").contentFrame().locator("#area_id");
    await expect(input).toBeEditable();
    await compose(page, "Anna");
    await tapOnWidePage(page, EMPTY);
    await save(page);
    expect(await storedName(page, fileId)).toBe("Anna");
    expect(engineErrors(errors)).toEqual([]);
  });
});
