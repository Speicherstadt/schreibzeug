import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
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

const insert = async (page: Page, entry: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menu", { name: "Einfügen" }).getByRole("menuitem", { name: entry }).first().click();
};

/** Je Seitenvorlage, ob der Text sie benutzt und welche Kommentare darin anfangen und enden. */
const commentsPerPageStyle = async (page: Page, fileId: string) => {
  const parts = unzipSync(await storedDocx(page, fileId));
  const text = (part: string) => strFromU8(parts[part] ?? new Uint8Array());
  const names = (xml: string, tag: string) =>
    [...xml.matchAll(new RegExp(`<office:${tag} [^>]*office:name="([^"]+)"`, "g"))].map(([, name]) => name);
  return [
    ...text("styles.xml").matchAll(
      /<style:master-page style:name="([^"]+)"[^>]*[^/]>[\s\S]*?<\/style:master-page>/g,
    ),
  ].map(([xml, name]) => ({
    isUsed: text("content.xml").includes(`style:master-page-name="${name}"`),
    starts: names(xml, "annotation"),
    ends: names(xml, "annotation-end"),
  }));
};

const expectWholeWhereUsed = async (page: Page, fileId: string) => {
  const styles = await commentsPerPageStyle(page, fileId);
  expect(styles.filter(({ starts }) => starts.length > 0)).toEqual([
    { isUsed: true, starts: [expect.any(String)], ends: [expect.any(String)] },
  ]);
  for (const { starts, ends } of styles) expect(ends).toEqual(starts);
};

// Endet ein Kommentar in einer Seitenvorlage, in der er nicht anfängt, öffnet LibreOffice die .odt nicht, und in
// einer, die der Text nicht benutzt, sieht man ihn dort nicht (#476).
for (const place of ["Kopfzeile", "Fußzeile"])
  test(`a comment in the ${place} of an .odt is whole where the text uses it`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, join(import.meta.dirname, "../test-files/angebot.odt"), "angebot.odt");
    await openDocument(page, "angebot.odt", errors);
    const fileId = openFileId(page);
    await page.getByTestId("engine-frame").click({ position: { x: 640, y: 260 } });
    await insert(page, `${place} bearbeiten`);
    await page.keyboard.type("Entwurf");
    await insert(page, "Kommentar");
    await page.getByRole("textbox", { name: "Kommentar zur Auswahl" }).fill("Stimmt das?");
    await page.keyboard.press("Control+Enter");
    await expect(page.getByRole("article")).toContainText("Stimmt das?");
    await save(page);
    await expectWholeWhereUsed(page, fileId);

    // Noch einmal gespeichert, ist er immer noch da.
    await page.reload();
    await expectEditorReady(page, errors);
    await page.getByRole("button", { name: "Kommentare", exact: true }).click();
    await expect(page.getByRole("article")).toContainText("Stimmt das?");
    await page.getByRole("textbox", { name: "Antworten" }).fill("Ja");
    await page.keyboard.press("Control+Enter");
    await save(page);
    const styles = await commentsPerPageStyle(page, fileId);
    expect(styles.filter(({ isUsed, starts }) => isUsed && starts.length > 0)).toHaveLength(1);
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });
