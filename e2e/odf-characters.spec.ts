import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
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
import { formulaBar, goTo } from "./sheet";
import { test } from "./test";

/** Zeichen über U+FFFF in OpenDocument: x2t liest sie nur, wie odf-characters.ts sie ihm schreibt. */

/** Einfach, mit Hautton, verbunden, eine Flagge und zwei seltene Schriftzeichen; am letzten scheiterte das Öffnen. */
const TEXT = "😀 👍🏽 👨‍👩‍👧 🇩🇪 𠮷 \u{2d800}";
/** Dasselbe, das erste Zeichen als Verweis: So schreiben es manche Programme. */
const WRITTEN = TEXT.replace("😀", "&#x1F600;");

const contentOf = (file: Uint8Array) => strFromU8(unzipSync(file)["content.xml"] ?? new Uint8Array());

/** Eine Testdatei, in deren Inhalt überall `from` durch `to` ersetzt ist. */
const testFileWith = (name: string, from: string, to: string) => {
  const file = readFileSync(join(import.meta.dirname, "../test-files", name));
  const parts = unzipSync(file);
  return zipSync({
    ...parts,
    mimetype: [parts.mimetype ?? new Uint8Array(), { level: 0 }],
    "content.xml": strToU8(contentOf(file).replaceAll(from, to)),
  });
};

const typeAtStart = async (page: Page) => {
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 260 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("Neu ");
};

const typeInCell = async (page: Page) => {
  await goTo(page, "A2");
  await expect(formulaBar(page)).toHaveValue(TEXT);
  await goTo(page, "A9");
  await page.keyboard.type("Neu");
  await page.keyboard.press("Enter");
};

const addComment = async (page: Page) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Kommentar", exact: true }).click();
  await page.getByRole("textbox", { name: "Kommentar zur Folie" }).fill("Neu");
  await page.keyboard.press("Control+Enter");
  await expect(page.getByRole("article").filter({ hasText: "Neu" }).first()).toBeVisible();
};

for (const [name, replaced, edit] of [
  ["angebot.odt", "Angebot Lagerverwaltung", typeAtStart],
  ["preise.ods", "Barcode-Scanner", typeInCell],
  ["vortrag.odp", "Lagerverwaltung", addComment],
] as const)
  test(`emoji and rare characters in ${name} stay through two saves`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    const file = testInfo.outputPath(name);
    writeFileSync(file, testFileWith(name, replaced, WRITTEN));
    await openOwnFolder(page, testInfo);
    await upload(page, file, name);
    await openDocument(page, name, errors);
    const fileId = openFileId(page);
    for (const _ of ["one", "two"]) {
      await edit(page);
      await save(page);
      const content = contentOf(await storedDocx(page, fileId));
      expect(content).toContain("Neu");
      expect(content.replace(/<[^>]*>/g, "")).toContain(TEXT);
      await page.reload();
      await expectEditorReady(page, errors);
    }
  });
