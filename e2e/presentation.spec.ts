import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  insertImageFromMenu,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  storedMedia,
  upload,
} from "./app";
import { partXml } from "./docx";
import { solidPng } from "./png";

const vortrag = join(import.meta.dirname, "../test-files/vortrag.pptx");

/**
 * Clicks into the title of the slide shown and selects its text. The slide sits right of the
 * engine's slide list, fitted to the frame; its title is in the upper middle.
 */
const editTitle = async (page: Page) => {
  const frame = page.getByTestId("engine-frame");
  const box = await frame.boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  await frame.click({ position: { x: 260 + (box.width - 260) / 2, y: box.height * 0.4 } });
  await page.keyboard.press("Control+A");
};

const slideXml = async (page: Page, fileId: string, slide: number) =>
  partXml(await storedDocx(page, fileId), `ppt/slides/slide${slide}.xml`);

test("creates a presentation, gives it a title and a second slide", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Präsentation", "Vortrag");
  await expectEditorReady(page, errors);
  const fileId = openFileId(page);
  await expect(page.getByTestId("slide-position")).toHaveText("Folie 1 von 1");

  await editTitle(page);
  await page.keyboard.type("Mein Vortrag");
  await page.getByRole("button", { name: "Neue Folie" }).click();
  await page.getByRole("menuitem", { name: "Titel und Inhalt" }).click();
  await expect(page.getByTestId("slide-position")).toHaveText("Folie 2 von 2");
  await save(page);

  expect(await slideXml(page, fileId, 1)).toContain("<a:t>Mein Vortrag</a:t>");
  expect(await slideXml(page, fileId, 2)).toContain('type="title"');
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});

test("opens a .pptx with its slides, makes the title bold and keeps it", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, vortrag, "vortrag.pptx");
  await openDocument(page, "vortrag.pptx", errors);
  const fileId = openFileId(page);
  await expect(page.getByTestId("slide-position")).toHaveText("Folie 1 von 3");

  await editTitle(page);
  await page.getByRole("button", { name: "Fett" }).click();
  await expect(page.getByRole("button", { name: "Fett" })).toHaveAttribute("aria-pressed", "true");
  await save(page);

  const xml = await slideXml(page, fileId, 1);
  expect(xml).toMatch(/<a:rPr[^>]*b="1"[^>]*>(?:(?!<\/a:r>)[\s\S])*<a:t>Lagerverwaltung<\/a:t>/);
  expect(await slideXml(page, fileId, 3)).toContain("<a:t>Zeitplan</a:t>");
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});

test("duplicates and deletes slides", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, vortrag, "vortrag.pptx");
  await openDocument(page, "vortrag.pptx", errors);
  const fileId = openFileId(page);

  await page.getByRole("button", { name: "Folie duplizieren" }).click();
  await expect(page.getByTestId("slide-position")).toHaveText("Folie 2 von 4");
  await page.getByRole("button", { name: "Folie löschen" }).click();
  await page.getByRole("button", { name: "Folie löschen" }).click();
  await expect(page.getByTestId("slide-position")).toHaveText(/von 2$/);
  await save(page);

  const presentation = partXml(await storedDocx(page, fileId), "ppt/presentation.xml");
  expect(presentation.match(/<p:sldId /g)).toHaveLength(2);
});

