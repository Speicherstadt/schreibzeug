import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Browser, type BrowserContext, expect, type Page, type TestInfo, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import {
  collectErrors,
  createFile,
  credentialsFor,
  expectEditorReady,
  insertImageFromMenu,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  signIn,
  signUp,
  storedDocx,
  storedMedia,
  storedXml,
  upload,
} from "./app";
import { FOREIGN_PICTURE } from "./csp-reports";
import { solidPng } from "./png";

/** Bilder in eingefügtem und hineingezogenem Inhalt (packages/editor-core/src/pasted-images.ts, #379). */

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");
const logo = solidPng(60, 40, [200, 0, 0]);
const LOGO_URL = `data:image/png;base64,${Buffer.from(logo).toString("base64")}`;

/** Je Editor: wo man tippt, wo ein Bild aus „Bild …“ liegt (relativ zum Rahmen) und wo der Text steht. */
const EDITORS = [
  { kind: "Dokument", text: { x: 640, y: 210 }, picture: { x: 260, y: 110 }, parts: /^word\/document\.xml$/ },
  {
    kind: "Präsentation",
    text: { x: 640, y: 200 },
    picture: { x: 762, y: 350 },
    parts: /^ppt\/slides\/slide1\.xml$/,
  },
  { kind: "Tabelle", text: { x: 700, y: 300 }, picture: { x: 50, y: 60 }, parts: /^xl\/sharedStrings\.xml$/ },
] as const;

const allowClipboard = (context: BrowserContext) =>
  context.grantPermissions(["clipboard-read", "clipboard-write"]);

const copy = (page: Page, type: "text/html" | "image/png", base64: string) =>
  page.evaluate(
    async ([mime, data]) => {
      const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
      await navigator.clipboard.write([new ClipboardItem({ [mime]: new Blob([bytes], { type: mime }) })]);
    },
    [type, base64] as const,
  );

const copyHtml = (page: Page, html: string) => copy(page, "text/html", Buffer.from(html).toString("base64"));
/** Wie „Bild kopieren“ im Browser: die Datei und ein Verweis auf ihre Seite (Chromium WriteImageWithTag). */
const copyFromWebsite = (page: Page, url: string) =>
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
const copyPicture = (page: Page) => copy(page, "image/png", Buffer.from(logo).toString("base64"));

const frame = (page: Page) => page.getByTestId("engine-frame");

const engineFrame = async (page: Page) => {
  const content = await (await frame(page).elementHandle())?.contentFrame();
  if (!content) throw new Error("No engine frame.");
  return content;
};

/** Neue leere Datei in einem eigenen Ordner, offen und mit erlaubter Zwischenablage. */
const openNew = async (page: Page, testInfo: TestInfo, kind: (typeof EDITORS)[number]["kind"]) => {
  await allowClipboard(page.context());
  await openOwnFolder(page, testInfo);
  await createFile(page, kind, "Ziel");
  await expectEditorReady(page, collectErrors(page));
};

/** Der Text der gespeicherten Datei, dort, wo der Editor ihn ablegt. */
const storedText = async (page: Page, fileId: string, parts: RegExp): Promise<string> =>
  Object.entries(unzipSync(await storedDocx(page, fileId)))
    .filter(([name]) => parts.test(name))
    .map(([, bytes]) => strFromU8(bytes))
    .join("");

/**
 * Wie viele Bilder die Engine dieser Seite kennt (common/editorscommon.js DocumentUrls), ohne den
 * Platzhalter, den jeder Editor bereithält (pasted-images.ts); nur für Tests.
 */
const knownPictures = async (page: Page): Promise<number> =>
  (await engineFrame(page)).evaluate(() => {
    const { AscCommon } = window as unknown as {
      AscCommon: { g_oDocumentUrls: { getUrls: () => Record<string, string> } };
    };
    return Object.keys(AscCommon.g_oDocumentUrls.getUrls()).filter(
      (path) => path.startsWith("media/") && path !== "media/missing-picture.png",
    ).length;
  });

/** Die Engine hat zu Ende eingefügt und nimmt wieder Eingaben an (common/apiBase.js isLongAction). */
const takesInput = async (page: Page) =>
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
const paste = async (page: Page, at: { x: number; y: number }) => {
  await frame(page).click({ position: at });
  await page.keyboard.press("Control+v");
  await takesInput(page);
};

/** Zieht eine Datei in das Dokument; Playwright kann das aus dem Betriebssystem nicht. */
const dropFile = async (page: Page, name: string, type: string) =>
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
    [name, type, [...logo]] as const,
  );

const openAgain = async (browser: Browser, url: string, testInfo: TestInfo): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, credentialsFor(testInfo));
  await page.goto(url);
  await expectEditorReady(page, collectErrors(page));
  return page;
};

test("a picture pasted into a file goes in with what is typed next", async ({ page }, testInfo) => {
  await allowClipboard(page.context());
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", collectErrors(page));
  await copyPicture(page);
  await paste(page, EDITORS[0].text);
  await expect.poll(() => knownPictures(page)).toBe(1);
  // Erst Enter: Das erste Zeichen nach einem ausgewählten Bild geht verloren (#372).
  await page.keyboard.press("Enter");
  await page.keyboard.type("danach");
  const fileId = openFileId(page);
  await expect.poll(() => storedXml(page, fileId), { timeout: 20_000 }).toContain("anach");
  expect(await storedMedia(page, fileId)).toHaveLength(1);
});

for (const { kind, text, picture, parts } of EDITORS) {
  test(`${kind} – pasted text and picture reach the other person and the file`, async ({
    page,
    browser,
  }, testInfo) => {
    await openNew(page, testInfo, kind);
    const fileId = openFileId(page);
    const other = await openAgain(browser, page.url(), testInfo);
    await page.bringToFront();
    await copyHtml(page, `<p>Davor</p><p><img src="${LOGO_URL}" width="60" height="40"></p><p>Danach</p>`);
    await paste(page, text);

    // Die andere Person hat beides: Ihre Kopie wird gespeichert, nachdem die erste gegangen ist.
    await expect.poll(() => knownPictures(other)).toBe(1);
    await page.getByRole("button", { name: "Zurück" }).click();
    await other.bringToFront();
    await save(other);
    expect(await storedText(other, fileId, parts)).toMatch(/Davor[\s\S]*Danach/);
    expect(await storedMedia(other, fileId)).toEqual([logo]);

    await other.reload();
    await expectEditorReady(other, collectErrors(other));
    expect(await knownPictures(other)).toBe(1);
    await other.context().close();
  });

  test(`${kind} – the picture alone goes in, and the editor takes input afterwards`, async ({
    page,
  }, testInfo) => {
    await openNew(page, testInfo, kind);
    await copyPicture(page);
    await paste(page, text);
    await expect.poll(() => knownPictures(page)).toBe(1);
    await page.keyboard.press("Escape");
    await frame(page).click({ position: text });
    await page.keyboard.type("Weiter geht es");
    await page.keyboard.press("Enter");
    await save(page);
    // Ohne das erste Zeichen, siehe oben (#372).
    expect(await storedText(page, openFileId(page), parts)).toContain("eiter geht es");
    expect(await storedMedia(page, openFileId(page))).toHaveLength(1);
  });

  test(`${kind} – a picture copied from a document closed since comes along`, async ({ page }, testInfo) => {
    await openNew(page, testInfo, kind);
    await insertImageFromMenu(page, logo);
    await save(page);
    // Neu geöffnet liegt das Bild unter einer Adresse, die nur dieser Browser kennt.
    await page.getByRole("button", { name: "Zurück" }).click();
    await page.getByRole("link", { name: /^Ziel/ }).click();
    await expectEditorReady(page, collectErrors(page));
    await frame(page).click({ position: picture });
    if (kind === "Dokument") await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+c");
    await page.getByRole("button", { name: "Zurück" }).click();

    await createFile(page, kind, "Zweites");
    await expectEditorReady(page, collectErrors(page));
    await paste(page, text);
    await expect.poll(() => knownPictures(page)).toBe(1);
    await save(page);
    expect(await storedMedia(page, openFileId(page))).toEqual([logo]);
  });

  test(`${kind} – a picture from another website stays out, unasked, and the editor says so`, async ({
    page,
  }, testInfo) => {
    const asked: string[] = [];
    const website = createServer((request, response) => {
      asked.push(request.url ?? "");
      response.end();
    });
    await new Promise<void>((done) => website.listen(0, "127.0.0.1", done));
    const { port } = website.address() as AddressInfo;
    await openNew(page, testInfo, kind);
    const foreign = `<img src="http://127.0.0.1:${port}${FOREIGN_PICTURE}" width="60" height="40">`;
    await copyHtml(page, `<p>Davor</p><p>${foreign}</p><p>Danach</p>`);
    await paste(page, text);
    await expect(page.getByTestId("editor-notice")).toContainText("Bilder von fremden Adressen");
    await takesInput(page);
    await save(page);
    expect(await storedText(page, openFileId(page), parts)).toMatch(/Davor[\s\S]*Danach/);
    expect(await storedMedia(page, openFileId(page))).toEqual([]);
    expect(asked).toEqual([]);
    website.close();
  });

  test(`${kind} – “Copy image” on a website brings the picture itself`, async ({ page }, testInfo) => {
    await openNew(page, testInfo, kind);
    await copyFromWebsite(page, `http://127.0.0.1:9${FOREIGN_PICTURE}`);
    await paste(page, text);
    await expect.poll(() => knownPictures(page)).toBe(1);
    await expect(page.getByTestId("editor-notice")).toHaveCount(0);
    await save(page);
    expect(await storedMedia(page, openFileId(page))).toHaveLength(1);
  });

  test(`${kind} – a picture file dropped on the document goes in, another file does not`, async ({
    page,
  }, testInfo) => {
    await openNew(page, testInfo, kind);
    await dropFile(page, "brief.pdf", "application/pdf");
    await expect(page.getByTestId("editor-notice")).toContainText("kein Bild im Format PNG");
    await takesInput(page);
    await dropFile(page, "logo.png", "image/png");
    await expect.poll(() => knownPictures(page)).toBe(1);
    await save(page);
    expect(await storedMedia(page, openFileId(page))).toEqual([logo]);
  });
}

test("a picture the server does not take leaves the text and an editor that works", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo, "Dokument");
  await page.route("**/api/files/*/media", (route) => route.abort());
  await copyHtml(page, `<p>Davor</p><p><img src="${LOGO_URL}" width="60" height="40"></p><p>Danach</p>`);
  await paste(page, EDITORS[0].text);
  await expect(page.getByTestId("editor-notice")).toHaveText(
    "Das Bild konnte nicht eingefügt werden: Der Server ist nicht erreichbar.",
  );
  await takesInput(page);
  await page.keyboard.type("Weiter");
  await save(page);
  const xml = await storedText(page, openFileId(page), EDITORS[0].parts);
  expect(xml).toMatch(/Davor[\s\S]*Danach[\s\S]*Weiter/);
  expect(await storedMedia(page, openFileId(page))).toEqual([]);
});

for (const store of ["the server takes pictures", "the server takes none"]) {
  test(`a copied picture that is gone leaves both people a file that is whole, ${store}`, async ({
    page,
    browser,
  }, testInfo) => {
    await openNew(page, testInfo, "Dokument");
    const source = openFileId(page);
    await insertImageFromMenu(page, logo);
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+c");
    await save(page);
    await page.getByRole("button", { name: "Zurück" }).click();
    await page.route(`**/api/files/${source}/media/*`, (route) => route.fulfill({ status: 404 }));
    if (store === "the server takes none") await page.route("**/api/files/*/media", (route) => route.abort());

    await createFile(page, "Dokument", "Zweites");
    await expectEditorReady(page, collectErrors(page));
    const fileId = openFileId(page);
    const other = await openAgain(browser, page.url(), testInfo);
    await page.bringToFront();
    await paste(page, EDITORS[0].text);
    await expect(page.getByTestId("editor-notice")).toContainText("im anderen Dokument nicht mehr lesen");
    await takesInput(page);
    await save(page);
    await page.getByRole("button", { name: "Zurück" }).click();

    // Auch die andere Person kann weiterschreiben und speichern.
    await other.bringToFront();
    await frame(other).click({ position: EDITORS[0].text });
    await other.keyboard.press("Control+End");
    await other.keyboard.type("Von der anderen Person");
    await save(other);
    const files = unzipSync(await storedDocx(other, fileId));
    expect(strFromU8(files["word/document.xml"] as Uint8Array)).toContain("Von der anderen Person");
    // Jeder Verweis der Datei auf ein Bild hat sein Bild.
    const links = strFromU8(files["word/_rels/document.xml.rels"] as Uint8Array).matchAll(
      /"(media\/[^"]+)"/g,
    );
    const pictures = [...links].map(([, target]) => files[`word/${target}`]);
    expect(pictures).toHaveLength(1);
    expect([...(pictures[0]?.slice(0, 4) ?? [])]).toEqual([...logo.slice(0, 4)]);
    expect(pictures[0]).not.toEqual(logo);
    await other.context().close();
  });
}

test("an older version takes no picture and says why", async ({ page }, testInfo) => {
  await openNew(page, testInfo, "Dokument");
  await frame(page).click({ position: EDITORS[0].text });
  await page.keyboard.type("Zweite Version");
  await save(page);
  await page.goto(`${page.url()}?version=1`);
  await expectEditorReady(page, collectErrors(page));
  await dropFile(page, "logo.png", "image/png");
  await expect(page.getByTestId("editor-notice")).toContainText("Du darfst das nur ansehen.");
});

test("someone who may only look pastes nothing, and their editor still works", async ({
  page,
  browser,
}, testInfo) => {
  await openNew(page, testInfo, "Dokument");
  const fileId = openFileId(page);
  const own = credentialsFor(testInfo);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await allowClipboard(context);
  const viewer = await context.newPage();
  const email = `ben-${own.email}`;
  await signUp(viewer, { name: "Ben Krämer", email, password: own.password });
  const shared = await page.request.put(`/api/nodes/${fileId}/shares`, { data: { email, role: "view" } });
  expect(shared.ok()).toBe(true);
  await viewer.goto(page.url());
  await expectEditorReady(viewer, collectErrors(viewer));
  await copyPicture(viewer);
  await paste(viewer, EDITORS[0].text);
  await dropFile(viewer, "logo.png", "image/png");
  await expect(viewer.getByTestId("editor-notice")).toContainText("Du darfst das nur ansehen.");
  expect(await knownPictures(viewer)).toBe(0);

  // Was andere schreiben, kommt weiter an.
  await page.bringToFront();
  await frame(page).click({ position: EDITORS[0].text });
  await page.keyboard.type("Neues von Anna");
  await viewer.bringToFront();
  await viewer.keyboard.press("Control+f");
  const search = viewer.getByRole("textbox", { name: "Suchen", exact: true });
  await expect(async () => {
    await search.fill("");
    await search.fill("Neues von Anna");
    await expect(viewer.getByText("1 von 1", { exact: true })).toBeVisible({ timeout: 2000 });
  }).toPass();
  await context.close();
});
