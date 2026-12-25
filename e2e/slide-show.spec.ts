import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { partXml } from "./docx";
import { shownSlide } from "./slide-show";

/** Womit eine Vorführung startet und wohin danach die Tasten gehen (#395); mehr in presentation.spec.ts. */

const vortrag = join(import.meta.dirname, "../test-files/vortrag.pptx");

/** Das Eingabefeld der Engine: Von dort gehen die Tasten ins Dokument. */
const input = (page: Page) => page.frameLocator('[data-testid="engine-frame"]').locator("#area_id");

/** Dieselbe Präsentation ohne ihre Folien. */
const withoutSlides = (pptx: Uint8Array): Uint8Array => {
  const files = unzipSync(new Uint8Array(pptx));
  const without = (name: string, part: RegExp) => {
    const bytes = files[name];
    if (bytes) files[name] = strToU8(strFromU8(bytes).replace(part, ""));
  };
  for (const name of Object.keys(files)) if (name.startsWith("ppt/slides/")) delete files[name];
  without("ppt/presentation.xml", /<p:sldIdLst>.*?<\/p:sldIdLst>/s);
  without("ppt/_rels/presentation.xml.rels", /<Relationship [^>]*Target="slides\/[^>]*>/g);
  without("[Content_Types].xml", /<Override [^>]*PartName="\/ppt\/slides\/[^>]*>/g);
  return zipSync(files);
};

/** Ein Browser, der kein Vollbild gibt: Die Vorführung füllt dann die Fläche des Editors. */
const refuseFullScreen = (page: Page) =>
  page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new TypeError("Fullscreen refused."));
  });

/** Hält eine Taste wie auf einer richtigen Tastatur: gedrückt, vier Wiederholungen, los. */
const hold = async (page: Page, key: string) => {
  for (const _ of Array(5)) {
    await page.keyboard.down(key);
    await page.waitForTimeout(120);
  }
  await page.keyboard.up(key);
};

for (const { way, key, isRefused } of [
  { way: "button", key: "Enter", isRefused: false },
  { way: "button", key: "Enter", isRefused: true },
  { way: "button", key: "Space", isRefused: false },
  { way: "menu", key: "Enter", isRefused: false },
  { way: "menu", key: "Space", isRefused: true },
])
  test(`${key} held on the ${way} shows the first slide, ${isRefused ? "without" : "in"} full screen`, async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    if (isRefused) await refuseFullScreen(page);
    await openOwnFolder(page, testInfo);
    await upload(page, vortrag, "vortrag.pptx");
    await openDocument(page, "vortrag.pptx", errors);
    if (way === "button") await page.getByRole("button", { name: "Präsentieren" }).focus();
    else {
      await page.getByRole("menuitem", { name: "Ansicht", exact: true }).press("Enter");
      await page.getByRole("menuitem", { name: "Bildschirmpräsentation von Anfang an" }).focus();
    }

    await hold(page, key);
    await expect.poll(() => shownSlide(page)).toBe(0);
    await page.keyboard.press("Enter");
    await expect.poll(() => shownSlide(page)).toBe(1);
    await page.keyboard.press("Space");
    await expect.poll(() => shownSlide(page)).toBe(2);
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });

test("Enter held on the button of a running show stays on its slide", async ({ page }, testInfo) => {
  // Ohne Vollbild bleibt der Knopf neben der Vorführung in Reichweite.
  await refuseFullScreen(page);
  await openOwnFolder(page, testInfo);
  await upload(page, vortrag, "vortrag.pptx");
  await openDocument(page, "vortrag.pptx", collectErrors(page));
  const button = page.getByRole("button", { name: "Präsentieren" });
  await button.click();
  await expect.poll(() => shownSlide(page)).toBe(0);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => shownSlide(page)).toBe(1);
  await button.focus();
  await hold(page, "Enter");
  expect(await shownSlide(page)).toBe(1);
  await page.keyboard.press("Enter");
  await expect.poll(() => shownSlide(page)).toBe(2);
});

