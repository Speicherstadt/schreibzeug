import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { collectErrors, createFolder, documentText, expectEditorReady, rowAction } from "./app";
import { documentXml, paragraphTexts } from "./docx";
import { E2E_LOCAL_ROOT, E2E_LOCAL_TOKEN, E2E_LOCAL_URL } from "./local";

/**
 * Desktop-App: Eine offene Datei kommt in den Papierkorb, und am selben Ort entsteht eine neue gleichen Namens. Ältere
 * Versionen gibt es dort nicht, das alte Fenster darf sie nicht überschreiben (#790).
 */
test.use({ baseURL: E2E_LOCAL_URL });

const testFile = (name: string) => readFile(join(import.meta.dirname, "../test-files", name));
const link = (page: Page, name: string) => page.getByRole("link", { name, exact: true });
const openTop = (page: Page) => page.goto(`/api/local/unlock?token=${E2E_LOCAL_TOKEN}`);
const type = async (page: Page, text: string) => {
  await page.bringToFront();
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.type(text);
};

for (const deleted of ["Brief.docx", "Post"])
  test(`ein offenes Fenster überschreibt keine neue Datei gleichen Namens, gelöscht war „${deleted}“`, async ({
    page,
    context,
  }, testInfo) => {
    const top = `Gleicher Name ${deleted} ${testInfo.retry}`;
    const path = join(E2E_LOCAL_ROOT, top, "Post", "Brief.docx");
    await mkdir(join(E2E_LOCAL_ROOT, top, "Post"), { recursive: true });
    await writeFile(path, await testFile("hello.docx"));
    const stored = async () => paragraphTexts(documentXml(await readFile(path)));
    await openTop(page);
    for (const name of [top, "Post", "Brief.docx"]) await link(page, name).click();
    await expectEditorReady(page, collectErrors(page));
    // Einmal gespeichert: Sonst zeigte ein neues Fenster die neue Datei auch ohne eigene ID.
    await type(page, "Alt. ");
    await expect.poll(stored, { timeout: 30_000 }).toContain("Alt. Hallo Schreibzeug");

    const list = await context.newPage();
    await openTop(list);
    await link(list, top).click();
    if (deleted === "Brief.docx") await link(list, "Post").click();
    await rowAction(list, deleted, "In den Papierkorb");
    await expect(link(list, deleted)).toHaveCount(0);
    if (deleted === "Post") {
      await createFolder(list, "Post");
      await link(list, "Post").click();
    }
    const mimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const buffer = await testFile("einladung.docx");
    await list.getByTestId("upload-input").setInputFiles({ name: "Brief.docx", mimeType, buffer });
    await link(list, "Brief.docx").click();
    await expectEditorReady(list, collectErrors(list));
    expect(await documentText(list)).toContain("Einladung zum Projektstart");

    await type(page, "Weiter. ");
    await expect(page.getByTestId("save-notice")).toContainText("Diese Datei gibt es nicht mehr");
    await page.waitForTimeout(8_000); // Solange wartet das Speichern von selbst höchstens.
    expect((await stored())[0]).toBe("Einladung zum Projektstart");
    expect(await documentText(page)).toContain("Alt. Hallo Schreibzeug");
  });
