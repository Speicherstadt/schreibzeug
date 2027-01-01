import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { expectEditorReady, openDocument, openFileId, openOwnFolder, save, storedDocx, upload } from "./app";
import { secondPerson, shareWith } from "./share";
import { formulaBar, goTo } from "./sheet";
import { test } from "./test";

const preise = join(import.meta.dirname, "../test-files/preise.xlsx");

/** Was mit der Verbindung verloren geht: die Antwort des Relays auf ein leeres Speichern oder schon die Meldung. */
type Lost = "answer" | "message";

/**
 * Trennt die Verbindung, sobald nach `arm` ein Speichern ohne eigene Änderungen läuft (sdkjs common/docscoapi.js
 * unLockDocument), und danach noch `again`-mal, bevor die Engine wieder angemeldet ist.
 */
const cutAtEmptySave = async (page: Page, lost: Lost, again: number) => {
  const state = { armed: false, cuts: 0 };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    const link = { saving: false, cut: false };
    const cut = () => {
      link.cut = true;
      state.cuts += 1;
      void server.close();
      void socket.close();
    };
    socket.onMessage((data) => {
      if (link.cut) return;
      const { type, isSave } = JSON.parse(String(data));
      if (state.armed && type === "unLockDocument" && isSave) {
        state.armed = false;
        link.saving = true;
        if (lost === "message") return cut();
      }
      server.send(data);
    });
    server.onMessage((data) => {
      if (link.cut) return;
      const { type } = JSON.parse(String(data));
      if (link.saving && type === "unSaveLock") return cut();
      if (state.cuts > 0 && state.cuts <= again && type === "auth") return cut();
      socket.send(data);
    });
  });
  return {
    arm: () => {
      state.armed = true;
    },
    cuts: () => state.cuts,
  };
};

const enter = async (page: Page, cell: string, text: string) => {
  await page.bringToFront();
  await goTo(page, cell);
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
};

const expectCell = async (page: Page, cell: string, text: string) => {
  await page.bringToFront();
  await expect(async () => {
    await goTo(page, cell);
    await expect(formulaBar(page)).toHaveValue(text, { timeout: 500 });
  }).toPass({ timeout: 15_000 });
};

const openTogether = async (page: Page, ben: { page: Page; email: string }, testInfo: TestInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, preise, "preise.xlsx");
  await openDocument(page, "preise.xlsx", []);
  await shareWith(page, ben.email, "Darf bearbeiten");
  await ben.page.goto(page.url());
  await expectEditorReady(ben.page, []);
};

for (const { what, lost, again } of [
  { what: "the relay's answer is lost", lost: "answer", again: 0 },
  { what: "the relay never hears of it", lost: "message", again: 0 },
  { what: "the connection breaks twice", lost: "answer", again: 1 },
] as const)
  test(`a sheet goes on after a break right after someone else's entry: ${what} (#653)`, async ({
    page,
    browser,
  }, testInfo) => {
    const connection = await cutAtEmptySave(page, lost, again);
    const ben = await secondPerson(browser, testInfo);
    await openTogether(page, ben, testInfo);
    // Erst sind beide aufeinander eingestellt.
    await enter(page, "E1", "Anna");
    await expectCell(ben.page, "E1", "Anna");

    connection.arm();
    await enter(ben.page, "E2", "Ben");
    await expect.poll(connection.cuts).toBe(again + 1);
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-connected", "true", {
      timeout: 20_000,
    });
    await expectCell(page, "E2", "Ben");

    await enter(page, "E3", "Nachher");
    await expectCell(ben.page, "E3", "Nachher");
    await enter(ben.page, "E4", "Weiter");
    await expectCell(page, "E4", "Weiter");

    await save(page);
    const file = unzipSync(await storedDocx(page, openFileId(page)));
    const strings = strFromU8(file["xl/sharedStrings.xml"] as Uint8Array);
    for (const text of ["Ben", "Nachher", "Weiter"]) expect(strings.split(`>${text}<`)).toHaveLength(2);
    await ben.page.context().close();
  });
