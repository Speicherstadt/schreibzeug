import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  storedXml,
  upload,
} from "./app";
import { paragraphTexts, partXml } from "./docx";
import { type Field, fieldState, openField } from "./pdf-page";
import { goTo } from "./sheet";
import { paragraphs } from "./typing-together";

/**
 * Bekommt eine Schriftanfrage weder Antwort noch Fehler, gibt der Editor die Schrift nach einer Weile auf, und was
 * man in der Zeit tippte, kommt ins Dokument (silent-fonts.ts, #611).
 */

const FONTS = /\/fonts\//;
/** FONT_SILENCE_MS in silent-fonts.ts; für den Test vergeht sie schneller. */
const SILENCE_MS = 8_000;
const SHORT_MS = 1_000;

test.beforeEach(({ page }) =>
  page.addInitScript(
    ([silence, short]) => {
      const wait = window.setTimeout.bind(window);
      window.setTimeout = ((run: () => void, ms?: number, ...args: unknown[]) =>
        wait(run, ms === silence ? short : ms, ...args)) as typeof window.setTimeout;
    },
    [SILENCE_MS, SHORT_MS] as const,
  ),
);

/** Weder Antwort noch Fehler: Die Anfrage bleibt offen. */
const silenceFonts = (page: Page) => page.route(FONTS, () => {});

const openNew = async (
  page: Page,
  testInfo: TestInfo,
  kind: "Dokument" | "Tabelle" | "Präsentation" = "Dokument",
) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, kind, "Neu");
  await expectEditorReady(page, errors);
};
const intoPage = (page: Page) =>
  page
    .locator("iframe")
    .first()
    .click({ position: { x: 640, y: 210 } });

const storedTexts = async (page: Page) => {
  await save(page);
  return paragraphTexts(await storedXml(page, openFileId(page)));
};

const TEXT = "Er sagt „Zitat“ und geht";

test("typing goes on in a document when the request for a font gets no answer", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo);
  await intoPage(page);
  await silenceFonts(page);
  await page.keyboard.type(TEXT, { delay: 80 });
  await expect(async () => expect(await storedTexts(page)).toEqual([TEXT])).toPass({ timeout: 30_000 });
});

test("a font that loads slowly is not given up", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  await intoPage(page);
  const network = await page.context().newCDPSession(page);
  // Für 日 sind es rund 4 MB, also mehrere Sekunden, viel länger als die Grenze hier.
  await network.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 0,
    downloadThroughput: 1_000_000,
    uploadThroughput: -1,
  });
  const requests: string[] = [];
  page.on("request", (request) => FONTS.test(request.url()) && requests.push(request.url()));
  const loaded = page.waitForEvent("requestfinished", (request) => FONTS.test(request.url()));
  const begin = Date.now();
  await page.keyboard.type("Tag 日 neu");
  await loaded;
  expect(Date.now() - begin).toBeGreaterThan(2 * SHORT_MS);
  // Die Engine sieht nur alle 50 ms nach, ob die Schrift da ist, und trägt den Text erst dann ein.
  await expect.poll(() => paragraphs(page)).toEqual(["Tag 日 neu"]);
  expect(await storedTexts(page)).toEqual(["Tag 日 neu"]);
  expect(new Set(requests).size).toBe(requests.length);
});

test("typing goes on in a spreadsheet when the request for a font gets no answer", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo, "Tabelle");
  await goTo(page, "B2");
  await silenceFonts(page);
  await page.keyboard.type("Ort 野 neu");
  await page.keyboard.press("Enter");
  await page.keyboard.type("unten");
  await page.keyboard.press("Enter");
  await expect(async () => {
    await save(page);
    const strings = partXml(await storedDocx(page, openFileId(page)), "xl/sharedStrings.xml");
    const texts = [...strings.matchAll(/<si>(.*?)<\/si>/g)].map(([, si = ""]) => si.replace(/<[^>]*>/g, ""));
    expect(texts).toEqual(["Ort 野 neu", "unten"]);
  }).toPass({ timeout: 30_000 });
});

test("typing goes on in a presentation when the request for a font gets no answer", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo, "Präsentation");
  const frame = page.getByTestId("engine-frame");
  const box = await frame.boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  // Rechts neben der Liste der Folien, im Titel.
  await frame.click({ position: { x: 260 + (box.width - 260) / 2, y: box.height * 0.4 } });
  await silenceFonts(page);
  await page.keyboard.type("Tag 日 neu", { delay: 80 });
  await expect(async () => {
    await save(page);
    const slide = partXml(await storedDocx(page, openFileId(page)), "ppt/slides/slide1.xml");
    const text = [...slide.matchAll(/<a:t>([^<]*)/g)].map(([, part]) => part).join("");
    expect(text).toBe("Tag 日 neu");
  }).toPass({ timeout: 30_000 });
});

test("typing goes on in a PDF when the request for a font gets no answer", async ({ page }, testInfo) => {
  const NAME: Field = { name: "name", at: [240, 716] };
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/formular.pdf"), "formular.pdf");
  await openDocument(page, "formular.pdf", collectErrors(page));
  await openField(page, NAME);
  await silenceFonts(page);
  await page.keyboard.type("Anna 日");
  await expect
    .poll(async () => (await fieldState(page, NAME.name)).text, { timeout: 20_000 })
    .toBe("Anna 日");
  await page.keyboard.type(" neu");
  await save(page);
  const form = (await PDFDocument.load(await storedDocx(page, openFileId(page)))).getForm();
  expect(form.getTextField(NAME.name).getText()).toBe("Anna 日 neu");
});
