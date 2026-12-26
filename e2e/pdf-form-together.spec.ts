import { writeFile } from "node:fs/promises";
import { type Browser, devices, expect, type Page, type TestInfo } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib";
import {
  collectErrors,
  expectEditorReady,
  openAs,
  openFileId,
  openOwnFolder,
  storedDocx,
  upload,
} from "./app";
import { test } from "./test";

/**
 * Ein Formular zu zweit ausfüllen, während das Relay langsam antwortet (#335, #499): ohne nach einer Taste
 * oder einem Klick auf die Sperre des Felds zu warten (packages/editor-core/src/pdf-form-together.ts).
 */

const { defaultBrowserType: _, ...ANDROID } = devices["Pixel 7"] as (typeof devices)[string];

type Widget = { GetFullName(): string; GetValue(): string | undefined; IsChecked?(): boolean };
type Pdf = {
  widgets: Widget[];
  Viewer: {
    canInteract(): boolean;
    getPageByCoords(x: number, y: number): { x: number; y: number; index: number } | null;
    getPageFieldByCoords(x: number, y: number, page: number): Widget | null;
  };
  CollaborativeEditing: { Get_GlobalLock(): boolean; Is_SingleUser(): boolean };
};
type EngineWindow = { Asc: { editor: { getPDFDoc(): Pdf } } };

const engineFrame = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame;
};

/** Der Wert jedes Felds; bei Kästchen und Optionen, welche an sind. */
const valuesOf = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    const { widgets } = (window as unknown as EngineWindow).Asc.editor.getPDFDoc();
    const texts = widgets.filter((widget) => !widget.IsChecked);
    return {
      ...Object.fromEntries(texts.map((widget) => [widget.GetFullName(), widget.GetValue() ?? ""])),
      an: widgets
        .filter((widget) => widget.IsChecked?.())
        .map((widget) => `${widget.GetFullName()}=${widget.GetValue()}`),
    } as Record<string, string | string[]>;
  });

/** Wo das wievielte Feld dieses Namens im Fenster ist; die Engine sagt, was an einer Stelle liegt. */
const pointOf = async (page: Page, name: string, which = 0) => {
  const box = await page.getByTestId("engine-frame").boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const inFrame = await (await engineFrame(page)).evaluate(
    ([target, index]) => {
      const { Viewer, widgets } = (window as unknown as EngineWindow).Asc.editor.getPDFDoc();
      const field = widgets.filter((widget) => widget.GetFullName() === target)[index];
      const hits: Array<{ x: number; y: number }> = [];
      for (let y = 0; y < window.innerHeight; y += 3)
        for (let x = 0; x < window.innerWidth; x += 3) {
          const at = Viewer.getPageByCoords(x, y);
          if (at && Viewer.getPageFieldByCoords(at.x, at.y, at.index) === field) hits.push({ x, y });
        }
      return hits[Math.floor(hits.length / 2)];
    },
    [name, which] as const,
  );
  if (!inFrame) throw new Error(`${name} is not in view.`);
  return { x: box.x + inFrame.x, y: box.y + inFrame.y };
};

/** Klickt wie eine Person: Zwischen Drücken und Loslassen liegen 80 ms. */
const click = async (page: Page, name: string, which = 0) => {
  const { x, y } = await pointOf(page, name, which);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(80);
  await page.mouse.up();
};

const tap = async (page: Page, name: string) => {
  const at = await pointOf(page, name);
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await page.waitForTimeout(80);
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
};

type Line = { delay: number; lastMessage: number; savesLast?: boolean };

const isOfType = (message: string | Buffer, type: string) => String(message).includes(`"type":"${type}"`);

/**
 * Jede Nachricht zum Relay und zurück braucht zusammen `delay` ms länger, sobald `delay` gesetzt ist. Mit
 * `savesLast` geht die Frage nach dem Speichern erst ab, wenn die Änderung der anderen Person da ist: Wessen Wert
 * zuletzt ankommt, hängt sonst daran, wessen Engine zuerst fragt; sie sieht nur alle 40 ms nach (apiBase.js).
 */
const slowRelay = async (page: Page, line: Line) =>
  page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const held: Array<() => void> = [];
    const server = socket.connectToServer();
    const later = (send: () => void) => {
      line.lastMessage = Date.now();
      setTimeout(send, line.delay / 2);
    };
    server.onMessage((message) =>
      later(() => {
        socket.send(message);
        if (!isOfType(message, "saveChanges")) return;
        line.savesLast = false;
        for (const send of held.splice(0)) send();
      }),
    );
    socket.onMessage((message) => {
      const send = () => later(() => server.send(message));
      if (line.savesLast && isOfType(message, "isSaveLock")) held.push(send);
      else send();
    });
  });

/** Bis alles gesendet und bestätigt ist. */
const quiet = (line: Line) =>
  expect.poll(() => Date.now() - line.lastMessage, { timeout: 20_000 }).toBeGreaterThan(line.delay + 300);

const form = async () => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const fields = pdf.getForm();
  fields.createTextField("name").addToPage(sheet, { x: 60, y: 760, width: 420, height: 26 });
  fields.createTextField("ort").addToPage(sheet, { x: 60, y: 710, width: 420, height: 26 });
  const zip = fields.createTextField("plz");
  zip.setMaxLength(5);
  zip.addToPage(sheet, { x: 60, y: 660, width: 200, height: 26 });
  fields.createCheckBox("ja").addToPage(sheet, { x: 60, y: 600, width: 30, height: 30 });
  fields.createCheckBox("auch").addToPage(sheet, { x: 160, y: 600, width: 30, height: 30 });
  const choice = fields.createRadioGroup("wahl");
  choice.addOptionToPage("eins", sheet, { x: 260, y: 600, width: 30, height: 30 });
  choice.addOptionToPage("zwei", sheet, { x: 360, y: 600, width: 30, height: 30 });
  // Zahlen als Exportwerte, wie bei einer Bewertung von 1 bis 3.
  const rating = fields.createRadioGroup("note");
  for (const [index, value] of ["1", "2", "3"].entries())
    rating.addOptionToPage(value, sheet, { x: 60 + 100 * index, y: 550, width: 30, height: 30 });
  return pdf.save();
};

/** Feld und Widget in einem Wörterbuch, wie in den meisten Formularen (ISO 32000-1, 12.7.3.1); pdf-lib trennt sie. */
const inOneDictionary = (pdf: PDFDocument) => {
  const fields = pdf.getForm().acroForm.dict.lookup(PDFName.of("Fields"), PDFArray);
  for (const [index, field] of fields
    .asArray()
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .entries()) {
    const kids = field.lookup(PDFName.of("Kids"), PDFArray);
    if (kids.size() !== 1) continue;
    const widget = kids.lookup(0, PDFDict);
    for (const [key, value] of field.entries()) if (key !== PDFName.of("Kids")) widget.set(key, value);
    widget.delete(PDFName.of("Parent"));
    fields.set(index, kids.get(0));
  }
};

/** Ein Textfeld und zwei Kästchen „ja“ und „nein“ mit demselben Namen, „ja“ angekreuzt. */
const plainForm = async () => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const form = pdf.getForm();
  form.createTextField("name").addToPage(sheet, { x: 60, y: 760, width: 420, height: 26 });
  const answer = form.createRadioGroup("antwort");
  const states = ["ja", "nein"];
  for (const [index, state] of states.entries())
    answer.addOptionToPage(state, sheet, { x: 60 + 100 * index, y: 700, width: 30, height: 30 });
  const { dict } = answer.acroField;
  dict.delete(PDFName.of("Opt"));
  dict.set(PDFName.of("Ff"), pdf.context.obj(0));
  dict.set(PDFName.of("V"), PDFName.of("ja"));
  for (const [index, { dict: widget }] of answer.acroField.getWidgets().entries()) {
    const looks = widget.lookup(PDFName.of("AP"), PDFDict).lookup(PDFName.of("N"), PDFDict);
    const [old] = looks.keys().filter((key) => key !== PDFName.of("Off"));
    const state = PDFName.of(states[index] ?? "");
    const look = old && looks.get(old);
    if (!look) throw new Error("The box has no look.");
    looks.delete(old);
    looks.set(state, look);
    widget.set(PDFName.of("AS"), index === 0 ? state : PDFName.of("Off"));
  }
  inOneDictionary(pdf);
  return pdf.save();
};

/** Ein Kombifeld, in das man auch tippen kann, mit „Kiel“ gewählt; Tab geht von dort ins Textfeld. */
const choiceForm = async () => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const city = pdf.getForm().createDropdown("stadt");
  city.setOptions(["Kiel", "Bonn", "Ulm"]);
  city.enableEditing();
  city.select("Kiel");
  city.addToPage(sheet, { x: 60, y: 760, width: 420, height: 26 });
  pdf.getForm().createTextField("name").addToPage(sheet, { x: 60, y: 710, width: 420, height: 26 });
  return pdf.save();
};

/** Anna und Ben haben das Formular offen; danach antwortet das Relay Anna erst nach `delay` ms. */
const openTogether = async (
  page: Page,
  browser: Browser,
  testInfo: TestInfo,
  delay: number,
  build: () => Promise<Uint8Array> = form,
) => {
  const line: Line = { delay: 0, lastMessage: 0 };
  await slowRelay(page, line);
  const path = testInfo.outputPath("formular.pdf");
  await writeFile(path, await build());
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "formular.pdf");
  await page.getByRole("link", { name: "formular.pdf", exact: true }).click();
  await expectEditorReady(page, errors);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  const frame = await engineFrame(page);
  await expect
    .poll(() =>
      frame.evaluate(() =>
        (window as unknown as EngineWindow).Asc.editor.getPDFDoc().CollaborativeEditing.Is_SingleUser(),
      ),
    )
    .toBe(false);
  line.delay = delay;
  return {
    ben: ben.page,
    line,
    errors: () => [...errors, ...ben.errors].filter((it) => it.includes("[engine]")),
  };
};

const NAME = "Anna-Lena Berger aus Hamburg 1234567890";

for (const [pause, delay] of [
  [40, 200],
  [120, 200],
  [40, 400],
] as const)
  test(`every key and click counts, one key every ${pause} ms and the relay ${delay} ms away`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben, errors } = await openTogether(page, browser, testInfo, delay);
    await click(page, "name");
    await page.keyboard.type(`${NAME}xy`, { delay: pause });
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Tab");
    await page.keyboard.type("Kiel", { delay: pause });
    await page.keyboard.press("Tab");
    await page.keyboard.type("2410312", { delay: pause });
    for (const box of ["ja", "auch"]) {
      await click(page, box);
    }
    const filled = { name: NAME, ort: "Kiel", plz: "24103", an: ["ja=Yes", "auch=Yes"] };
    for (const who of [page, ben]) await expect.poll(() => valuesOf(who)).toMatchObject(filled);
    expect(errors()).toEqual([]);
  });

test("a pasted value reaches the others although its field is left right away", async ({
  page,
  browser,
}, testInfo) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const { ben, errors } = await openTogether(page, browser, testInfo, 1_000);
  await page.evaluate(() => navigator.clipboard.writeText("DE02 1203 0000 0000 2020 51"));
  // Solange ein übernommenes Feld nicht gesendet ist, fragte die Engine beim Einfügen nach dessen Sperre.
  await click(page, "name");
  await page.keyboard.type("Anna");
  await page.keyboard.press("Tab");
  await page.keyboard.press("ControlOrMeta+v");
  const filled = { name: "Anna", ort: "DE02 1203 0000 0000 2020 51" };
  await expect.poll(() => valuesOf(page), { intervals: [10] }).toMatchObject(filled);
  await page.keyboard.press("Tab");
  await expect.poll(() => valuesOf(ben)).toMatchObject(filled);
  expect(errors()).toEqual([]);
});

test("pasting twice in a row counts both times", async ({ page, browser }, testInfo) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const { ben, errors } = await openTogether(page, browser, testInfo, 1_000);
  await page.evaluate(() => navigator.clipboard.writeText("abc"));
  await click(page, "name");
  await page.keyboard.press("ControlOrMeta+v");
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(() => valuesOf(page)).toMatchObject({ name: "abcabc" });
  await page.keyboard.press("Tab");
  for (const who of [page, ben]) await expect.poll(() => valuesOf(who)).toMatchObject({ name: "abcabc" });
  expect(errors()).toEqual([]);
});

test("what is typed into a field again stays when someone else changes another one", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo, 800);
  await click(page, "name");
  await page.keyboard.type("Anna");
  // Bens Klick kommt an, bevor Annas erster Wert gesendet ist, und sie tippt schon weiter.
  const writesOn = async () => {
    await page.keyboard.press("Tab");
    await click(page, "name");
    await page.keyboard.press("End");
    await page.keyboard.type(" Berger aus Kiel", { delay: 100 });
  };
  await Promise.all([writesOn(), click(ben, "ja")]);
  await page.keyboard.press("Tab");
  for (const who of [page, ben])
    await expect.poll(() => valuesOf(who)).toMatchObject({ name: "Anna Berger aus Kiel", an: ["ja=Yes"] });
  expect(errors()).toEqual([]);
});

test("a rating with numbers as values arrives as it was chosen", async ({ page, browser }, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo, 0);
  for (const [index, value] of ["1", "2"].entries()) {
    await click(page, "note", index);
    for (const who of [page, ben])
      await expect.poll(() => valuesOf(who)).toMatchObject({ an: [`note=${value}`] });
  }
  expect(errors()).toEqual([]);
});

test("when two people fill in the same field at once, both and the file have the same value", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, line, errors } = await openTogether(page, browser, testInfo, 200);
  await Promise.all([click(page, "name"), click(ben, "name")]);
  line.savesLast = true;
  await Promise.all([page.keyboard.type("Anna"), ben.keyboard.type("Berta")]);
  await Promise.all([page.keyboard.press("Tab"), ben.keyboard.press("Tab")]);
  await expect.poll(() => line.savesLast).toBe(false);
  await quiet(line);
  line.savesLast = true;
  await Promise.all([click(page, "wahl", 0), click(ben, "wahl", 1)]);
  // Annas Werte kommen zuletzt an und gelten.
  for (const who of [page, ben])
    await expect.poll(() => valuesOf(who)).toMatchObject({ name: "Anna", an: ["wahl=eins"] });
  await expect
    .poll(
      async () => {
        const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
        const fields = pdf.getForm();
        return [fields.getTextField("name").getText(), fields.getRadioGroup("wahl").getSelected()];
      },
      { timeout: 30_000 },
    )
    .toEqual(["Anna", "eins"]);
  expect(errors()).toEqual([]);
});

test("a value taken back before it was sent gives way to the other one's", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, line, errors } = await openTogether(page, browser, testInfo, 1_000);
  await Promise.all([click(page, "name"), click(ben, "name")]);
  await Promise.all([page.keyboard.type("Anna"), ben.keyboard.type("Berta")]);
  await Promise.all([page.keyboard.press("Tab"), ben.keyboard.press("Tab")]);
  // Annas Wert ist noch nicht gesendet, und Bens ist noch unterwegs zu ihr.
  await page.keyboard.press("ControlOrMeta+z");
  await quiet(line);
  for (const who of [page, ben]) await expect.poll(() => valuesOf(who)).toMatchObject({ name: "Berta" });
  expect(errors()).toEqual([]);
});

test("leaving with Escape shows the value everyone has", async ({ page, browser }, testInfo) => {
  const { ben, line, errors } = await openTogether(page, browser, testInfo, 1_600, plainForm);
  await Promise.all([click(page, "name"), click(ben, "name")]);
  await Promise.all([page.keyboard.type("Anna", { delay: 100 }), ben.keyboard.type("Bernhardine")]);
  await Promise.all([page.keyboard.press("Tab"), ben.keyboard.press("Tab")]);
  await click(page, "name");
  await page.keyboard.press("End");
  await page.keyboard.type(" B", { delay: 100 });
  // Bens Wert kommt an, während sie tippt, und danach gilt wieder ihr übernommener. Das Getippte bleibt (#514).
  await quiet(line);
  await expect.poll(() => valuesOf(page)).toMatchObject({ name: "Anna B" });
  await page.keyboard.press("Escape");
  await quiet(line);
  for (const who of [page, ben]) await expect.poll(() => valuesOf(who)).toMatchObject({ name: "Anna" });
  expect(errors()).toEqual([]);
});

test("whoever types on in a combo box and leaves it sees what everyone has", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, line, errors } = await openTogether(page, browser, testInfo, 1_600, choiceForm);
  const choose = async (who: Page, city: string) => {
    await click(who, "stadt");
    await who.keyboard.press("ControlOrMeta+a");
    await who.keyboard.type(city);
    await who.keyboard.press("Tab");
  };
  await Promise.all([choose(page, "Ulm"), choose(ben, "Bonn")]);
  await click(page, "stadt");
  await page.keyboard.press("End");
  await page.keyboard.type("er", { delay: 100 });
  // Bens Wert kommt an, während sie tippt; das Getippte bleibt (#514).
  await quiet(line);
  await expect.poll(() => valuesOf(page)).toMatchObject({ stadt: "Ulmer" });
  await page.keyboard.press("Tab");
  await quiet(line);
  for (const who of [page, ben]) await expect.poll(() => valuesOf(who)).toMatchObject({ stadt: "Ulmer" });
  expect(errors()).toEqual([]);
});

test("whoever leaves a field as it was does not hide the other one's value", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, line, errors } = await openTogether(page, browser, testInfo, 600);
  await click(page, "name");
  await page.keyboard.type("Kiel");
  await page.keyboard.press("Tab");
  await quiet(line);
  await expect.poll(() => valuesOf(ben)).toMatchObject({ name: "Kiel" });
  await Promise.all([click(page, "name"), click(ben, "name")]);
  await page.keyboard.type("x");
  await page.keyboard.press("Backspace");
  await ben.keyboard.press("ControlOrMeta+a");
  await ben.keyboard.type("Lübeck");
  await Promise.all([page.keyboard.press("Tab"), ben.keyboard.press("Tab")]);
  await quiet(line);
  for (const who of [page, ben]) await expect.poll(() => valuesOf(who)).toMatchObject({ name: "Lübeck" });
  expect(errors()).toEqual([]);
});

test("one clears “ja” while the other one chooses “nein”, and the file has what both see", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, line, errors } = await openTogether(page, browser, testInfo, 600, plainForm);
  await Promise.all([click(page, "antwort", 0), click(ben, "antwort", 1)]);
  await quiet(line);
  const { an: seen } = await valuesOf(page);
  expect(await valuesOf(ben)).toMatchObject({ an: seen });
  const stored = async () => {
    const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
    const value = pdf.getForm().getField("antwort").acroField.dict.lookup(PDFName.of("V"), PDFName);
    return value === PDFName.of("Off") ? [] : [`antwort=${value.decodeText()}`];
  };
  // Gespeichert ist es, sobald „ja“ nicht mehr darin steht.
  await expect.poll(stored, { timeout: 30_000 }).not.toEqual(["antwort=ja"]);
  expect(await stored()).toEqual(seen);
  expect(errors()).toEqual([]);
});

test.describe("on a phone", () => {
  test.use(ANDROID);

  test("every tap on a box counts, the relay a second away", async ({ page, browser }, testInfo) => {
    const { ben, errors } = await openTogether(page, browser, testInfo, 1_000);
    for (const name of ["ja", "auch"]) await tap(page, name);
    for (const who of [page, ben])
      await expect.poll(() => valuesOf(who)).toMatchObject({ an: ["ja=Yes", "auch=Yes"] });
    expect(errors()).toEqual([]);
  });
});
