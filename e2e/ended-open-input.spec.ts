import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo, type WebSocketRoute } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import {
  collectErrors,
  createFile,
  downloadWithName,
  expectEditorReady,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  storedDocx,
  upload,
} from "./app";
import { partXml } from "./docx";
import { click, fieldState, openField, typeIntoField } from "./pdf-page";
import { goTo } from "./sheet";
import { test } from "./test";

/*
 * Reißt die Verbindung ab, während noch in ein Feld getippt wird (#448): Das Getippte steht zu lesen da,
 * also muss es nach der Rückkehr gespeichert werden, und gibt der Editor auf, in der Kopie stehen. Die
 * Meldung darf dann nicht zum Neuladen raten, ohne die Kopie zu nennen.
 */

const NAME = { name: "name", at: [240, 716] } as const;
const BESIDE = [240, 500] as const;

/**
 * Annas Leitung zum Relay: `cut` trennt sie kurz, `cutForGood` für immer (4404, sonst dauerte es 90 s), und
 * speichern kann sie dann auch nicht mehr, wie bei einem Server, der weg ist.
 */
const lineOf = async (page: Page) => {
  const line = { links: [] as WebSocketRoute[], silent: false, gone: false };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    if (line.gone) return void socket.close({ code: 4404, reason: "Not found" });
    const server = socket.connectToServer();
    line.links.push(socket);
    socket.onMessage((data) => {
      if (!line.silent) server.send(data);
    });
    server.onMessage((data) => {
      if (!line.silent) socket.send(data);
    });
  });
  const cut = async () => {
    await (line.links.at(-1) as WebSocketRoute).close();
    line.silent = false;
  };
  return {
    cut,
    /** Noch nicht getrennt, aber nichts kommt mehr an. */
    silence: () => {
      line.silent = true;
    },
    cutForGood: async () => {
      line.gone = true;
      await page.route(/\/api\/files\/[^/]+\/content$/, (route) =>
        route.request().method() === "PUT" ? route.abort() : route.fallback(),
      );
      return cut();
    },
  };
};

const status = (page: Page) => page.getByTestId("editor-status");

const copyOf = async (page: Page): Promise<Uint8Array> => {
  const { file } = await downloadWithName(page, () =>
    page.getByRole("button", { name: "Herunterladen", exact: true }).first().click(),
  );
  return new Uint8Array(await readFile(await file.path()));
};

const nameIn = async (pdf: Uint8Array) =>
  (await PDFDocument.load(pdf)).getForm().getTextField("name").getText() ?? "";

const openFormular = async (page: Page, testInfo: TestInfo) => {
  const line = await lineOf(page);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/formular.pdf"), "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  return line;
};

const joinBen = async (browser: Browser, page: Page, testInfo: TestInfo) => {
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  return ben.page;
};

for (const together of [false, true]) {
  const who = together ? "zu zweit" : "allein";

  test(`PDF ${who}, was beim Aufgeben in einem offenen Feld steht, ist in der Kopie`, async ({
    page,
    browser,
  }, testInfo) => {
    const line = await openFormular(page, testInfo);
    if (together) await joinBen(browser, page, testInfo);
    await openField(page, NAME);
    await typeIntoField(page, "name", "Anna");
    await line.cutForGood();
    await expect(page.getByTestId("save-notice")).toContainText("Lade eine Kopie herunter", {
      timeout: 15_000,
    });
    await expect(status(page)).toHaveAttribute("data-modified", "true");
    // Länger, als die Engine auf eine Sperre wartet: Danach nähme sie das Übernommene zurück.
    await page.waitForTimeout(12_000);
    expect(await nameIn(await copyOf(page))).toBe("Anna");
  });

  test(`Tabelle ${who}, was beim Aufgeben in einer offenen Zelle steht, ist in der Kopie`, async ({
    page,
    browser,
  }, testInfo) => {
    const line = await lineOf(page);
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await createFile(page, "Tabelle", "Kasse");
    await expectEditorReady(page, errors);
    if (together) await joinBen(browser, page, testInfo);
    await goTo(page, "A1");
    await page.keyboard.type("Anna Berger", { delay: 60 });
    await line.cutForGood();
    await expect(page.getByTestId("save-notice")).toContainText("Lade eine Kopie herunter", {
      timeout: 15_000,
    });
    await page.waitForTimeout(12_000);
    expect(partXml(await copyOf(page), "xl/sharedStrings.xml")).toContain("Anna Berger");
  });
}

for (const silent of [false, true]) {
  test(`PDF zu zweit, was beim Abriss in einem offenen Feld steht, ist nach der Rückkehr gespeichert${silent ? ", auch wenn das Relay schon vor der letzten Taste schwieg" : ""}`, async ({
    page,
    browser,
  }, testInfo) => {
    const line = await openFormular(page, testInfo);
    const fileId = openFileId(page);
    const ben = await joinBen(browser, page, testInfo);
    await openField(page, NAME);
    await typeIntoField(page, "name", "Anna");
    await click(page, BESIDE);
    await expect.poll(async () => nameIn(await storedDocx(page, fileId)), { timeout: 30_000 }).toBe("Anna");

    await openField(page, NAME);
    await page.keyboard.press("End");
    if (silent) line.silence();
    // Eine Taste im Feld wartet nicht auf das Relay (editor-core pdf-form-together.ts).
    await page.keyboard.type("B");
    await expect.poll(() => fieldState(page, "name")).toMatchObject({ text: "AnnaB", waiting: false });
    await line.cut();
    await expect(status(page)).toHaveAttribute("data-connected", "false");
    await expect(status(page)).toHaveAttribute("data-connected", "true", { timeout: 15_000 });
    await page.waitForTimeout(12_000);
    await expect(status(page)).toHaveText("Gespeichert", { timeout: 30_000 });
    for (const one of [page, ben]) expect((await fieldState(one, "name")).text).toBe("AnnaB");
    expect(await nameIn(await storedDocx(page, fileId))).toBe("AnnaB");
  });
}

test("PDF zu zweit, nach einem Abriss, vor dem das Relay schon schwieg, geht es im Feld gleich weiter", async ({
  page,
  browser,
}, testInfo) => {
  const line = await openFormular(page, testInfo);
  const fileId = openFileId(page);
  const ben = await joinBen(browser, page, testInfo);
  await openField(page, NAME);
  await typeIntoField(page, "name", "Anna");
  await click(page, BESIDE);
  await expect.poll(async () => nameIn(await storedDocx(page, fileId)), { timeout: 30_000 }).toBe("Anna");

  await openField(page, NAME);
  await page.keyboard.press("End");
  line.silence();
  await page.keyboard.type("B");
  await expect.poll(() => fieldState(page, "name")).toMatchObject({ text: "AnnaB", waiting: false });
  await line.cut();
  await expect(status(page)).toHaveAttribute("data-connected", "false");
  await expect(status(page)).toHaveAttribute("data-connected", "true", { timeout: 15_000 });

  // Fragte die Engine beim Abriss nach dem Feld, wartet sie noch bis zu zehn Sekunden auf die Antwort von vorher.
  await openField(page, NAME);
  await page.keyboard.press("End");
  await page.keyboard.type("C");
  await expect
    .poll(() => fieldState(page, "name"), { timeout: 30_000 })
    .toMatchObject({ text: "AnnaBC", waiting: false });
  await click(page, BESIDE);
  await expect.poll(async () => nameIn(await storedDocx(page, fileId)), { timeout: 40_000 }).toBe("AnnaBC");
  await expect.poll(async () => (await fieldState(ben, "name")).text).toBe("AnnaBC");
});
