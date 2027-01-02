import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  insertImageFromMenu,
  openFileId,
  openOwnFolder,
  signUp,
} from "./app";
import { solidPng } from "./png";
import { formulaBar, goTo, nameBox } from "./sheet";
import { test } from "./test";
import { button, expectStored, sheet } from "./undo-editors";

/** Clara darf die Datei nur ansehen und öffnet sie (#768). */
const openAsViewer = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  const clara = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const own = credentialsFor(testInfo);
  const email = own.email.replace("@", "-clara@");
  await signUp(clara, { ...own, name: "Clara", email });
  const data = { email, role: "view" };
  expect((await page.request.put(`/api/nodes/${openFileId(page)}/shares`, { data })).ok()).toBe(true);
  const errors: string[] = [];
  clara.on("pageerror", ({ message }) => errors.push(message));
  await clara.goto(page.url());
  await expectEditorReady(clara, collectErrors(clara));
  return { clara, errors };
};

type EngineWindow = {
  Asc: {
    editor: {
      wb: {
        getWorksheet(): {
          getVisibleRange(): { r1: number };
          objectRender: { getDrawingObjects(): unknown[] };
        };
      };
    };
  };
};

/** Die oberste Zeile, die zu sehen ist, und wie viele Bilder auf dem Blatt liegen (cell/view/WorksheetView.js). */
const viewOf = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  return frame?.evaluate(() => {
    const view = (window as unknown as EngineWindow).Asc.editor.wb.getWorksheet();
    return { top: view.getVisibleRange().r1, images: view.objectRender.getDrawingObjects().length };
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
