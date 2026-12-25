import { type BrowserContext, expect, type Page, type TestInfo } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openOwnFolder } from "./app";
import { solidPng } from "./png";

/** Was die Tests zu eingefügten Bildern teilen (pasted-pictures.spec.ts, prepared-clipboard.spec.ts). */

export const logo = solidPng(60, 40, [200, 0, 0]);
export const LOGO_URL = `data:image/png;base64,${Buffer.from(logo).toString("base64")}`;

/** Je Editor: wo man tippt, wo ein Bild aus „Bild …“ liegt (relativ zum Rahmen) und wo der Text steht. */
export const EDITORS = [
  { kind: "Dokument", text: { x: 640, y: 210 }, picture: { x: 260, y: 110 }, parts: /^word\/document\.xml$/ },
  {
    kind: "Präsentation",
    text: { x: 640, y: 200 },
    picture: { x: 762, y: 350 },
    parts: /^ppt\/slides\/slide1\.xml$/,
  },
  { kind: "Tabelle", text: { x: 700, y: 300 }, picture: { x: 50, y: 60 }, parts: /^xl\/sharedStrings\.xml$/ },
] as const;

export const allowClipboard = (context: BrowserContext) =>
  context.grantPermissions(["clipboard-read", "clipboard-write"]);

const copy = (page: Page, type: "text/html" | "image/png", base64: string) =>
  page.evaluate(
    async ([mime, data]) => {
      const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
      await navigator.clipboard.write([new ClipboardItem({ [mime]: new Blob([bytes], { type: mime }) })]);
    },
    [type, base64] as const,
  );

export const copyHtml = (page: Page, html: string) =>
  copy(page, "text/html", Buffer.from(html).toString("base64"));
/** Wie „Bild kopieren“ im Browser: die Datei und ein Verweis auf ihre Seite (Chromium WriteImageWithTag). */
export const copyFromWebsite = (page: Page, url: string) =>
  page.evaluate(
    async ([html, bytes]) => {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "image/png": new Blob([new Uint8Array(bytes)], { type: "image/png" }),
        }),
      ]);
    },
    [`<img src="${url}">`, [...logo]] as const,
  );
export const copyPicture = (page: Page) => copy(page, "image/png", Buffer.from(logo).toString("base64"));

export const frame = (page: Page) => page.getByTestId("engine-frame");

export const engineFrame = async (page: Page) => {
  const content = await (await frame(page).elementHandle())?.contentFrame();
  if (!content) throw new Error("No engine frame.");
  return content;
};

/** Neue leere Datei in einem eigenen Ordner, offen und mit erlaubter Zwischenablage. */
export const openNew = async (page: Page, testInfo: TestInfo, kind: (typeof EDITORS)[number]["kind"]) => {
  await allowClipboard(page.context());
  await openOwnFolder(page, testInfo);
  await createFile(page, kind, "Ziel");
  await expectEditorReady(page, collectErrors(page));
};

/**
 * Wie viele Bilder die Engine dieser Seite kennt (common/editorscommon.js DocumentUrls), ohne den
 * Platzhalter, den jeder Editor bereithält (pasted-images.ts); nur für Tests.
 */
export const knownPictures = async (page: Page): Promise<number> =>
  (await engineFrame(page)).evaluate(() => {
    const { AscCommon } = window as unknown as {
      AscCommon: { g_oDocumentUrls: { getUrls: () => Record<string, string> } };
    };
    return Object.keys(AscCommon.g_oDocumentUrls.getUrls()).filter(
      (path) => path.startsWith("media/") && path !== "media/missing-picture.png",
    ).length;
  });

/** Die Engine hat zu Ende eingefügt und nimmt wieder Eingaben an (common/apiBase.js isLongAction). */
export const takesInput = async (page: Page) =>
  expect
    .poll(async () =>
      (await engineFrame(page)).evaluate(() => {
        const { Asc, editor } = window as unknown as {
          Asc: { editor?: { isLongAction: () => boolean } };
          editor: { isLongAction: () => boolean };
        };
        return !(Asc.editor ?? editor).isLongAction();
      }),
    )
    .toBe(true);

/** Fügt ein und wartet, bis die Engine fertig ist. */
export const paste = async (page: Page, at: { x: number; y: number }) => {
  await frame(page).click({ position: at });
  await page.keyboard.press("Control+v");
  await takesInput(page);
};

/** Zieht eine Datei in das Dokument; Playwright kann das aus dem Betriebssystem nicht. */
export const dropFile = async (page: Page, name: string, type: string, content: Uint8Array = logo) =>
  (await engineFrame(page)).evaluate(
    ([fileName, mime, bytes]) => {
      const { Asc, editor } = window as unknown as Record<"Asc" | "editor", { HtmlElement: HTMLElement }> & {
        Asc: { editor?: { HtmlElement: HTMLElement } };
      };
      const target = (Asc.editor ?? editor).HtmlElement;
      for (const event of ["dragover", "drop"]) {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([new Uint8Array(bytes)], fileName, { type: mime }));
        const at = { clientX: 700, clientY: 300, bubbles: true, cancelable: true };
        target.dispatchEvent(new DragEvent(event, { ...at, dataTransfer }));
      }
    },
    [name, type, [...content]] as const,
  );
