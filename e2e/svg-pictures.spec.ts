import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { collectErrors, createFile, expectEditorReady, openAs } from "./app";
import {
  blip,
  changeAndSave,
  fileWith,
  openMade,
  type Parts,
  type Pictures,
  savedParts,
  shape,
} from "./office-picture";
import { allowClipboard, engineFrame, frame, paste } from "./pasted-pictures";
import { pixelsNear } from "./pixels";
import { solidPng } from "./png";
import { measurePrint, pickFromFile, printed } from "./printed";
import { test } from "./test";

/**
 * Ein SVG aus der geöffneten Datei: Zu sehen ist das PNG, das für Programme ohne SVG daneben liegt, im Editor, im PDF
 * und beim Drucken (#578, packages/ooxml/src/svg-keeper.ts). Das PNG ist hier blau und das SVG rot.
 */

const BLUE = [0, 0, 200] as const;
const RED = [200, 0, 0] as const;
const svgWith = (inside: string, size = 'width="96" height="96"') =>
  strToU8(
    `<svg viewBox="0 0 96 96" ${size} xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><rect width="96" height="96" fill="#c80000"/>${inside}</svg>`,
  );
const PNG = solidPng(96, 96, [...BLUE]);
const PICTURES = { main: ["png", PNG], svg: svgWith("") } satisfies Pictures;

const pixelsOf = async (page: Page, colour: readonly [number, number, number]) =>
  pixelsNear(page, await page.getByTestId("engine-frame").screenshot(), [...colour]);
const bluePixels = (page: Page) => pixelsOf(page, BLUE);

const base64 = (bytes: Uint8Array | undefined) => Buffer.from(bytes ?? []).toString("base64");

/** Alle SVG der Datei und ob das PNG daneben noch darin liegt. */
const storedIn = (parts: Parts) => ({
  svgs: Object.entries(parts)
    .filter(([name]) => name.endsWith(".svg"))
    .map(([, bytes]) => strFromU8(bytes)),
  hasPng: Object.entries(parts).some(
    ([name, bytes]) => name.includes("/media/") && base64(bytes) === base64(PNG),
  ),
});
const unchanged = (svg: Uint8Array) => ({ svgs: [strFromU8(svg)], hasPng: true });

for (const kind of ["docx", "xlsx", "pptx"] as const)
  test(`an SVG in a .${kind} shows in the editor, in print and in a PDF/A, and stays in the file`, async ({
    page,
  }, testInfo) => {
    await measurePrint(page);
    await openMade(page, testInfo, `symbol.${kind}`, await fileWith(kind, PICTURES));
    for (const time of ["first", "second"]) {
      await expect.poll(() => bluePixels(page), time).toBeGreaterThan(2000);
      const { blue, black } = await printed(page);
      expect(blue, time).toBeGreaterThan(3);
      expect(black, time).toBeLessThan(1);
      expect(storedIn(await changeAndSave(page)), time).toEqual(unchanged(PICTURES.svg));
      await page.reload();
      await expectEditorReady(page, collectErrors(page));
    }
    const download = page.waitForEvent("download");
    await pickFromFile(page, "Als PDF/A herunterladen");
    const pdf = await readFile(await (await download).path(), "latin1");
    // Das Symbol und das Bild, mit dem der Test das Dokument geändert hat.
    expect(pdf.match(/\/Subtype \/Image/g)?.length).toBeGreaterThanOrEqual(2);
  });

