import { expect, type Page, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import {
  collectErrors,
  expectEditorReady,
  insertImageFromMenu,
  openFileId,
  save,
  storedDocx,
  storedMedia,
} from "./app";
import { FOREIGN_PICTURE } from "./csp-reports";
import {
  copyFromWebsite,
  copyHtml,
  EDITORS,
  engineFrame,
  frame,
  LOGO_URL,
  logo,
  openNew,
  paste,
  takesInput,
} from "./pasted-pictures";

/** Eingefügte Bilder aus einer Zwischenablage, der niemand trauen kann (pasted-images.ts, #379). */

const [TEXT, , SHEET] = EDITORS;
const FOREIGN = `<img src="http://127.0.0.1:9${FOREIGN_PICTURE}" width="60" height="40">`;
const pageWith = (picture: string) => `<p>Davor</p>${picture}<p>Danach</p>`;

/** HTML, wie es eine fremde Seite beim Kopieren selbst hineinlegt; clipboard.write räumte es auf. */
const copyPrepared = async (page: Page, html: string) => {
  const website = await page.context().newPage();
  await website.setContent("<p>Harmloser Text</p>");
  await website.evaluate((content) => {
    document.addEventListener("copy", (event) => {
      event.preventDefault();
      event.clipboardData?.setData("text/html", content);
    });
  }, html);
  await website.bringToFront();
  await website.locator("p").click();
  await website.keyboard.press("Control+a");
  await website.keyboard.press("Control+c");
  await website.close();
  await page.bringToFront();
};

/** Alles, was dieser Browser an das Relay schickt. */
const followRelay = (page: Page): string[] => {
  const sent: string[] = [];
  page.on("websocket", (socket) => socket.on("framesent", ({ payload }) => void sent.push(String(payload))));
  return sent;
};

/** Ob `text` darin steckt: im Klartext oder wie in den Änderungen der Engine, UTF-16 in Base64. */
const carries = (message: string, text: string) =>
  message.includes(text) ||
  ["", "x", "xx"].some((shift) => {
    const encoded = Buffer.concat([Buffer.from(shift), Buffer.from(text, "utf16le")]).toString("base64");
    return message.includes(encoded.slice(4, -4));
  });

for (const [name, html] of [
  ["a method of the page", pageWith(FOREIGN.replace("<img", '<img name="querySelectorAll"'))],
  ["the page's body", `<form name="body"><input name="textContent">${pageWith(FOREIGN)}</form>`],
] as const)
  test(`HTML that hides ${name} behind an element does not keep the editor locked`, async ({
    page,
  }, testInfo) => {
    await openNew(page, testInfo, TEXT.kind);
    await copyPrepared(page, html);
    await paste(page, TEXT.text);
    await takesInput(page);
    await expect(page.getByTestId("editor-notice")).toContainText("Bilder von fremden Adressen");
    await page.keyboard.press("Control+End");
    await page.keyboard.type("Weiter");
    await save(page);
    const xml = strFromU8(
      unzipSync(await storedDocx(page, openFileId(page)))["word/document.xml"] as Uint8Array,
    );
    expect(xml).toMatch(/Davor[\s\S]*Danach[\s\S]*Weiter/);
  });

test("the spreadsheet tells nobody the address a picture was copied from", async ({ page }, testInfo) => {
  const sent = followRelay(page);
  await openNew(page, testInfo, SHEET.kind);
  await copyFromWebsite(page, `http://127.0.0.1:9/spur?token=geheim&bild=${FOREIGN_PICTURE}`);
  await paste(page, SHEET.text);
  await takesInput(page);
  await save(page);
  expect(await storedMedia(page, openFileId(page))).toHaveLength(1);
  expect(sent.some((message) => message.includes("saveChanges"))).toBe(true);
  expect(sent.filter((message) => carries(message, "token=geheim"))).toEqual([]);
});

test("the spreadsheet sends the others an embedded picture's place, not the picture", async ({
  page,
}, testInfo) => {
  const sent = followRelay(page);
  await openNew(page, testInfo, SHEET.kind);
  await copyHtml(page, `<img src="${LOGO_URL}" width="60" height="40">`.repeat(2));
  await paste(page, SHEET.text);
  await takesInput(page);
  await save(page);
  expect(await storedMedia(page, openFileId(page))).toContainEqual(logo);
  expect(sent.some((message) => message.includes("saveChanges"))).toBe(true);
  expect(sent.filter((message) => carries(message, LOGO_URL.slice(-60)))).toEqual([]);
});

test("a pasted picture nobody can read stays out and leaves a file that saves", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo, TEXT.kind);
  // Der Server sieht nur die ersten Bytes an; an einem solchen „BMP“ bricht x2t beim Speichern ab.
  const broken = Buffer.from("BMW ist kein Bild, nur die ersten Bytes sehen so aus.").toString("base64");
  await copyHtml(page, `<p>Davor</p><p><img src="data:image/bmp;base64,${broken}"></p><p>Danach</p>`);
  await paste(page, TEXT.text);
  await takesInput(page);
  await expect(page.getByTestId("editor-notice")).toContainText("kein Bild im Format PNG");
  await save(page);
  expect(await storedMedia(page, openFileId(page))).toEqual([]);
});

test("signing out ends the pictures of the closed document", async ({ page }, testInfo) => {
  await openNew(page, testInfo, TEXT.kind);
  await insertImageFromMenu(page, logo);
  await save(page);
  await page.getByRole("button", { name: "Zurück" }).click();
  await page.getByRole("link", { name: /^Ziel/ }).click();
  await expectEditorReady(page, collectErrors(page));
  const picture = await (await engineFrame(page)).evaluate(() => {
    const { AscCommon } = window as unknown as {
      AscCommon: { g_oDocumentUrls: { getUrls: () => Record<string, string> } };
    };
    return Object.values(AscCommon.g_oDocumentUrls.getUrls()).find((url) => url.startsWith("blob:"));
  });
  const read = () =>
    page.evaluate(
      (url) =>
        fetch(url).then(
          ({ status }) => status,
          () => "gone",
        ),
      picture as string,
    );
  await expect(frame(page)).toBeVisible();
  await page.getByRole("button", { name: "Zurück" }).click();
  await expect(page.getByRole("link", { name: /^Ziel/ })).toBeVisible();
  expect(await read()).toBe(200);
  await page.getByRole("button", { name: "Abmelden" }).first().click();
  await expect(page.getByRole("button", { name: "Anmelden", exact: true })).toBeVisible();
  expect(await read()).toBe("gone");
});
