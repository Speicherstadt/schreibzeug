import { expect, type Locator, type Page } from "@playwright/test";

/** Die Bildpunkte einer Aufnahme als [r, g, b], Zeile für Zeile; der Browser entpackt das PNG. */
const pixelsOf = (page: Page, png: Buffer): Promise<number[][]> =>
  page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
    if (!context) throw new Error("Kein 2D-Kontext.");
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    return Array.from({ length: data.length / 4 }, (_, index) => [...data.slice(index * 4, index * 4 + 3)]);
  }, png.toString("base64"));

/** Relative Leuchtdichte (WCAG 2.2). */
const luminance = (pixel: number[]) => {
  const [r = 0, g = 0, b = 0] = pixel.map((value) =>
    value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** Wie viele Bildpunkte sich zwischen zwei gleich großen Aufnahmen mit mindestens 3 : 1 ändern (WCAG 2.2, 1.4.11). */
const changedPixels = async (page: Page, before: Buffer, after: Buffer): Promise<number> => {
  const [first, second] = await Promise.all([pixelsOf(page, before), pixelsOf(page, after)]);
  return first.filter((pixel, index) => {
    const [one, two] = [luminance(pixel), luminance(second[index] ?? pixel)];
    return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05) >= 3;
  }).length;
};

/**
 * Den Tastaturfokus auf dem Element sieht man: Gegenüber demselben Element ohne Fokus ändern sich mindestens so viele
 * Bildpunkte deutlich, wie sein halber Umfang lang ist.
 */
export const expectFocusTold = async (page: Page, element: Locator, message: string): Promise<void> => {
  await page.mouse.move(0, 0);
  const box = await element.boundingBox();
  if (!box) throw new Error("Das Element ist nicht zu sehen.");
  const clip = { x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 };
  const before = await page.screenshot({ clip, animations: "disabled" });
  await element.focus();
  // Erst nach einer Taste gilt der Fokus als Tastaturfokus.
  await page.keyboard.press("Shift");
  await expect.poll(() => element.evaluate((node) => node.matches(":focus-visible"))).toBe(true);
  const after = await page.screenshot({ clip, animations: "disabled" });
  await element.blur();
  expect
    .soft(await changedPixels(page, before, after), message)
    .toBeGreaterThanOrEqual(Math.round(box.width + box.height));
};

/** Welcher Anteil einer Aufnahme genau die Farbe ihres ersten Bildpunkts hat. */
export const shareOfFirstColour = async (page: Page, png: Buffer): Promise<number> => {
  const pixels = await pixelsOf(page, png);
  return pixels.filter((pixel) => pixel.join() === pixels[0]?.join()).length / pixels.length;
};

/** Zählt im Browser, denn alle Bildpunkte einer ganzen Ansicht hierher zu holen dauert Sekunden. */
const countPixels = (page: Page, pngs: Buffer[], colour: number[] | null): Promise<number> =>
  page.evaluate(
    async ({ sources, colour }) => {
      const [first, second] = await Promise.all(
        sources.map(async (base64) => {
          const image = new Image();
          image.src = `data:image/png;base64,${base64}`;
          await image.decode();
          const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
          context?.drawImage(image, 0, 0);
          return context?.getImageData(0, 0, image.width, image.height).data;
        }),
      );
      if (!first) throw new Error("Kein 2D-Kontext.");
      const isNear = (at: number) =>
        [0, 1, 2].every((index) => {
          const other = colour ? colour[index] : second?.[at + index];
          return Math.abs((first[at + index] ?? 0) - (other ?? 0)) <= 24;
        });
      return Array.from({ length: first.length / 4 }, (_, index) => index * 4).filter(isNear).length;
    },
    { sources: pngs.map((png) => png.toString("base64")), colour },
  );

/** Wie viele Bildpunkte einer Aufnahme ungefähr diese Farbe haben. */
export const pixelsNear = (page: Page, png: Buffer, colour: [number, number, number]): Promise<number> =>
  countPixels(page, [png], colour);

/** Wie viele Bildpunkte zweier gleich großer Aufnahmen sich sichtbar unterscheiden, als Anteil. */
export const shareOfDifference = async (page: Page, before: Buffer, after: Buffer): Promise<number> => {
  const all = before.readUInt32BE(16) * before.readUInt32BE(20);
  return 1 - (await countPixels(page, [before, after], null)) / all;
};
