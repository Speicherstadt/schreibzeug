import type { Page } from "@playwright/test";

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
export const changedPixels = async (page: Page, before: Buffer, after: Buffer): Promise<number> => {
  const [first, second] = await Promise.all([pixelsOf(page, before), pixelsOf(page, after)]);
  return first.filter((pixel, index) => {
    const [one, two] = [luminance(pixel), luminance(second[index] ?? pixel)];
    return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05) >= 3;
  }).length;
};

/** Welcher Anteil einer Aufnahme genau die Farbe ihres ersten Bildpunkts hat. */
export const shareOfFirstColour = async (page: Page, png: Buffer): Promise<number> => {
  const pixels = await pixelsOf(page, png);
  return pixels.filter((pixel) => pixel.join() === pixels[0]?.join()).length / pixels.length;
};
