import { expect, type Page } from "@playwright/test";

/* Was gedruckt wird, für die Tests zu Bildern im PDF (pdf-pictures.spec.ts, svg-pictures.spec.ts). */

type Printed = { pages: number; blue: number; green: number; black: number };

/** Statt des Druckdialogs: wie viele Seiten kommen und wie viel Prozent der ersten blau, grün, schwarz sind. */
export const measurePrint = (page: Page) =>
  page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "pdfViewerEnabled", { get: () => false });
    window.print = () => {
      const sheets = document.querySelectorAll<HTMLImageElement>("#print-pages img");
      const [sheet] = sheets;
      const canvas = Object.assign(document.createElement("canvas"), { width: 400, height: 400 });
      const context = canvas.getContext("2d");
      if (!sheet || !context) return;
      context.drawImage(sheet, 0, 0, 400, 400);
      const { data } = context.getImageData(0, 0, 400, 400);
      const count = { blue: 0, green: 0, black: 0 };
      for (let at = 0; at < data.length; at += 4) {
        const [r, g, b] = [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0];
        if (b > 150 && r < 60 && g < 60) count.blue += 1;
        if (g > 120 && r < 60 && b < 60) count.green += 1;
        if (r + g + b < 60) count.black += 1;
      }
      document.body.dataset.printed = JSON.stringify({
        pages: sheets.length,
        blue: count.blue / 1600,
        green: count.green / 1600,
        black: count.black / 1600,
      });
    };
  });

export const pickFromFile = async (page: Page, item: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
  await page.getByRole("menuitem", { name: item }).click();
};

export const printed = async (page: Page): Promise<Printed> => {
  await page.evaluate(() => delete document.body.dataset.printed);
  await pickFromFile(page, "Drucken");
  await expect(page.locator("body[data-printed]")).toHaveCount(1, { timeout: 30_000 });
  return JSON.parse((await page.locator("body").getAttribute("data-printed")) ?? "");
};
