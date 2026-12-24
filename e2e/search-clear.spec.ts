import { expect, type Locator, type Page, test } from "@playwright/test";
import { credentialsFor, signUp } from "./app";

/**
 * Das × zum Leeren des Suchfelds (styles.css). Chromium zeigt es nur, solange das Feld den Fokus oder
 * den Zeiger hat. Gemessen wird nur seine Stelle: Geglättete Schrift hat je nach Rechner farbige Kanten.
 */

/** So viel liegt rechts vom ×, abgetastet in Chromium: Rahmen, Innenabstand (search-field.tsx) und 3 px vom Browser. */
const RIGHT_OF_CROSS = 44;

const boxOf = async (field: Locator) => {
  const box = await field.boundingBox();
  if (!box) throw new Error("No search field.");
  return box;
};

const crossPixels = async (page: Page, field: Locator): Promise<number[][]> => {
  const box = await boxOf(field);
  const clip = {
    x: box.x + box.width - RIGHT_OF_CROSS - 25,
    y: box.y + 5,
    width: 25,
    height: box.height - 10,
  };
  const picture = (await page.screenshot({ clip })).toString("base64");
  return page.evaluate(async (data) => {
    const image = await createImageBitmap(
      new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))]),
    );
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
    if (!context) throw new Error("No canvas.");
    context.drawImage(image, 0, 0);
    const { data: rgba } = context.getImageData(0, 0, image.width, image.height);
    return Array.from({ length: rgba.length / 4 }, (_, at) => [...rgba.subarray(at * 4, at * 4 + 3)]);
  }, picture);
};

const near = (a: number[], b: number[]) => a.every((value, at) => Math.abs(value - (b[at] ?? 0)) <= 12);

for (const [scheme, token] of [
  ["light", [0x52, 0x52, 0x5b]],
  ["dark", [0xa1, 0xa1, 0xaa]],
] as const) {
  test(`the × of the search field is drawn in --muted-foreground (${scheme})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme });
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/search?q=Rechnung");
    const field = page.getByRole("searchbox", { name: "Dateien suchen" });
    await expect(field).toHaveValue("Rechnung");
    await field.focus();
    const pixels = await crossPixels(page, field);
    expect(pixels.filter((rgb) => Math.max(...rgb) - Math.min(...rgb) > 40)).toHaveLength(0);
    expect(pixels.filter((rgb) => near(rgb, [...token])).length).toBeGreaterThan(5);
  });

  test(`the × of the search field stays visible in forced colours (${scheme})`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme, forcedColors: "active" });
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/search?q=Rechnung");
    const field = page.getByRole("searchbox", { name: "Dateien suchen" });
    await expect(field).toHaveValue("Rechnung");
    await field.focus();
    const colours = new Set((await crossPixels(page, field)).map(String));
    expect(colours.size, "Farben an der Stelle des ×").toBeGreaterThan(1);
  });
}

test("the × of the search field can be hit on 24 by 24 pixels", async ({ page }, testInfo) => {
  // WCAG 2.2, 2.5.8: Die Ausnahme für Größen, die der Browser vorgibt, gilt nicht mehr, sobald wir sie setzen.
  await signUp(page, credentialsFor(testInfo));
  const field = page.getByRole("searchbox", { name: "Dateien suchen" });
  for (const [dx, dy] of [
    [-11, 0],
    [11, 0],
    [0, -11],
    [0, 11],
  ] as const) {
    await page.goto("/search?q=Rechnung");
    await expect(field).toHaveValue("Rechnung");
    await field.focus();
    const box = await boxOf(field);
    await page.mouse.click(box.x + box.width - RIGHT_OF_CROSS - 12 + dx, box.y + box.height / 2 + dy);
    await expect(field, `${dx}, ${dy} from its middle`).toHaveValue("");
  }
});