/** Wo ein Bild in einer Folie sonst noch stehen kann, und wie viel Prozent der Seite davon mindestens blau sind. */
const PLACES = {
  "the fill of a shape": {
    least: 3,
    put: (xml: string) =>
      xml.replace(
        "</p:spTree>",
        `<p:sp><p:nvSpPr><p:cNvPr id="91" name="Form"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${shape}<a:blipFill>${blip(PICTURES)}</a:blipFill></p:spPr></p:sp></p:spTree>`,
      ),
  },
  "the background of a slide": {
    least: 30,
    put: (xml: string) =>
      xml
        .replace(/<p:bg>.*?<\/p:bg>/s, "")
        .replace(
          /<p:cSld[^>]*>/,
          `$&<p:bg><p:bgPr><a:blipFill>${blip(PICTURES)}</a:blipFill><a:effectLst/></p:bgPr></p:bg>`,
        ),
  },
  "a bullet": {
    least: 0.02,
    put: (xml: string) =>
      xml.replace(
        /<a:p>(?=<a:r><a:rPr[^>]*><a:t>Projektstart)/,
        `<a:p><a:pPr marL="600000" indent="-600000"><a:buSzPct val="100000"/><a:buBlip>${blip(PICTURES).replace(/<a:stretch>.*/, "")}</a:buBlip></a:pPr>`,
      ),
  },
};

for (const [place, { least, put }] of Object.entries(PLACES))
  test(`an SVG as ${place} shows in the editor and in print`, async ({ page }, testInfo) => {
    const parts: Parts = unzipSync(await fileWith("pptx", PICTURES));
    const slide = strFromU8(parts["ppt/slides/slide1.xml"] ?? new Uint8Array());
    const changed = put(slide.replace(/<p:pic>.*<\/p:pic>/s, ""));
    expect(changed).toContain("svgBlip");
    parts["ppt/slides/slide1.xml"] = strToU8(changed);
    await measurePrint(page);
    await openMade(page, testInfo, "stelle.pptx", zipSync(parts));
    await expect.poll(() => bluePixels(page)).toBeGreaterThan(50);
    const { pages, blue } = await printed(page);
    expect(pages).toBe(3);
    expect(blue).toBeGreaterThan(least);
    expect(storedIn(await changeAndSave(page))).toEqual(unchanged(PICTURES.svg));
  });

/** Wo das Bild liegt und wo Platz für ein zweites ist, relativ zum Rahmen der Engine. */
const COPIES = {
  docx: { picture: { x: 260, y: 250 }, free: { x: 640, y: 560 } },
  xlsx: { picture: { x: 100, y: 260 }, free: { x: 700, y: 300 } },
  pptx: { picture: { x: 330, y: 130 }, free: { x: 640, y: 400 } },
};

/** Zieht, was an dieser Stelle zuoberst liegt, an eine andere. */
const drag = async (page: Page, from: { x: number; y: number }, to: { x: number; y: number }) => {
  const box = await frame(page).boundingBox();
  if (!box) throw new Error("No engine frame.");
  await page.mouse.move(box.x + from.x, box.y + from.y);
  await page.mouse.down();
  await page.mouse.move(box.x + to.x, box.y + to.y, { steps: 10 });
  await page.mouse.up();
};

