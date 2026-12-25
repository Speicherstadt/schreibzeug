import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";

/** Die Folienliste und die Kommentare einer Präsentation, für die Tests zu zweit und zum Verschieben. */

export const vortrag = join(import.meta.dirname, "../test-files/vortrag.pptx");

export const card = (page: Page, text: string) => page.getByRole("article").filter({ hasText: text });

/** Die Mitte einer Miniatur in der Folienliste (slide/Drawing/DrawingDocument.js m_arrPages); nur für Tests. */
export const thumbnail = async (page: Page, slide: number) => {
  const element = await page.getByTestId("engine-frame").elementHandle();
  const [frame, box] = [await element?.contentFrame(), await element?.boundingBox()];
  if (!frame || !box) throw new Error("No engine frame.");
  const place = await frame.evaluate((index) => {
    type Place = { left: number; right: number; top: number; bottom: number };
    const { editor } = window as unknown as {
      editor: { WordControl: { Thumbnails: { m_arrPages: Place[] } } };
    };
    const page = editor.WordControl.Thumbnails.m_arrPages[index];
    const list = document.getElementById("id_thumbnails")?.getBoundingClientRect();
    if (!page || !list) throw new Error("No thumbnail.");
    const scale = window.devicePixelRatio;
    return {
      x: list.left + (page.left + page.right) / 2 / scale,
      y: list.top + (page.top + page.bottom) / 2 / scale,
      height: (page.bottom - page.top) / scale,
    };
  }, slide - 1);
  return { x: box.x + place.x, y: box.y + place.y, height: place.height };
};

export const selectSlides = async (page: Page, ...slides: number[]) => {
  for (const [index, slide] of slides.entries()) {
    const { x, y } = await thumbnail(page, slide);
    if (index > 0) await page.keyboard.down("Control");
    await page.mouse.click(x, y);
    await page.keyboard.up("Control");
  }
};

export const commentOn = async (page: Page, slide: number, text: string) => {
  await selectSlides(page, slide);
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Kommentar", exact: true }).click();
  await page.getByRole("textbox", { name: "Kommentar zur Folie" }).fill(text);
  await page.keyboard.press("Control+Enter");
  await expect(card(page, text)).toHaveCount(1);
};

/** Eine Folie und ihre Kommentare, in der Reihenfolge der Datei. */
export type SlideContent = { slide: string; comments: string[] };

/** Was die Engine gerade hält; Folien nur mit ihrer Kennung, die bei allen dieselbe ist. */
export const engineSlides = async (page: Page): Promise<SlideContent[]> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    type Slide = { Id: string; slideComments: { comments: { Data: { m_sText: string } }[] } };
    const { editor } = window as unknown as {
      editor: { WordControl: { m_oLogicDocument: { Slides: Slide[] } } };
    };
    return editor.WordControl.m_oLogicDocument.Slides.map(({ Id, slideComments }) => ({
      slide: Id,
      comments: slideComments.comments.map(({ Data }) => Data.m_sText),
    }));
  });
};

/** Dasselbe aus einer .pptx, die Folien mit ihrem ersten Text. */
export const fileSlides = (pptx: Uint8Array): SlideContent[] => {
  const parts = unzipSync(pptx);
  const read = (name: string) => strFromU8(parts[name] ?? new Uint8Array());
  /** Die Ziele der Verweise eines Teils, `../comments/comment1.xml` als `ppt/comments/comment1.xml`. */
  const targets = (name: string) =>
    [...read(name).matchAll(/<Relationship\s[^>]*>/g)].map(([tag]) => ({
      id: tag.match(/\sId="([^"]+)"/)?.[1],
      target: `ppt/${tag.match(/\sTarget="(?:\.\.\/|\/ppt\/)?([^"]+)"/)?.[1]}`,
    }));
  const slides = targets("ppt/_rels/presentation.xml.rels");
  return [...read("ppt/presentation.xml").matchAll(/<p:sldId\s[^>]*r:id="([^"]+)"/g)].map(([, id]) => {
    const name = slides.find((slide) => slide.id === id)?.target ?? "";
    const comments = targets(name.replace("slides/", "slides/_rels/").concat(".rels"))
      .filter(({ target }) => target.startsWith("ppt/comments/"))
      .flatMap(({ target }) => [...read(target).matchAll(/<p:text>([^<]*)</g)].map(([, text = ""]) => text));
    return { slide: read(name).match(/<a:t>([^<]*)</)?.[1] ?? "", comments };
  });
};
