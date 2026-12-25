import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  collectErrors,
  createDocument,
  expectEditorReady,
  insertImageFromMenu,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { engineFrame } from "./engine-failure";
import { solidPng } from "./png";
import { test } from "./test";

/**
 * Kommentare, neben denen kein Text steht (#423). Ohne Stelle im Text legt die Engine sie in
 * word/commentsDocument.xml ab, einen Teil, den andere Programme nicht kennen.
 */

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const RELATIONSHIPS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

type Files = Record<string, Uint8Array>;
const edit = (files: Files, name: string, change: (xml: string) => string) => {
  files[name] = strToU8(change(strFromU8(files[name] as Uint8Array)));
};

/** hello.docx mit `block` am Anfang. */
const helloWith = (block: string): Files => {
  const files = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/hello.docx")));
  edit(files, "word/document.xml", (xml) => xml.replace("<w:body>", `<w:body>${block}`));
  return files;
};

const FORMULA =
  '<w:p><m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>a</m:t></m:r></m:oMath></w:p>';
const CONTENT_CONTROL =
  '<w:sdt><w:sdtPr><w:id w:val="78"/></w:sdtPr><w:sdtContent><w:p/></w:sdtContent></w:sdt>';

/** hello.docx mit einem leeren Absatz am Anfang, den Lena in einem anderen Programm kommentiert hat. */
const withForeignComment = (): Files => {
  const files = helloWith(
    '<w:p><w:commentRangeStart w:id="0"/><w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p>',
  );
  edit(files, "[Content_Types].xml", (xml) =>
    xml.replace(
      "</Types>",
      '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>',
    ),
  );
  edit(files, "word/_rels/document.xml.rels", (xml) =>
    xml.replace(
      "</Relationships>",
      `<Relationship Id="rId9" Type="${RELATIONSHIPS}/comments" Target="comments.xml"/></Relationships>`,
    ),
  );
  files["word/comments.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="${W}"><w:comment w:id="0" w:author="Lena" w:date="2026-10-01T10:00:00Z" w:initials="L"><w:p><w:r><w:t>Hier fehlt etwas</w:t></w:r></w:p></w:comment></w:comments>`,
  );
  return files;
};

/** Je Kommentar und Antwort, ob sie eine Stelle im Text hat, und wie viele zum ganzen Dokument gehören. */
const storedComments = async (page: Page, fileId: string) => {
  const files = Object.entries(unzipSync(await storedDocx(page, fileId)));
  const ids = (part: RegExp, tag: string) =>
    files
      .filter(([name]) => part.test(name))
      .flatMap(([, bytes]) => [...strFromU8(bytes).matchAll(new RegExp(`<w:${tag} [^>]*w:id="(\\d+)"`, "g"))])
      .map(([, id]) => id);
  const main = /^word\/document\.xml$/;
  const [starts, ends] = [ids(main, "commentRangeStart"), ids(main, "commentRangeEnd")];
  return {
    placed: ids(/^word\/comments\.xml$/, "comment").map((id) => starts.includes(id) && ends.includes(id)),
    onDocument: ids(/^word\/commentsDocument\.xml$/, "comment").length,
  };
};

const pick = async (page: Page, menu: string, entry: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: menu, exact: true }).click();
  await page.getByRole("menu", { name: menu }).getByRole("menuitem", { name: entry }).first().click();
};

const cards = (page: Page) => page.getByRole("complementary", { name: "Kommentare" }).getByRole("article");

const openEmpty = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createDocument(page, "Leer");
  await expectEditorReady(page, errors);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  return openFileId(page);
};

/** Öffnet die .docx aus `files`, den Cursor ganz am Anfang. */
const openFiles = async (page: Page, testInfo: TestInfo, files: Files) => {
  const path = testInfo.outputPath("lena.docx");
  writeFileSync(path, zipSync(files));
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "lena.docx");
  await openDocument(page, "lena.docx", errors);
  await toStart(page);
  return openFileId(page);
};
const toStart = async (page: Page) => {
  await page.bringToFront();
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
};

/** Klickt auf die n-te Zeichnung (word/Drawing/DrawingDocument.js ConvertCoordsToCursorWR); nur für Tests. */
const clickDrawing = async (page: Page, index = 0) => {
  await page.bringToFront();
  const position = await (await engineFrame(page)).evaluate((nth) => {
    type Transform = Record<"TransformPointX" | "TransformPointY", (x: number, y: number) => number>;
    type Shape = { transform: Transform; extX: number; extY: number };
    type Drawing = { GraphicObj: Shape };
    type Logic = {
      GetAllDrawingObjects(): Drawing[];
      DrawingDocument: {
        ConvertCoordsToCursorWR(x: number, y: number, page: number): { X: number; Y: number };
      };
    };
    const { editor } = window as unknown as { editor: { WordControl: { m_oLogicDocument: Logic } } };
    const logic = editor.WordControl.m_oLogicDocument;
    const { transform, extX, extY } = (logic.GetAllDrawingObjects()[nth] as Drawing).GraphicObj;
    // Millimeter; ein neues Textfeld reicht unter den Fensterrand.
    const [x, y] = [Math.min(extX / 2, 8), Math.min(extY / 2, 8)];
    const at = logic.DrawingDocument.ConvertCoordsToCursorWR(
      transform.TransformPointX(x, y),
      transform.TransformPointY(x, y),
      0,
    );
    return { x: at.X, y: at.Y };
  }, index);
  await page.getByTestId("engine-frame").click({ position });
};

/** Kommentiert über das Menü, wo der Cursor steht. */
const comment = async (page: Page, text: string) => {
  const before = await cards(page).count();
  await pick(page, "Einfügen", "Kommentar");
  await page.getByRole("textbox", { name: "Kommentar zur Auswahl" }).fill(text);
  await page.keyboard.press("Control+Enter");
  await expect(cards(page)).toHaveCount(before + 1);
};

const PLACES: { place: string; go: (page: Page) => Promise<void> }[] = [
  { place: "in an empty paragraph", go: async () => {} },
  { place: "after a space at the end", go: (page) => page.keyboard.type("Hallo ") },
  {
    place: "on a picture just put in",
    go: (page) => insertImageFromMenu(page, solidPng(40, 20, [200, 30, 30])),
  },
  { place: "on a text box just put in", go: (page) => pick(page, "Einfügen", "Textfeld") },
  {
    place: "in an empty table cell",
    go: async (page) => {
      await pick(page, "Einfügen", "Tabelle …");
      await page.getByRole("button", { name: "Tabelle 2 × 2" }).click();
    },
  },
];

for (const { place, go } of PLACES)
  test(`new comments ${place} keep their place`, async ({ page }, testInfo) => {
    const fileId = await openEmpty(page, testInfo);
    await go(page);
    await comment(page, "Hier");
    // Auch der zweite, ohne ein Bild neu auszuwählen.
    await comment(page, "Und noch etwas");
    await save(page);
    expect(await storedComments(page, fileId)).toEqual({ placed: [true, true], onDocument: 0 });
  });

test("a new comment in a formula keeps its place", async ({ page }, testInfo) => {
  const fileId = await openFiles(page, testInfo, helloWith(FORMULA));
  await page.keyboard.press("ArrowRight");
  await comment(page, "Hier");
  await save(page);
  expect(await storedComments(page, fileId)).toEqual({ placed: [true], onDocument: 0 });
});

// LibreOffice 24.2 öffnet die Datei nicht, wenn im Steuerelement um ganze Absätze nur Marken stehen oder ein
// Bild mit ihnen.
for (const { place, go } of [
  { place: "an empty content control", go: async () => {} },
  {
    place: "a picture in a content control",
    go: (page: Page) => insertImageFromMenu(page, solidPng(40, 20, [200, 30, 30])),
  },
])
  test(`a comment on ${place} stays with the whole document`, async ({ page }, testInfo) => {
    const fileId = await openFiles(page, testInfo, helloWith(CONTENT_CONTROL));
    await go(page);
    await comment(page, "Hier fehlt der Name");
    await save(page);
    expect(await storedComments(page, fileId)).toEqual({ placed: [], onDocument: 1 });
  });

test("two people commenting in the same empty paragraph at once both keep their place", async ({
  page,
  browser,
}, testInfo) => {
  test.slow();
  const fileId = await openFiles(page, testInfo, helloWith("<w:p/>"));
  const ben = await openAs(browser, page.url(), testInfo);
  await toStart(ben.page);
  for (const [window, text] of [
    [ben.page, "Von Ben"],
    [page, "Von Anna"],
  ] as const) {
    await window.bringToFront();
    await pick(window, "Einfügen", "Kommentar");
    await window.getByRole("textbox", { name: "Kommentar zur Auswahl" }).fill(text);
  }
  await Promise.all(
    [page, ben.page].map((window) =>
      window.getByRole("button", { name: "Kommentieren", exact: true }).click(),
    ),
  );
  for (const window of [page, ben.page]) await expect(cards(window)).toHaveCount(2, { timeout: 30_000 });
  await save(page);
  expect(await storedComments(page, fileId)).toEqual({ placed: [true, true], onDocument: 0 });
});

// Marken dort übergeht Word (MS-OI29500 2.1.315).
test("a comment in an empty header stays with the whole document, also when answered and resolved", async ({
  page,
}, testInfo) => {
  const fileId = await openEmpty(page, testInfo);
  await pick(page, "Einfügen", "Kopfzeile bearbeiten");
  await comment(page, "Logo fehlt");
  await save(page);
  expect(await storedComments(page, fileId)).toEqual({ placed: [], onDocument: 1 });

  await page.reload();
  await expectEditorReady(page, collectErrors(page));
  await page.getByRole("button", { name: "Kommentare" }).click();
  await cards(page).getByRole("textbox", { name: "Antworten" }).fill("Kommt noch");
  await page.keyboard.press("Control+Enter");
  await expect(cards(page)).toContainText("Kommt noch");
  await save(page);
  expect(await storedComments(page, fileId)).toEqual({ placed: [], onDocument: 2 });
  await cards(page).getByRole("button", { name: "Als erledigt markieren" }).click();
  await save(page);
  expect(await storedComments(page, fileId)).toEqual({ placed: [], onDocument: 2 });
});

test("someone else's comment in an empty paragraph keeps its place when answered and resolved", async ({
  page,
}, testInfo) => {
  const fileId = await openFiles(page, testInfo, withForeignComment());
  await page.getByRole("button", { name: "Kommentare" }).click();
  await cards(page).getByRole("textbox", { name: "Antworten" }).fill("Kommt noch");
  await page.keyboard.press("Control+Enter");
  await save(page);
  expect(await storedComments(page, fileId)).toEqual({ placed: [true, true], onDocument: 0 });
  await cards(page).getByRole("button", { name: "Als erledigt markieren" }).click();
  await save(page);
  expect(await storedComments(page, fileId)).toEqual({ placed: [true, true], onDocument: 0 });
});

test("a comment on a text box keeps the comments in it", async ({ page }, testInfo) => {
  const fileId = await openEmpty(page, testInfo);
  await pick(page, "Einfügen", "Textfeld");
  await clickDrawing(page);
  await page.keyboard.type("Kasten");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  await comment(page, "Auf dem Wort");
  // In den leeren Absatz darunter.
  await clickDrawing(page);
  await page.keyboard.press("ArrowDown");
  await comment(page, "Auf dem Textfeld");
  // Auch gleich danach noch einmal, ohne es neu auszuwählen.
  await comment(page, "Und noch etwas");
  await save(page);
  expect(await storedComments(page, fileId)).toEqual({ placed: [true, true, true], onDocument: 0 });
});

/** Die Absätze im ersten Textfeld der gespeicherten Datei. */
const boxParagraphs = async (page: Page, fileId: string) => {
  const xml = strFromU8(unzipSync(await storedDocx(page, fileId))["word/document.xml"] as Uint8Array);
  const box = xml.match(/<w:txbxContent>([\s\S]*?)<\/w:txbxContent>/)?.[1] ?? "";
  return [...box.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map(([paragraph]) =>
    [...paragraph.matchAll(/<w:t(?: [^>]*)?>([^<]*)/g)].map(([, text]) => text).join(""),
  );
};

for (const { step, go, expected } of [
  {
    step: "typing goes on there",
    go: (page: Page) => page.keyboard.type("Zwei"),
    expected: ["Eins", "Zwei", "Drei"],
  },
  {
    step: "Backspace deletes only that line",
    go: (page: Page) => page.keyboard.press("Backspace"),
    expected: ["Eins", "Drei"],
  },
  {
    step: "Enter and typing replace nothing",
    go: async (page: Page) => {
      await page.keyboard.press("Enter");
      await page.keyboard.type("Zwei");
    },
    expected: ["Eins", "", "Zwei", "Drei"],
  },
])
  test(`after a comment in an empty line of a text box, ${step}`, async ({ page }, testInfo) => {
    const fileId = await openEmpty(page, testInfo);
    await pick(page, "Einfügen", "Textfeld");
    await clickDrawing(page);
    for (const key of ["Eins", "Enter", "Enter", "Drei", "ArrowUp"])
      await (/^(Enter|Arrow)/.test(key) ? page.keyboard.press(key) : page.keyboard.type(key));
    await comment(page, "Hier fehlt etwas");
    await expect(page.frameLocator('[data-testid="engine-frame"]').locator("#area_id")).toBeFocused();
    await go(page);
    await save(page);
    expect(await boxParagraphs(page, fileId)).toEqual(expected);
  });

test("after a comment on a picture in a text box, Delete deletes only the picture", async ({
  page,
}, testInfo) => {
  const fileId = await openEmpty(page, testInfo);
  await pick(page, "Einfügen", "Textfeld");
  await clickDrawing(page);
  await page.keyboard.type("Kasten");
  await insertImageFromMenu(page, solidPng(40, 20, [200, 30, 30]));
  await comment(page, "Zum Bild");
  await expect(page.frameLocator('[data-testid="engine-frame"]').locator("#area_id")).toBeFocused();
  await page.keyboard.press("Delete");
  await save(page);
  expect(await boxParagraphs(page, fileId)).toEqual(["Kasten"]);
  const xml = strFromU8(unzipSync(await storedDocx(page, fileId))["word/document.xml"] as Uint8Array);
  expect(xml.match(/<w:drawing>/g)).toHaveLength(1);
});

// Beim Rückgängigmachen stellt die Engine die Auswahl her, die sie sich vor dem Kommentar gemerkt hat
// (word/Editor/History.js Create_NewPoint, Undo).
test("after undoing a comment on a picture, typing leaves the picture", async ({ page }, testInfo) => {
  const fileId = await openEmpty(page, testInfo);
  await insertImageFromMenu(page, solidPng(40, 20, [200, 30, 30]));
  await comment(page, "Zum Bild");
  await expect(page.frameLocator('[data-testid="engine-frame"]').locator("#area_id")).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(cards(page)).toHaveCount(0);
  await page.keyboard.type("Daneben");
  await save(page);
  const xml = strFromU8(unzipSync(await storedDocx(page, fileId))["word/document.xml"] as Uint8Array);
  expect(xml).toContain("Daneben");
  expect(xml.match(/<w:drawing>/g)).toHaveLength(1);
});

test("after undoing a comment in an empty line of a text box, typing goes on there", async ({
  page,
}, testInfo) => {
  const fileId = await openEmpty(page, testInfo);
  await pick(page, "Einfügen", "Textfeld");
  await clickDrawing(page);
  for (const key of ["Eins", "Enter", "Enter", "Drei", "ArrowUp"])
    await (/^(Enter|Arrow)/.test(key) ? page.keyboard.press(key) : page.keyboard.type(key));
  await comment(page, "Hier fehlt etwas");
  await expect(page.frameLocator('[data-testid="engine-frame"]').locator("#area_id")).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(cards(page)).toHaveCount(0);
  await page.keyboard.type("Zwei");
  await save(page);
  expect(await boxParagraphs(page, fileId)).toEqual(["Eins", "Zwei", "Drei"]);
});

test("a comment with change tracking on is no tracked change", async ({ page }, testInfo) => {
  const fileId = await openEmpty(page, testInfo);
  await insertImageFromMenu(page, solidPng(40, 20, [200, 30, 30]));
  await page.getByRole("button", { name: "Änderungen nachverfolgen" }).click();
  await clickDrawing(page);
  await comment(page, "Zum Bild");
  await save(page);
  const xml = strFromU8(unzipSync(await storedDocx(page, fileId))["word/document.xml"] as Uint8Array);
  expect(xml.match(/<w:(ins|del) /g) ?? []).toEqual([]);
});

test("a comment on a picture in a text box does not land elsewhere in the text", async ({
  page,
}, testInfo) => {
  const fileId = await openEmpty(page, testInfo);
  await pick(page, "Einfügen", "Textfeld");
  await insertImageFromMenu(page, solidPng(40, 20, [200, 30, 30]));
  await toStart(page);
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Ganz woanders");
  await clickDrawing(page, 1);
  await comment(page, "Zum Bild");
  await save(page);
  const xml = strFromU8(unzipSync(await storedDocx(page, fileId))["word/document.xml"] as Uint8Array);
  const commented = xml.match(/<w:commentRangeStart [\s\S]*<w:commentRangeEnd /)?.[0] ?? "keine Marken";
  expect(commented).toContain("<w:drawing>");
});

test("someone writing in a text box goes on in it when it gets a comment", async ({
  page,
  browser,
}, testInfo) => {
  test.slow();
  const fileId = await openEmpty(page, testInfo);
  await pick(page, "Einfügen", "Textfeld");
  await clickDrawing(page);
  await page.keyboard.type("Kasten");
  await page.keyboard.press("Enter");
  await save(page);
  const ben = await openAs(browser, page.url(), testInfo);
  await ben.page.getByRole("button", { name: "Kommentare", exact: true }).click();
  await clickDrawing(ben.page);
  await ben.page.keyboard.press("ArrowUp");
  await ben.page.keyboard.press("End");
  await ben.page.keyboard.type(" eins");
  await page.bringToFront();
  // Annas Cursor steht im leeren Absatz darunter.
  await comment(page, "Zum Textfeld");
  await expect(cards(ben.page)).toHaveCount(1);
  await ben.page.bringToFront();
  // Während die Engine Annas Änderung übernimmt, verwirft sie Tasten (common/CollaborativeEditingBase.js).
  await ben.page.waitForTimeout(1500);
  await ben.page.keyboard.type(" zwei");
  await expect(ben.page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
  await save(ben.page);
  const xml = strFromU8(unzipSync(await storedDocx(page, fileId))["word/document.xml"] as Uint8Array);
  expect(xml.match(/<w:txbxContent>[\s\S]*?<\/w:txbxContent>/)?.[0]).toMatch(
    /Kasten(<[^>]*>)* eins(<[^>]*>)* zwei/,
  );
});

test("two people commenting on the same picture at once do not double it", async ({
  page,
  browser,
}, testInfo) => {
  test.slow();
  const fileId = await openEmpty(page, testInfo);
  await insertImageFromMenu(page, solidPng(40, 20, [200, 30, 30]));
  await save(page);
  const ben = await openAs(browser, page.url(), testInfo);
  for (const [window, text] of [
    [ben.page, "Von Ben"],
    [page, "Von Anna"],
  ] as const) {
    await clickDrawing(window);
    await pick(window, "Einfügen", "Kommentar");
    await window.getByRole("textbox", { name: "Kommentar zur Auswahl" }).fill(text);
  }
  await Promise.all(
    [page, ben.page].map((window) =>
      window.getByRole("button", { name: "Kommentieren", exact: true }).click(),
    ),
  );
  for (const window of [page, ben.page]) await expect(cards(window)).toHaveCount(2, { timeout: 30_000 });
  await save(page);
  const xml = strFromU8(unzipSync(await storedDocx(page, fileId))["word/document.xml"] as Uint8Array);
  expect(xml.match(/<w:drawing>/g)).toHaveLength(1);
});

test("two people commenting between spaces at once do not double the text after them", async ({
  page,
  browser,
}, testInfo) => {
  test.slow();
  const spaced = '<w:p><w:r><w:t xml:space="preserve">Vor    nach</w:t></w:r></w:p>';
  const fileId = await openFiles(page, testInfo, helloWith(spaced));
  const ben = await openAs(browser, page.url(), testInfo);
  await toStart(ben.page);
  for (const [window, text] of [
    [ben.page, "Von Ben"],
    [page, "Von Anna"],
  ] as const) {
    await window.bringToFront();
    for (const _ of "Vor  ") await window.keyboard.press("ArrowRight");
    await pick(window, "Einfügen", "Kommentar");
    await window.getByRole("textbox", { name: "Kommentar zur Auswahl" }).fill(text);
  }
  await Promise.all(
    [page, ben.page].map((window) =>
      window.getByRole("button", { name: "Kommentieren", exact: true }).click(),
    ),
  );
  for (const window of [page, ben.page]) await expect(cards(window)).toHaveCount(2, { timeout: 30_000 });
  await save(page);
  expect(await storedComments(page, fileId)).toEqual({ placed: [true, true], onDocument: 0 });
  const xml = strFromU8(unzipSync(await storedDocx(page, fileId))["word/document.xml"] as Uint8Array);
  expect(xml.match(/nach/g)).toHaveLength(1);
});

/** Ein Textfeld in einer Tabellenzelle, dessen Lage nicht von der Zelle abhängt (ECMA-376 20.4.2.3 layoutInCell). */
const BOX_IN_CELL =
  '<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="5000"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="5000" w:type="dxa"/></w:tcPr><w:p><w:r><w:drawing><wp:anchor xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="2" behindDoc="0" locked="0" layoutInCell="0" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>2000000</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>200000</wp:posOffset></wp:positionV><wp:extent cx="1800000" cy="900000"/><wp:wrapNone/><wp:docPr id="8" name="Textfeld"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1800000" cy="900000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></wps:spPr><wps:txbx><w:txbxContent><w:p/></w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r></w:p></w:tc></w:tr></w:tbl>';

test("a comment on a text box leaves how it is placed in a table", async ({ page }, testInfo) => {
  const fileId = await openFiles(page, testInfo, helloWith(BOX_IN_CELL));
  await clickDrawing(page);
  await comment(page, "Hier");
  await save(page);
  const xml = strFromU8(unzipSync(await storedDocx(page, fileId))["word/document.xml"] as Uint8Array);
  expect(xml.match(/layoutInCell="\d"/)?.[0]).toBe('layoutInCell="0"');
});