for (const [kind, { picture, free }] of Object.entries(COPIES) as [
  keyof typeof COPIES,
  (typeof COPIES)["docx"],
][])
  test(`a copied SVG in a .${kind} shows for both and stays one both times, whoever saves`, async ({
    page,
    context,
    browser,
  }, testInfo) => {
    await allowClipboard(context);
    await openMade(page, testInfo, `symbol.${kind}`, await fileWith(kind, PICTURES));
    const other = await openAs(browser, page.url(), testInfo);
    await expect.poll(() => bluePixels(other.page)).toBeGreaterThan(2000);
    const one = await bluePixels(other.page);
    await frame(page).click({ position: picture });
    await page.keyboard.press("Control+c");
    await paste(page, free);
    // Auf einer Folie liegt die Kopie fast ganz über dem Bild; erst daneben sind beide zu sehen.
    if (kind === "pptx") await drag(page, picture, free);
    for (const each of [page, other.page])
      await expect.poll(() => bluePixels(each)).toBeGreaterThan(one * 1.5);
    await expect(other.page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
    for (const saving of [other.page, page]) {
      const saved = saving === page ? await changeAndSave(saving) : await savedParts(saving);
      expect(storedIn(saved)).toEqual(unchanged(PICTURES.svg));
      const xml = Object.entries(saved).filter(([name]) => name.endsWith(".xml"));
      expect(
        xml
          .map(([, bytes]) => strFromU8(bytes))
          .join("")
          .split("svgBlip ").length - 1,
      ).toBe(2);
    }
  });

test("an SVG copied into another document shows there and is its PNG", async ({
  page,
  context,
}, testInfo) => {
  await allowClipboard(context);
  await openMade(page, testInfo, "symbol.docx", await fileWith("docx", PICTURES));
  await expect.poll(() => bluePixels(page)).toBeGreaterThan(2000);
  await frame(page).click({ position: COPIES.docx.picture });
  await page.keyboard.press("Control+c");
  await page.getByRole("button", { name: "Zurück" }).click();
  await createFile(page, "Dokument", "Zweites");
  await expectEditorReady(page, collectErrors(page));
  await paste(page, { x: 640, y: 300 });
  await expect.poll(() => bluePixels(page)).toBeGreaterThan(2000);
  expect(storedIn(await savedParts(page))).toEqual({ svgs: [], hasPng: true });
});

/** Neun Ebenen, die jede die vorige zehnmal zeigen: Eine Milliarde Rechtecke in 1 KB. */
const BOMB = `<defs><rect id="g0" width="9" height="9"/>${Array.from(
  { length: 9 },
  (_, level) => `<g id="g${level + 1}">${`<use xlink:href="#g${level}"/>`.repeat(10)}</g>`,
).join("")}</defs><use xlink:href="#g9"/>`;
const FOREIGN = "https://fremd.example";
const HOSTILE = {
  "with a script": svgWith(
    `<script>parent.hostile = top.hostile = true; fetch("${FOREIGN}/skript")</script><image href="x" onerror="top.hostile = true"/><foreignObject width="9" height="9"><iframe xmlns="http://www.w3.org/1999/xhtml" src="javascript:top.hostile = true"/></foreignObject>`,
  ),
  "that asks another server": svgWith(
    `<style>@import url("${FOREIGN}/stil.css"); rect { fill: url("${FOREIGN}/muster.svg#a") }</style><image xlink:href="${FOREIGN}/bild.png" width="9" height="9"/><use xlink:href="${FOREIGN}/teil.svg#a"/>`,
  ),
  "that takes forever to draw": svgWith(BOMB),
  "of an enormous size": svgWith("", 'width="999999999" height="999999999"'),
  "nested very deeply": svgWith(`${"<g>".repeat(100_000)}${"</g>".repeat(100_000)}`),
};

for (const [title, svg] of Object.entries(HOSTILE))
  for (const [beside, main, least] of [
    ["with", ["png", PNG], 3],
    ["without", ["svg", svg], 0],
  ] satisfies [string, Pictures["main"], number][])
    test(`an SVG ${title}, ${beside} a PNG beside it, is never run or drawn`, async ({
      page,
      context,
    }, testInfo) => {
      const asked: string[] = [];
      await context.route(`${FOREIGN}/**`, (route) => {
        asked.push(route.request().url());
        return route.abort();
      });
      await measurePrint(page);
      const pictures = least > 0 ? { main, svg } : { main };
      await openMade(page, testInfo, "fremd.docx", await fileWith("docx", pictures));
      if (least > 0) await expect.poll(() => bluePixels(page)).toBeGreaterThan(2000);
      expect(await pixelsOf(page, RED)).toBe(0);
      const { blue, black } = await printed(page);
      expect(blue).toBeGreaterThanOrEqual(least);
      expect(black).toBeLessThan(1);
      expect(storedIn(await changeAndSave(page)).svgs).toEqual([strFromU8(svg)]);
      const isRun = () => "hostile" in window;
      expect(await page.evaluate(isRun)).toBe(false);
      expect(await (await engineFrame(page)).evaluate(isRun)).toBe(false);
      expect(asked).toEqual([]);
    });