test.describe("menus of the presentation", () => {
  const openVortrag = async (page: Page, testInfo: TestInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, vortrag, "vortrag.pptx");
    await openDocument(page, "vortrag.pptx", errors);
    return openFileId(page);
  };

  const pick = async (page: Page, menu: string, entry: string) => {
    await page.getByRole("menubar").getByRole("menuitem", { name: menu, exact: true }).click();
    const list = page.getByRole("menu", { name: menu });
    await list
      .getByRole("menuitem", { name: entry })
      .or(list.getByRole("menuitemcheckbox", { name: entry }))
      .first()
      .click();
  };

  test("adds and duplicates slides from the slide menu", async ({ page }, testInfo) => {
    await openVortrag(page, testInfo);
    // The menus end before the buttons on the right begin.
    const menus = await page.getByRole("menubar").boundingBox();
    const comments = await page.getByRole("button", { name: "Kommentare" }).boundingBox();
    expect((menus?.x ?? 0) + (menus?.width ?? 0)).toBeLessThan(comments?.x ?? 0);
    await expect(page.getByTestId("slide-position")).toHaveText("Folie 1 von 3");
    await pick(page, "Folie", "Folie duplizieren");
    await expect(page.getByTestId("slide-position")).toHaveText(/von 4$/);
  });

  test("opens its own menu on a right click in the slide list", async ({ page }, testInfo) => {
    await openVortrag(page, testInfo);
    await page.getByTestId("engine-frame").click({ position: { x: 100, y: 80 }, button: "right" });
    const menu = page.getByRole("menu", { name: "Kontextmenü" });
    await expect(menu.getByRole("menuitem").first()).toHaveText("Neue Folie");
    await menu.getByRole("menuitem", { name: "Neue Folie" }).click();
    await expect(page.getByTestId("slide-position")).toHaveText(/von 4$/);
  });

  test("puts a text box and an arrow on the slide", async ({ page }, testInfo) => {
    const fileId = await openVortrag(page, testInfo);
    await pick(page, "Einfügen", "Textfeld");
    await page.keyboard.type("Hinweis");
    await pick(page, "Einfügen", "Pfeil");
    await save(page);
    const xml = await slideXml(page, fileId, 1);
    expect(xml).toMatch(/<p:cNvSpPr txBox="1"[\s\S]*<a:t>Hinweis<\/a:t>/);
    expect(xml).toContain('prst="rightArrow"');
  });

  test("changes the design and gives every slide a transition", async ({ page }, testInfo) => {
    const fileId = await openVortrag(page, testInfo);
    await pick(page, "Design", "Klassisch");
    await pick(page, "Übergänge", "Verblassen");
    await pick(page, "Übergänge", "Auf alle Folien anwenden");
    await save(page);

    const files = unzipSync(await storedDocx(page, fileId));
    const themes = Object.entries(files)
      .filter(([name]) => /^ppt\/theme\/theme\d+\.xml$/.test(name))
      .map(([, bytes]) => strFromU8(bytes));
    expect(themes.some((xml) => /<a:theme [^>]*name="Classic"/.test(xml))).toBe(true);
    for (const slide of [1, 2, 3]) {
      expect(strFromU8(files[`ppt/slides/slide${slide}.xml`] as Uint8Array)).toMatch(
        /<p:transition[\s\S]*<p:fade/,
      );
    }
  });

  test("writes speaker notes under the slide and hides them", async ({ page }, testInfo) => {
    const fileId = await openVortrag(page, testInfo);
    const frame = page.getByTestId("engine-frame");
    const box = await frame.boundingBox();
    if (!box) throw new Error("The engine frame is not visible.");
    // The notes show under the slide, below its scroll bar.
    await frame.click({ position: { x: 260 + (box.width - 260) / 2, y: box.height - 20 } });
    await page.keyboard.type("Nicht vergessen");
    await save(page);
    await pick(page, "Ansicht", "Notizen");
    await page.getByRole("menubar").getByRole("menuitem", { name: "Ansicht", exact: true }).click();
    await expect(page.getByRole("menuitemcheckbox", { name: "Notizen" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    await page.keyboard.press("Escape");
    expect(partXml(await storedDocx(page, fileId), "ppt/notesSlides/notesSlide1.xml")).toContain(
      "Nicht vergessen",
    );
  });

  test("replaces all right after typing, before the search has run", async ({ page }, testInfo) => {
    await openVortrag(page, testInfo);
    await page.getByTestId("engine-frame").click({ position: { x: 100, y: 80 } });
    await page.keyboard.press("Control+h");
    const bar = page.getByRole("search", { name: "Suchen und ersetzen" });
    await bar.getByLabel("Ersetzen durch").fill("Depot");
    await bar.getByLabel("Suchen", { exact: true }).fill("Lager");
    await bar.getByRole("button", { name: "Alle ersetzen" }).click();
    await expect(bar.getByTestId("search-result")).toHaveText(/^\d+ ersetzt$/);
    // The waiting search would have overwritten it with "Keine Treffer" after 300 ms.
    await page.waitForTimeout(600);
    await expect(bar.getByTestId("search-result")).toHaveText(/^\d+ ersetzt$/);
  });

  test("finds text on the slides and downloads them as a PDF", async ({ page }, testInfo) => {
    await openVortrag(page, testInfo);
    await page.getByTestId("engine-frame").click({ position: { x: 100, y: 80 } });
    await page.keyboard.press("Control+f");
    const bar = page.getByRole("search", { name: "Suchen und ersetzen" });
    await bar.getByLabel("Suchen", { exact: true }).fill("Lager");
    await expect(bar.getByTestId("search-result")).toHaveText(/von/);
    await bar.getByRole("button", { name: "Suche schließen" }).click();

    const download = page.waitForEvent("download");
    await pick(page, "Datei", "Als PDF herunterladen");
    const file = await download;
    expect(file.suggestedFilename()).toBe("vortrag.pdf");
    expect((await readFile((await file.path()) as string)).subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });
});

test("puts an image on the slide and keeps it in the .pptx", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Präsentation", "Mit Logo");
  await expectEditorReady(page, errors);
  const fileId = openFileId(page);
  const logo = solidPng(90, 45, [240, 180, 20]);
  await insertImageFromMenu(page, logo);
  await save(page);
  expect(await storedMedia(page, fileId)).toContainEqual(logo);
  expect(await slideXml(page, fileId, 1)).toContain("<p:pic>");
});

/** The slide the engine's show is on (slide/Drawing/Transitions.js CDemonstrationManager); tests only. */
const shownSlide = async (page: Page): Promise<number | null> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    const engine = (
      window as unknown as {
        editor?: { WordControl: { DemonstrationManager: { Mode: boolean; SlideNum: number } } };
      }
    ).editor;
    const show = engine?.WordControl.DemonstrationManager;
    return show?.Mode ? show.SlideNum : null;
  });
};

test("presents the slides full screen and steps through them with the keys", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, vortrag, "vortrag.pptx");
  await openDocument(page, "vortrag.pptx", errors);

  await page.getByRole("button", { name: "Präsentieren" }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.tagName ?? null)).toBe("IFRAME");
  await expect.poll(() => shownSlide(page)).toBe(0);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => shownSlide(page)).toBe(1);

  // Leaving full screen ends the show.
  await page.evaluate(() => document.exitFullscreen());
  await expect.poll(() => shownSlide(page)).toBeNull();
  await expect(
    page.frameLocator('[data-testid="engine-frame"]').locator("#presentation-preview"),
  ).toBeHidden();
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});

test("“Präsentieren”, clicked again during the show, leaves the keys with it", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  // Ohne Vollbild bleibt der Knopf neben der Vorführung stehen.
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new TypeError("Fullscreen refused."));
  });
  await openOwnFolder(page, testInfo);
  await upload(page, vortrag, "vortrag.pptx");
  await openDocument(page, "vortrag.pptx", errors);
  const present = page.getByRole("button", { name: "Präsentieren" });

  await present.click();
  await expect.poll(() => shownSlide(page)).toBe(0);
  await present.click();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => shownSlide(page)).toBe(1);
  await page.keyboard.press("Escape");
  await expect.poll(() => shownSlide(page)).toBeNull();
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("“Präsentieren”, tapped again during the show, opens no keyboard over it", async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    // Wie auf dem iPhone, das für Frames kein Vollbild hat.
    await page.addInitScript(() => {
      Object.assign(Element.prototype, { requestFullscreen: undefined });
    });
    await openOwnFolder(page, testInfo);
    await upload(page, vortrag, "vortrag.pptx");
    await openDocument(page, "vortrag.pptx", errors);
    const present = page.getByRole("button", { name: "Präsentieren" });

    await present.tap();
    await expect.poll(() => shownSlide(page)).toBe(0);
    await present.tap();
    await expect(page.getByTestId("engine-frame")).toBeFocused();
    // Das Eingabefeld der Engine öffnete die Bildschirmtastatur.
    await expect(page.frameLocator('[data-testid="engine-frame"]').locator("#area_id")).not.toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => shownSlide(page)).toBe(1);
  });
});

for (const { screen, isRefused } of [
  { screen: "full screen", isRefused: false },
  { screen: "a browser that refuses full screen", isRefused: true },
])
  test(`a double click on “Präsentieren” starts one show, in ${screen}`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    if (isRefused)
      await page.addInitScript(() => {
        Element.prototype.requestFullscreen = () => Promise.reject(new TypeError("Fullscreen refused."));
      });
    await openOwnFolder(page, testInfo);
    await upload(page, vortrag, "vortrag.pptx");
    await openDocument(page, "vortrag.pptx", errors);
    const present = page.getByRole("button", { name: "Präsentieren" });

    await present.dblclick();
    await expect.poll(() => shownSlide(page)).toBe(0);
    await page.keyboard.press("ArrowRight");
    // Zwei Starts meldeten die Tasten doppelt an: Die Taste sprang über eine Folie (#337).
    await expect.poll(() => shownSlide(page)).not.toBe(0);
    expect(await shownSlide(page)).toBe(1);

    await page.keyboard.press("Escape");
    await expect.poll(() => shownSlide(page)).toBeNull();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
    await present.click();
    await expect.poll(() => shownSlide(page)).toBe(0);
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => shownSlide(page)).toBe(1);
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });
