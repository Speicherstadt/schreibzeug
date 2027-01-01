import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { collectErrors, openDocument, openOwnFolder, upload } from "./app";

/** Ein Kommentar, den die Engine ablehnt. */

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");

const refuseComment = async (page: Page) => {
  const field = page.getByRole("textbox", { name: "Kommentar zur Auswahl" });
  await field.fill("Bitte prüfen");
  await field.press("Control+Enter");
  await expect(field).toHaveValue("Bitte prüfen");
  return page.getByRole("alert");
};

test("while the connection is lost, the message does not blame the place", async ({ page }, testInfo) => {
  const cut: { isCut: boolean; close: () => Promise<void> } = { isCut: false, close: async () => {} };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    if (cut.isCut) return void socket.close();
    socket.connectToServer();
    cut.close = () => socket.close();
  });
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", collectErrors(page));
  await page.getByRole("button", { name: "Kommentar hinzufügen" }).click();
  cut.isCut = true;
  await cut.close();
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-connected", "false");
  const alert = await refuseComment(page);
  await expect(alert).toContainText("nicht angelegt");
  await expect(alert).not.toContainText("gesperrt");
});

test("a place the file itself locks for good is not called locked for the moment", async ({
  page,
}, testInfo) => {
  const parts = unzipSync(readFileSync(helloDocx));
  const xml = strFromU8(parts["word/document.xml"] as Uint8Array);
  parts["word/document.xml"] = strToU8(
    xml.replace(
      /<w:p>[\s\S]*?<\/w:p>/,
      (paragraph) =>
        `<w:sdt><w:sdtPr><w:id w:val="123"/><w:lock w:val="sdtContentLocked"/></w:sdtPr><w:sdtContent>${paragraph}</w:sdtContent></w:sdt>`,
    ),
  );
  await openOwnFolder(page, testInfo);
  await page.getByTestId("upload-input").setInputFiles({
    name: "vorlage.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: Buffer.from(zipSync(parts)),
  });
  await openDocument(page, "vorlage.docx", collectErrors(page));
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Control+Shift+ArrowRight");
  await page.getByRole("button", { name: "Kommentar hinzufügen" }).click();
  const alert = await refuseComment(page);
  await expect(alert).toContainText("nicht angelegt");
  await expect(alert).not.toContainText("gesperrt");
});
