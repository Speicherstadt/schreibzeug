import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  insertImageFromMenu,
  openDocument,
  openFileId,
  openOwnFolder,
  signUp,
} from "./app";
import { cuttableConnection } from "./connection";
import { solidPng } from "./png";
import { formulaBar, goTo, nameBox } from "./sheet";
import { test } from "./test";
import { button, expectStored, sheet } from "./undo-editors";

/** Clara darf die Datei nur ansehen und öffnet sie (#768). */
const openAsViewer = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  const clara = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const connection = await cuttableConnection(clara);
  const own = credentialsFor(testInfo);
  const email = own.email.replace("@", "-clara@");
  await signUp(clara, { ...own, name: "Clara", email });
  const data = { email, role: "view" };
  expect((await page.request.put(`/api/nodes/${openFileId(page)}/shares`, { data })).ok()).toBe(true);
  const errors: string[] = [];
  clara.on("pageerror", ({ message }) => errors.push(message));
  await clara.goto(page.url());
  await expectEditorReady(clara, collectErrors(clara));
  return { clara, errors, connection };
};

type EngineWindow = {
  Asc: {
    editor: {
      wb: {
        getWorksheet(): {
          getVisibleRange(): { r1: number };
          getScrollCorrect(): number;
          objectRender: { getDrawingObjects(): unknown[] };
        };
      };
    };
  };
};

/** Die oberste Zeile, die zu sehen ist, wie viel davon abgeschnitten ist und wie viele Bilder auf dem Blatt liegen (cell/view/WorksheetView.js). */
const viewOf = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  return frame?.evaluate(() => {
    const view = (window as unknown as EngineWindow).Asc.editor.wb.getWorksheet();
    const images = view.objectRender.getDrawingObjects().length;
    return { top: view.getVisibleRange().r1, cut: Math.round(view.getScrollCorrect()), images };
  });
};

