import { expect, type Page } from "@playwright/test";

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

/**
 * Der bisher getippte Text eines Formularfelds, was im offenen Feld markiert ist, ob die Engine auf
 * eine Sperre vom Relay wartet, ob sie Klicks annimmt, ob dieses Feld offen ist und ob ihre Eingabe die Tasten bekommt (pdf/api.js getPDFDoc, pdf/src/document.js
 * GetField und GetSelectedText, pdf/src/forms/text.js GetValue, common/CollaborativeEditingBase.js
 * Get_GlobalLock, pdf/src/viewer.js canInteract, common/text_input2.js); nur für Tests.
 */
export const fieldState = async (page: Page, name: string) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate((fieldName) => {
    const doc = (
      window as unknown as {
        Asc: {
          editor: {
            getPDFDoc(): {
              activeForm: { GetFullName(): string; GetValue(): string } | null;
              GetField(name: string): { GetValue(): string } | null;
              GetSelectedText(clear: boolean, options: object): string | undefined;
              CollaborativeEditing: { Get_GlobalLock(): boolean };
              Viewer: { canInteract(): boolean };
            };
          };
        };
      }
    ).Asc.editor.getPDFDoc();
    // Ein Feld kann aus mehreren gleichen Namens bestehen (ISO 32000-1, 12.7.3.1, Kids); getippt wird
    // in das aktive.
    const active = doc.activeForm?.GetFullName() === fieldName ? doc.activeForm : null;
    const field = active ?? doc.GetField(fieldName);
    return {
      text: field?.GetValue(),
      waiting: doc.CollaborativeEditing.Get_GlobalLock(),
      selected: doc.GetSelectedText(false, {}) ?? "",
      clickable: doc.Viewer.canInteract(),
      open: active !== null,
      focused: document.activeElement?.id === "area_id",
    };
  }, name);
};

/**
 * Tippt Taste für Taste in das Formularfeld mit dem Fokus. Gemeinsam bearbeitet holt jede Taste die
 * Sperre des Felds vom Relay, und die Engine verwirft jede Taste, die vor der Antwort kommt
 * (word/Editor/CollaborativeEditing.js OnEnd_CheckLock, das pdf/src/CollaborativeEditing.js erbt;
 * docs/pdf.md „Together“); deshalb wartet die nächste Taste, bis die letzte im Feld steht und die
 * Antwort da ist. Es fragt oft nach statt zunehmend seltener, damit die Tasten so schnell folgen,
 * wie das Relay es zulässt. `before` steht schon im Feld, vor dem Cursor.
 */
export const typeIntoField = async (page: Page, name: string, text: string, before = "") => {
  for (const [index, key] of [...text].entries()) {
    await page.keyboard.type(key);
    await expect
      .poll(() => fieldState(page, name), { intervals: [20] })
      .toMatchObject({ text: before + text.slice(0, index + 1), waiting: false });
  }
};
