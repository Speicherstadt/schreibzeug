import { expect, type Page } from "@playwright/test";
import {
  collectErrors,
  createDocument,
  expectEditorReady,
  openAs,
  openFileId,
  openOwnFolder,
  save,
  storedXml,
} from "./app";
import { paragraphTexts } from "./docx";
import { test } from "./test";

type EngineWindow = {
  AscCommon: { History: { Index: number } };
  editor: { WordControl: { m_oLogicDocument: { Content: { TableGrid?: unknown[] }[] } } };
};

const engineOf = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame;
};

/** Was beim Relay ist, steht nicht mehr im eigenen Verlauf (word/Editor/Document.js Document_Undo). */
const sent = async (page: Page) => {
  const engine = await engineOf(page);
  await expect
    .poll(() => engine.evaluate(() => (window as unknown as EngineWindow).AscCommon.History.Index))
    .toBe(-1);
};

/** Die Spalten der Tabelle, wie sie die Kopie dieser Seite zeigt. */
const columns = async (page: Page) =>
  (await engineOf(page)).evaluate(
    () =>
      (window as unknown as EngineWindow).editor.WordControl.m_oLogicDocument.Content.find(
        ({ TableGrid }) => TableGrid,
      )?.TableGrid?.length,
  );

for (const [way, undo] of [
  ["the button", (page: Page) => page.getByRole("button", { name: "Rückgängig", exact: true }).click()],
  ["Ctrl+Z", (page: Page) => page.keyboard.press("ControlOrMeta+z")],
] as const) {
  test(`undoing a new column together with ${way} takes back nothing else (#579)`, async ({
    page,
    browser,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await createDocument(page, "Tabelle");
    await expectEditorReady(page, errors);
    const ben = await openAs(browser, page.url(), testInfo);
    await page.bringToFront();
    const table = page.getByRole("toolbar").getByRole("button", { name: "Tabelle", exact: true });
    await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
    await table.click();
    await page.getByRole("button", { name: "Tabelle 2 × 2", exact: true }).click();
    await page.keyboard.type("wichtig");
    await sent(page);
    // In der letzten Spalte: Die neue ist die dritte, die Tabelle hat aber nur zwei Zeilen.
    await page.keyboard.press("Tab");
    await table.click();
    await page.getByRole("menuitem", { name: "Spalte rechts einfügen" }).click();
    await sent(page);
    await expect.poll(() => columns(ben.page)).toBe(3);
    await undo(page);
    for (const who of [page, ben.page]) await expect.poll(() => columns(who)).toBe(2);

    // Erst das nächste Speichern nahm noch etwas zurück.
    await page.keyboard.type("danach");
    await sent(page);
    await page.waitForTimeout(2_000);
    await save(page);
    const xml = await storedXml(page, openFileId(page));
    expect(paragraphTexts(xml).join(" ")).toContain("wichtig");
    expect(paragraphTexts(xml).join(" ")).toContain("danach");
    expect(xml.match(/<w:gridCol /g)).toHaveLength(2);
    expect(errors).toEqual([]);
  });
}
