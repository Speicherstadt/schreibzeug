import { expect, type Page } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

/** The engine's frame, where the spreadsheet's name box and formula bar are. */
const frame = (page: Page) => page.frameLocator('[data-testid="engine-frame"]');

/** The name box: the reference of the active cell. */
export const nameBox = (page: Page) => frame(page).locator("#name-box");

/** Selects a cell through the name box, as a person types a reference there. */
export const goTo = async (page: Page, reference: string) => {
  const box = nameBox(page);
  await box.fill(reference);
  await box.press("Enter");
  await expect(box).toHaveValue(reference);
};

/** The formula bar: what the active cell holds. */
export const formulaBar = (page: Page) => frame(page).locator("#ce-cell-content");

/** Die .xlsx mit Blattschutz auf dem ersten Blatt, wie Excel ihn schreibt (ECMA-376-1, 18.3.1.85). */
export const protectSheet = (xlsx: Uint8Array, attributes: string): Uint8Array => {
  const files = unzipSync(xlsx);
  const sheet = "xl/worksheets/sheet1.xml";
  const xml = strFromU8(files[sheet] as Uint8Array);
  const locked = xml.replace("</sheetData>", `</sheetData><sheetProtection ${attributes}/>`);
  return zipSync({ ...files, [sheet]: strToU8(locked) });
};