test("a presentation without slides has nothing to present and stays usable", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  const path = testInfo.outputPath("leer.pptx");
  await writeFile(path, withoutSlides(await readFile(vortrag)));
  await upload(page, path, "leer.pptx");
  await openDocument(page, "leer.pptx", errors);

  await expect(page.getByRole("button", { name: "Präsentieren" })).toBeDisabled();
  await page.getByRole("menuitem", { name: "Ansicht", exact: true }).click();
  for (const name of [/^Bildschirmpräsentation von Anfang/, /^Bildschirmpräsentation ab/])
    await expect(page.getByRole("menuitem", { name })).toBeDisabled();
  await page.keyboard.press("Escape");

  await page.getByRole("menuitem", { name: "Folie", exact: true }).click();
  await page.getByRole("menuitem", { name: "Neue Folie" }).click();
  await page.getByRole("button", { name: "Präsentieren" }).click();
  await expect.poll(() => shownSlide(page)).toBe(0);
});

for (const way of ["clicks", "keys"])
  test(`after a show gone through with ${way}, the keys work in the editor again`, async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await upload(page, vortrag, "vortrag.pptx");
    await openDocument(page, "vortrag.pptx", collectErrors(page));
    await page.getByRole("button", { name: "Präsentieren" }).click();
    // Nach den drei Folien kommt die schwarze Seite, danach ist Schluss.
    for (const slide of [0, 1, 2, 3]) {
      await expect.poll(() => shownSlide(page)).toBe(slide);
      if (way === "clicks") await page.mouse.click(500, 450);
      else await page.keyboard.press("Enter");
    }
    await expect.poll(() => shownSlide(page)).toBeNull();
    const position = page.getByTestId("slide-position");
    await expect(position).toHaveText("Folie 3 von 3");
    await expect(input(page)).toBeFocused();
    await page.keyboard.press("PageUp");
    await expect(position).toHaveText("Folie 2 von 3");
  });

test("Enter held past the end of the show adds no slides", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, vortrag, "vortrag.pptx");
  await openDocument(page, "vortrag.pptx", collectErrors(page));
  // In der Folienleiste legt Enter eine Folie an.
  await page.getByTestId("engine-frame").click({ position: { x: 100, y: 150 } });
  await page.getByRole("button", { name: "Präsentieren" }).click();
  for (const slide of [0, 1, 2]) {
    await expect.poll(() => shownSlide(page)).toBe(slide);
    await page.keyboard.press("Enter");
  }
  await expect.poll(() => shownSlide(page)).toBe(3);

  await page.keyboard.down("Enter");
  await expect(input(page)).toBeFocused();
  await hold(page, "Enter");
  const position = page.getByTestId("slide-position");
  await expect(position).toHaveText("Folie 3 von 3");
  await page.keyboard.press("Enter");
  await expect(position).toHaveText("Folie 4 von 4");
});

test("the space bar that ends the show types nothing into the title", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Präsentation", "Vortrag");
  await expectEditorReady(page, collectErrors(page));
  const fileId = openFileId(page);
  const frame = page.getByTestId("engine-frame");
  const box = await frame.boundingBox();
  if (!box) throw new Error("No engine frame.");
  // Der Titel steht in der Mitte der Folie, links davon liegt die Folienleiste.
  await frame.click({ position: { x: 260 + (box.width - 260) / 2, y: box.height * 0.4 } });
  await page.keyboard.press("Control+A");
  await page.keyboard.type("Mein Vortrag");
  await page.getByRole("button", { name: "Präsentieren" }).click();
  await expect.poll(() => shownSlide(page)).toBe(0);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => shownSlide(page)).toBe(1);

  await page.keyboard.press("Space");
  await expect(input(page)).toBeFocused();
  await page.keyboard.type("!");
  await save(page);
  const slide = partXml(await storedDocx(page, fileId), "ppt/slides/slide1.xml");
  expect(slide.match(/<a:t>[^<]*<\/a:t>/g)).toEqual(["<a:t>Mein Vortrag!</a:t>"]);
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("a tap on the slide goes on without opening the keyboard", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await upload(page, vortrag, "vortrag.pptx");
    await openDocument(page, "vortrag.pptx", collectErrors(page));
    await page.getByRole("button", { name: "Präsentieren" }).tap();
    await expect.poll(() => shownSlide(page)).toBe(0);
    await page.touchscreen.tap(500, 450);
    await expect.poll(() => shownSlide(page)).toBe(1);
    // Das Eingabefeld der Engine öffnete die Bildschirmtastatur.
    await expect(input(page)).not.toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => shownSlide(page)).toBe(2);
    await page.keyboard.press("Escape");
    await expect.poll(() => shownSlide(page)).toBeNull();
    await expect(input(page)).not.toBeFocused();
  });
});
