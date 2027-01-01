import { join } from "node:path";
import { expect, type Page, type WebSocketRoute } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { collectErrors, openAs, openDocument, openFileId, openOwnFolder, storedDocx, upload } from "./app";
import { click, fieldState, openField, typeIntoField } from "./pdf-page";
import { test } from "./test";

const NAME = { name: "name", at: [240, 716] } as const;
const BESIDE = [240, 500] as const;

/**
 * Annas Leitung zum Relay: `silence` lässt sie erst still sterben (nichts kommt mehr an, sie steht aber
 * noch, wie beim Wechsel des WLANs), `cut` reißt sie ab. Danach verbindet sich der Editor wieder.
 */
const lineOf = async (page: Page) => {
  const line = { silent: false, links: [] as WebSocketRoute[] };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    line.links.push(socket);
    socket.onMessage((data) => {
      if (!line.silent) server.send(data);
    });
    server.onMessage((data) => {
      if (!line.silent) socket.send(data);
    });
  });
  return {
    silence: () => {
      line.silent = true;
    },
    cut: async () => {
      await (line.links.at(-1) as WebSocketRoute).close();
      line.silent = false;
    },
  };
};

const storedName = async (page: Page, fileId: string) =>
  (await PDFDocument.load(await storedDocx(page, fileId))).getForm().getTextField("name").getText() ?? "";

test("a form field keeps its text when the connection drops while someone types on", async ({
  page,
  browser,
}, testInfo) => {
  const errors = collectErrors(page);
  const line = await lineOf(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/formular.pdf"), "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const fileId = openFileId(page);
  const ben = await openAs(browser, page.url(), testInfo);
  const status = page.getByTestId("editor-status");

  await page.bringToFront();
  await openField(page, NAME);
  await typeIntoField(page, "name", "Anna");
  await click(page, BESIDE);
  await expect.poll(() => storedName(page, fileId), { timeout: 30_000 }).toBe("Anna");
  await expect.poll(async () => (await fieldState(ben.page, "name")).text).toBe("Anna");

  // Die Leitung ist schon tot, wenn die nächste Taste kommt; dann reißt sie ab.
  await openField(page, NAME);
  await page.keyboard.press("End");
  line.silence();
  await page.keyboard.type("B");
  await expect.poll(async () => (await fieldState(page, "name")).text).toBe("AnnaB");
  await line.cut();
  await expect(status).toHaveAttribute("data-connected", "false");
  await expect(status).toHaveAttribute("data-connected", "true", { timeout: 15_000 });

  // Bliebe eine Anfrage nach der Sperre offen, nähme die Engine nach 10 s etwas zurück, und zwar das
  // zuletzt ausgefüllte Feld (common/docscoapi.js askLock, word/Editor/CollaborativeEditing.js
  // OnCallback_AskLock).
  await page.waitForTimeout(12_000);
  await expect(status).toHaveText("Gespeichert", { timeout: 30_000 });
  for (const who of [page, ben.page])
    expect.soft((await fieldState(who, "name")).text, "im Editor").toContain("Anna");
  expect(await storedName(page, fileId), "in der Datei").toContain("Anna");
});