test("wer eine Tabelle nur ansieht, sieht ein Rückgängig und was danach kommt, an derselben Stelle", async ({
  page,
  browser,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await sheet.open(page, collectErrors(page));
  const fileId = openFileId(page);
  const has = async (text: string) => (await sheet.stored(page, fileId)).includes(text);
  await insertImageFromMenu(page, solidPng(90, 45, [30, 160, 60]));
  const { clara, errors } = await openAsViewer(page, browser, testInfo);

  await page.bringToFront();
  await goTo(page, "A201");
  await page.keyboard.type("Erst");
  await page.keyboard.press("Enter");
  // Zweimal: Auch nach dem ersten Neuöffnen geht es weiter.
  for (const text of ["Zweit", "Dritt"]) {
    await page.bringToFront();
    await goTo(page, "A202");
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
    await expectStored(page, () => has(text));
    await clara.bringToFront();
    await goTo(clara, "A202");
    await expect(formulaBar(clara)).toHaveValue(text);
    const before = await viewOf(clara);
    expect(before?.images).toBe(1);

    await page.bringToFront();
    await button(page, "Rückgängig");
    await expectStored(page, async () => !(await has(text)));
    await clara.bringToFront();
    await expect(formulaBar(clara)).toHaveValue("", { timeout: 15_000 });
    await expect(nameBox(clara)).toHaveValue("A202");
    expect(await viewOf(clara)).toEqual(before);
  }

  await page.bringToFront();
  await goTo(page, "A202");
  await page.keyboard.type("Neu");
  await page.keyboard.press("Enter");
  await clara.bringToFront();
  await expect(formulaBar(clara)).toHaveValue("Neu", { timeout: 15_000 });
  await goTo(clara, "A201");
  await expect(formulaBar(clara)).toHaveValue("Erst");
  expect(errors).toEqual([]);
});

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const SHEETS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";

/** Zwei Blätter: Auf dem zweiten ist jede dritte Zeile hoch, und die Zeilen 81 bis 140 sind ausgeblendet. */
const unevenRows = (): Uint8Array => {
  const row = (index: number) => {
    const height = index % 3 === 0 ? ' ht="60" customHeight="1"' : "";
    const hidden = index > 80 && index <= 140 ? ' hidden="1"' : "";
    return `<row r="${index}"${height}${hidden}><c r="A${index}"><v>${index}</v></c></row>`;
  };
  const sheet = (rows: string) =>
    `${XML}<worksheet xmlns="${SHEETS}"><sheetData>${rows}</sheetData></worksheet>`;
  const parts = {
    "[Content_Types].xml": `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TYPE}.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="${TYPE}.worksheet+xml"/></Types>`,
    "_rels/.rels": `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${XML}<workbook xmlns="${SHEETS}" xmlns:r="${RELS}"><sheets><sheet name="Eins" sheetId="1" r:id="rId1"/><sheet name="Zwei" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${RELS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${RELS}/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": sheet(row(1)),
    "xl/worksheets/sheet2.xml": sheet(Array.from({ length: 300 }, (_, index) => row(index + 1)).join("")),
  };
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, text]) => [name, strToU8(text)])));
};

test("Blatt und Ausschnitt bleiben auch zwischen ungleich hohen Zeilen, und Zurückgenommenes verschwindet überall", async ({
  page,
  browser,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  const file = { name: "ungleich.xlsx", mimeType: `${TYPE}.sheet`, buffer: Buffer.from(unevenRows()) };
  await page.getByTestId("upload-input").setInputFiles(file);
  await openDocument(page, "ungleich.xlsx", collectErrors(page));
  const { clara, errors } = await openAsViewer(page, browser, testInfo);
  const tab = (who: Page, name: string) => who.getByRole("tab", { name, exact: true });
  const note = (who: Page) => who.getByRole("article").filter({ hasText: "Kommt weg" });

  for (const who of [page, clara]) await tab(who, "Zwei").click();
  await page.bringToFront();
  await tab(page, "Zwei").dblclick();
  await page.getByRole("dialog").getByRole("textbox").fill("Umbenannt");
  await page.keyboard.press("Enter");
  await clara.bringToFront();
  await expect(tab(clara, "Umbenannt")).toHaveAttribute("aria-selected", "true");
  await goTo(clara, "C200");
  // Ein Stück weiter: Oben ist jetzt eine Zeile angeschnitten.
  await clara.mouse.move(640, 500);
  await clara.mouse.wheel(0, 130);
  await clara.getByRole("button", { name: "Kommentare", exact: true }).click();
  const before = await viewOf(clara);

  await page.bringToFront();
  await button(page, "Rückgängig");
  await clara.bringToFront();
  await expect(tab(clara, "Zwei")).toHaveAttribute("aria-selected", "true", { timeout: 15_000 });
  await expect.poll(() => viewOf(clara)).toEqual(before);

  await page.bringToFront();
  await goTo(page, "B2");
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Kommentar", exact: true }).click();
  await page.getByRole("textbox", { name: "Kommentar zur Zelle" }).fill("Kommt weg");
  await page.getByRole("button", { name: "Kommentieren", exact: true }).click();
  await expect(note(clara)).toHaveCount(1, { timeout: 15_000 });
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert", { timeout: 15_000 });
  await button(page, "Rückgängig");
  await expect(note(clara)).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => viewOf(clara)).toEqual(before);
  await expect(nameBox(clara)).toHaveValue("C200");
  expect(errors).toEqual([]);
});

test("ohne Netz beim Neuöffnen steht „Verbindet neu …“ da, bis es wieder da ist", async ({
  page,
  browser,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await sheet.open(page, collectErrors(page));
  const { clara, errors, connection } = await openAsViewer(page, browser, testInfo);
  const status = clara.getByTestId("editor-status");
  await page.bringToFront();
  await sheet.type(page, "Zweit");
  await goTo(clara, "A1");
  await expect(formulaBar(clara)).toHaveValue("Zweit");
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");

  // Die bestehende Verbindung bringt das Rückgängig noch, die neue kommt nicht zustande.
  connection.refuse();
  await button(page, "Rückgängig");
  await expect(status).toHaveText("Verbindet neu …");
  await connection.restore();
  await expect(status).toHaveText("Nur ansehen");
  await expect(formulaBar(clara)).toHaveValue("");
  await sheet.type(page, "Danach");
  await expect(formulaBar(clara)).toHaveValue("Danach");
  expect(errors).toEqual([]);
});
