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

/** Je Seitenvorlage, welche Kommentare darin anfangen und welche enden. */
const commentsPerPageStyle = async (page: Page, fileId: string) => {
  const styles = strFromU8(unzipSync(await storedDocx(page, fileId))["styles.xml"] ?? new Uint8Array());
  const names = (xml: string, tag: string) =>
    [...xml.matchAll(new RegExp(`<office:${tag} [^>]*office:name="([^"]+)"`, "g"))].map(([, name]) => name);
  return [...styles.matchAll(/<style:master-page [\s\S]*?<\/style:master-page>/g)].map(([xml]) => ({
    starts: names(xml, "annotation"),
    ends: names(xml, "annotation-end"),
  }));
};

// Endet ein Kommentar in einer Seitenvorlage, in der er nicht anfängt, öffnet LibreOffice die .odt nicht (#476).
for (const place of ["Kopfzeile", "Fußzeile"])
  test(`a comment in the ${place} of an .odt ends only where it starts`, async ({ page }, testInfo) => {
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
    const styles = await commentsPerPageStyle(page, fileId);
    expect(styles.length).toBeGreaterThan(1);
    expect(styles.flatMap(({ starts }) => starts)).toHaveLength(1);
    for (const { starts, ends } of styles) expect(ends).toEqual(starts);

    await page.reload();
    await expectEditorReady(page, errors);
    await page.getByRole("button", { name: "Kommentare", exact: true }).click();
    await expect(page.getByRole("article")).toContainText("Stimmt das?");
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });
