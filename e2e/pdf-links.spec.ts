import { writeFile } from "node:fs/promises";
import { devices, expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  collectErrors,
  expectEditorReady,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { pagePoint } from "./pdf-page";

/** Links und Knöpfe mit Aktionen im PDF (#469). */

const ADDRESS = "https://example.org/";

/** Was ein Klick auslöst, als Aktion der Datei (ISO 32000-1, 12.6.4). */
type Action = { [name: string]: string | PDFString | PDFString[] | Action };

const uri = (address: string): Action => ({ S: "URI", URI: PDFString.of(address) });
const resetUnknownField: Action = { S: "ResetForm", Fields: [PDFString.of("gibt-es-nicht")] };
const script: Action = { S: "JavaScript", JS: PDFString.of("app.alert(1);") };

type Clickable = {
  kind: "link" | "button";
  action: Action;
  /** `A` für den Klick, `AA` für die übrigen Auslöser eines Knopfs, etwa die Maus darüber (12.6.3). */
  trigger?: "A" | "AA";
};

/** Ein PDF mit einem Link oder Knopf auf der ersten Seite, geöffnet im Editor. */
const openWith = async (page: Page, testInfo: TestInfo, { kind, action, trigger = "A" }: Clickable) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const place = { x: 72, y: 600, width: 228, height: 40 };
  if (kind === "button") {
    const button = pdf.getForm().createButton("knopf");
    button.addToPage("Los", sheet, place);
    button.acroField.getWidgets()[0]?.dict.set(PDFName.of(trigger), pdf.context.obj(action));
    const field = pdf.getForm().createTextField("ort");
    field.setText("Hamburg");
    field.addToPage(sheet, { x: 72, y: 700, width: 200, height: 24 });
  } else {
    const { x, y, width, height } = place;
    const link = { Type: "Annot", Subtype: "Link", Rect: [x, y, x + width, y + height], A: action };
    sheet.node.set(PDFName.of("Annots"), pdf.context.obj([pdf.context.register(pdf.context.obj(link))]));
  }
  const path = testInfo.outputPath("link.pdf");
  await writeFile(path, await pdf.save());

  // Nichts geht ins Netz; geprüft wird nur, welche Adresse der Tab bekommt.
  await page.context().route(`${ADDRESS}**`, (route) => route.fulfill({ body: "Ziel" }));
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "link.pdf");
  await openDocument(page, "link.pdf", errors);
  return errors;
};

const click = async (page: Page) => {
  const { x, y } = await pagePoint(page, 120, 618);
  await page.mouse.click(x, y);
};

/** Der Klick öffnet die Adresse in einem Tab ohne Verbindung zu Schreibzeug. */
const expectOpened = async (page: Page, act: () => Promise<void>) => {
  const opened = page.context().waitForEvent("page", { timeout: 10_000 });
  await act();
  const tab = await opened;
  await expect(tab).toHaveURL(ADDRESS);
  expect(await tab.evaluate(() => window.opener)).toBeNull();
  await tab.close();
};

/**
 * Merkt sich statt zu öffnen, welche Adressen die App oder die Engine in einem Tab öffnen will. Ein Tab selbst
 * meldet sich erst später; ein Test, der auf keinen wartet, könnte ihn verpassen.
 */
const recordOpened = async (page: Page) => {
  await page.getByTestId("engine-frame").evaluate((element: HTMLIFrameElement) => {
    const opened: string[] = [];
    Object.assign(window, { opened });
    for (const view of [window, element.contentWindow])
      if (view)
        view.open = (url) => {
          opened.push(String(url));
          return null;
        };
  });
  return () => page.evaluate(() => (window as unknown as { opened: string[] }).opened);
};

const rotation = async (page: Page) =>
  (await PDFDocument.load(await storedDocx(page, openFileId(page)))).getPage(0).getRotation().angle;

/** Danach geht alles weiter: Eine Änderung wird gespeichert und lässt sich zurücknehmen. */
const expectWorking = async (page: Page) => {
  await page.getByRole("button", { name: "Seite nach rechts drehen" }).click();
  await save(page);
  expect(await rotation(page)).toBe(90);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
  await save(page);
  expect(await rotation(page)).toBe(0);
};

for (const kind of ["link", "button"] as const)
  test(`a ${kind} opens its address in a new tab, and editing goes on`, async ({ page }, testInfo) => {
    await openWith(page, testInfo, { kind, action: uri(ADDRESS) });
    await expectOpened(page, () => click(page));
    await expectWorking(page);
  });

for (const { name, clickable } of [
  { name: "a link that would run a script", clickable: { kind: "link", action: uri("javascript:alert(1)") } },
  { name: "a link without an address", clickable: { kind: "link", action: uri("") } },
  { name: "a link with an address that is not valid", clickable: { kind: "link", action: uri("https://") } },
  {
    name: "a button that would run a script",
    clickable: { kind: "button", action: uri("javascript:alert(1)") },
  },
  { name: "a link with JavaScript", clickable: { kind: "link", action: script } },
  {
    name: "a button that resets a field that is not there",
    clickable: { kind: "button", action: resetUnknownField },
  },
] satisfies Array<{ name: string; clickable: Clickable }>)
  test(`${name} opens nothing, and editing goes on`, async ({ page }, testInfo) => {
    await openWith(page, testInfo, clickable);
    const opened: string[] = [];
    page.context().on("page", (tab) => opened.push(tab.url()));
    page.on("dialog", (dialog) => {
      opened.push(dialog.message());
      void dialog.dismiss();
    });
    await click(page);
    await expectWorking(page);
    expect(opened).toEqual([]);
  });

test("a button does not open its address when the mouse only passes over it", async ({ page }, testInfo) => {
  const passing = { E: uri(ADDRESS), X: uri(ADDRESS) };
  await openWith(page, testInfo, { kind: "button", action: passing, trigger: "AA" });
  const opened = await recordOpened(page);
  // Ein Klick daneben, damit der Browser einen neuen Tab zuließe.
  const [beside, over] = [await pagePoint(page, 120, 500), await pagePoint(page, 120, 618)];
  await page.mouse.click(beside.x, beside.y);
  await page.mouse.move(over.x, over.y, { steps: 4 });
  await page.mouse.move(beside.x, beside.y, { steps: 4 });
  await expectWorking(page);
  expect(await opened()).toEqual([]);
});

test("a right click on a button does not open its address, a click does", async ({ page }, testInfo) => {
  await openWith(page, testInfo, { kind: "button", action: uri(ADDRESS) });
  const opened = await recordOpened(page);
  const { x, y } = await pagePoint(page, 120, 618);
  await page.mouse.click(x, y, { button: "right" });
  await page.keyboard.press("Escape");
  await expectWorking(page);
  expect(await opened()).toEqual([]);
  await click(page);
  await expect.poll(opened).toEqual([ADDRESS]);
});

/** Was im Formularfeld „ort“ steht, wie die Engine es zeigt. */
const place = (page: Page) =>
  page.getByTestId("engine-frame").evaluate((element: HTMLIFrameElement) => {
    const { Asc } = element.contentWindow as unknown as {
      Asc: { editor: { getPDFDoc(): { widgets: Array<{ GetFullName(): string; GetValue(): string }> } } };
    };
    const { widgets } = Asc.editor.getPDFDoc();
    return widgets.find((field) => field.GetFullName() === "ort")?.GetValue();
  });

test("a button resets the fields that are there, also for others and in the file", async ({
  page,
  browser,
}, testInfo) => {
  const fields = [PDFString.of("ort"), PDFString.of("gibt-es-nicht")];
  await openWith(page, testInfo, { kind: "button", action: { S: "ResetForm", Fields: fields } });
  const ben = await openAs(browser, page.url(), testInfo);
  for (const who of [page, ben.page]) await expect.poll(() => place(who)).toBe("Hamburg");
  await page.bringToFront();
  await click(page);
  for (const who of [page, ben.page]) await expect.poll(() => place(who)).toBe("");
  await save(page);
  const stored = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  expect(stored.getForm().getTextField("ort").getText() ?? "").toBe("");
  await ben.page.context().close();
});

test("after a click on a link, changes still reach the others", async ({ page, browser }, testInfo) => {
  await openWith(page, testInfo, { kind: "link", action: uri(ADDRESS) });
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await expectOpened(page, () => click(page));
  await page.getByRole("button", { name: "Seite nach rechts drehen" }).click();
  const turnedForBen = () =>
    ben.page.getByTestId("engine-frame").evaluate((element: HTMLIFrameElement) => {
      const { Asc } = element.contentWindow as unknown as {
        Asc: { editor: { getPDFDoc(): { Viewer: { file: { pages: Array<{ Rotate: number }> } } } } };
      };
      return Asc.editor.getPDFDoc().Viewer.file.pages[0]?.Rotate;
    });
  await expect.poll(turnedForBen).toBe(90);
  await ben.page.context().close();
});

test("opens links in an older version as well, which is only shown", async ({ page }, testInfo) => {
  await openWith(page, testInfo, { kind: "link", action: uri(ADDRESS) });
  await page.getByRole("button", { name: "Leere Seite" }).first().click();
  await save(page);
  const errors = collectErrors(page);
  await page.goto(`${page.url()}?version=1`);
  await expectEditorReady(page, errors);
  await expect(page.getByTestId("editor-status")).toHaveText("Nur ansehen");
  await expectOpened(page, () => click(page));
  // Auch der nächste Klick kommt an.
  await expectOpened(page, () => click(page));
});

test.describe("on a phone", () => {
  const { defaultBrowserType: _, ...phone } = devices["Pixel 7"];
  test.use(phone);

  test("opens a link with a tap", async ({ page }, testInfo) => {
    await openWith(page, testInfo, { kind: "link", action: uri(ADDRESS) });
    // Am Handy füllt die Seite die Breite ohne Vorschau; die Engine rechnet den Punkt um.
    const { x, y } = await page.getByTestId("engine-frame").evaluate((element: HTMLIFrameElement) => {
      const { AscPDF } = element.contentWindow as unknown as {
        AscPDF: { GetGlobalCoordsByPageCoords(x: number, y: number, page: number): { X: number; Y: number } };
      };
      const view = element.contentDocument?.getElementById("editor_sdk")?.getBoundingClientRect();
      const frame = element.getBoundingClientRect();
      const { X, Y } = AscPDF.GetGlobalCoordsByPageCoords(120, 842 - 618, 0);
      return { x: frame.left + (view?.left ?? 0) + X, y: frame.top + (view?.top ?? 0) + Y };
    });
    await expectOpened(page, () => page.touchscreen.tap(x, y));
  });
});
