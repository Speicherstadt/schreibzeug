import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedXml,
  upload,
} from "./app";
import { paragraphTexts } from "./docx";
import { callTool, writeToken } from "./mcp";
import { goTo } from "./sheet";

/*
 * Speichern gleich nach einer Änderung (#414): Die Engine sendet sie von selbst erst nach ein bis zwei
 * Sekunden. Speicherte der Editor vorher, zählte das Protokoll sie danach als neu, und das Autosave
 * legte dieselbe Version ein zweites Mal an.
 */

/** Länger als das Senden ans Relay (1–2 s) und das Autosave danach (3 s). */
const QUIET_MS = 8_000;

const versionsOf = async (page: Page) =>
  ((await (await page.request.get(`/api/files/${openFileId(page)}/versions`)).json()) as unknown[]).length;

const openWord = async (page: Page) => {
  await upload(page, join(import.meta.dirname, "../test-files/hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", collectErrors(page));
};
const openSheet = async (page: Page) => {
  await createFile(page, "Tabelle", "Haushalt");
  await expectEditorReady(page, collectErrors(page));
};
const openSlides = async (page: Page) => {
  await upload(page, join(import.meta.dirname, "../test-files/vortrag.pptx"), "vortrag.pptx");
  await openDocument(page, "vortrag.pptx", collectErrors(page));
};

const openPdf = async (page: Page) => {
  await upload(page, join(import.meta.dirname, "../test-files/formular.pdf"), "formular.pdf");
  await openDocument(page, "formular.pdf", collectErrors(page));
};

const typeText = async (page: Page, text: string) => {
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.type(text);
};
const typeCell = async (page: Page) => {
  await goTo(page, "A1");
  await page.keyboard.type("Miete");
  await page.keyboard.press("Enter");
};
const typeTitle = async (page: Page) => {
  const frame = page.getByTestId("engine-frame");
  const box = await frame.boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  // In den Titel, rechts von der Folienliste (presentation.spec.ts editTitle).
  await frame.click({ position: { x: 260 + (box.width - 260) / 2, y: box.height * 0.4 } });
  await page.keyboard.press("End");
  await page.keyboard.type("Neu");
};

/** Ins Feld „name“ (pdf.spec.ts onPage); es bleibt offen, erst das Speichern übernimmt den Wert. */
const typeField = async (page: Page) => {
  const frame = page.getByTestId("engine-frame");
  const box = await frame.boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const scale = (box.width - 180 - 40 - 14) / 595;
  await frame.click({ position: { x: 200 + 240 * scale, y: 20 + (842 - 716) * scale } });
  await page.keyboard.type("Tristan");
};

/** Lässt den Assistenten ändern und erlaubt es ihm in der offenen Datei. */
const assistant = (tool: string, args: Record<string, unknown>) => async (page: Page) => {
  const token = await writeToken(page.request);
  const job = callTool(page.request, token, tool, { id: openFileId(page), ...args });
  await page.getByRole("button", { name: "Erlauben" }).click();
  expect((await job).isError ?? false).toBe(false);
};

const cells = { sheet: "Tabelle1", range: "A1", values: [["Miete", 900]] };
const words = { search: "Schreibzeug", replace: "Claude" };

/** Öffnet die Datei, ändert sie mit `change` und nennt, wie viele Versionen es danach mehr sind. */
const newVersions = async (
  page: Page,
  testInfo: TestInfo,
  open: (page: Page) => Promise<void>,
  change: (page: Page) => Promise<void>,
) => {
  await openOwnFolder(page, testInfo);
  await open(page);
  const before = await versionsOf(page);
  await change(page);
  await expect.poll(() => versionsOf(page)).toBeGreaterThan(before);
  await page.waitForTimeout(QUIET_MS);
  return (await versionsOf(page)) - before;
};

for (const [name, open, change] of [
  ["Text", openWord, assistant("replace_text", words)],
  ["Tabelle", openSheet, assistant("set_cells", cells)],
] as const)
  test(`${name}, ein Auftrag des Assistenten legt eine Version an`, async ({ page }, testInfo) => {
    expect(await newVersions(page, testInfo, open, change)).toBe(1);
  });

for (const [name, open, change] of [
  ["Text", openWord, (page: Page) => typeText(page, "x")],
  ["Tabelle", openSheet, typeCell],
  ["Präsentation", openSlides, typeTitle],
  ["PDF", openPdf, typeField],
] as const)
  test(`${name}, tippen und sofort Strg+S legt eine Version an`, async ({ page }, testInfo) => {
    const typeAndSave = async () => {
      await change(page);
      await page.keyboard.press("Control+s");
    };
    expect(await newVersions(page, testInfo, open, typeAndSave)).toBe(1);
  });

test("Wer während des Speicherns weitertippt, bekommt auch das gespeichert", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await openWord(page);
  await typeText(page, "Eins");
  await page.keyboard.press("Control+s");
  await page.keyboard.type("Zwei");
  await expect
    .poll(async () => paragraphTexts(await storedXml(page, openFileId(page))).join("|"))
    .toContain("EinsZwei");
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");
});

test("Antwortet das Relay nicht, wird trotzdem gespeichert", async ({ page }, testInfo) => {
  let silent = false;
  await page.context().routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => (silent ? undefined : socket.send(message)));
  });
  await openOwnFolder(page, testInfo);
  await openWord(page);
  silent = true;
  await typeText(page, "Offline");
  await save(page);
  expect(paragraphTexts(await storedXml(page, openFileId(page))).join("|")).toContain("Offline");
  const versions = await versionsOf(page);
  await page.waitForTimeout(QUIET_MS);
  expect(await versionsOf(page)).toBe(versions);
});

test("Zu zweit speichert nach einer Änderung nur einer", async ({ page, browser }, testInfo) => {
  const typeForTwo = async () => {
    await openAs(browser, page.url(), testInfo);
    await page.bringToFront();
    await typeText(page, "x");
    await page.keyboard.press("Control+s");
    await page.waitForTimeout(10_000); // die andere Person speichert erst nach 15 s (AUTOSAVE_DELAY.fallback)
  };
  expect(await newVersions(page, testInfo, openWord, typeForTwo)).toBe(1);
});
