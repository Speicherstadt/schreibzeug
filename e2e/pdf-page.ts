import type { Page } from "@playwright/test";

/**
 * Wo ein Punkt der ersten Seite eines PDFs (A4, in PDF-Punkten von links unten) im Fenster ist, in der
 * breiten Ansicht: Die Seite füllt die Breite rechts neben der Vorschau der Seiten (180 px, die Seite
 * des Frames), mit 20 px Rand und links vom 14 px breiten Rollbalken (pdf/src/viewer.js).
 */
export const pagePoint = async (page: Page, x: number, y: number) => {
  const box = await page.getByTestId("engine-frame").boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  const scale = (box.width - 180 - 40 - 14) / 595;
  return { x: box.x + 180 + 20 + x * scale, y: box.y + 20 + (842 - y) * scale };
};

/** Ob in ein Formularfeld getippt wird (pdf/src/document.js activeForm, IsInForm); nur für Tests. */
export const isInField = async (page: Page): Promise<boolean> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    type PdfDoc = { activeForm: { IsInForm(): boolean } | null };
    const { Asc } = window as unknown as { Asc: { editor: { getPDFDoc(): PdfDoc } } };
    return Asc.editor.getPDFDoc().activeForm?.IsInForm() === true;
  });
};
