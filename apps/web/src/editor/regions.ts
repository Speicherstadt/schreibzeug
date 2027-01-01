/**
 * F6 and Umschalt+F6: from the document to the menus, the toolbar and back, as Word and LibreOffice do, and in a
 * spreadsheet to its tabs as well; in the document Tab is a tab or the next cell, so this is the keyboard's way out. A part that
 * is not shown is passed over. In a narrow window menus and toolbar are folded away; there the button
 * that unfolds them, "Werkzeuge", takes their place.
 */

type Shown = (element: HTMLElement) => boolean;

const isShown: Shown = (element) => element.getClientRects().length > 0;

/** Focuses the part's stop for Tab (a roving toolbar's current button), else its first button. */
const focusPart = (part: HTMLElement | null): boolean => {
  if (!part) return false;
  // A button that was the stop and turned disabled keeps its tabindex="0" (roving-toolbar.ts).
  const target =
    part.querySelector<HTMLElement>('button[tabindex="0"]:not(:disabled)') ??
    part.querySelector<HTMLElement>("button:not(:disabled)");
  if (!target) return false;
  // Die Tasten gehen an den Frame der Engine; nach einem Mausklick auf der Seite gilt dort sonst weiter die
  // Maus, und der Browser zeigt keinen Ring.
  target.focus({ focusVisible: true });
  return true;
};

/**
 * Moves the focus `step` parts on: 0 the menu bar or "Werkzeuge", 1 the first toolbar, 2 the sheet tabs, 3 the
 * document, where `focusDocument` puts it.
 */
export const moveRegion = (
  root: Document,
  step: 1 | -1,
  focusDocument: () => void,
  shown: Shown = isShown,
): void => {
  const firstShown = (selector: string) =>
    [...root.querySelectorAll<HTMLElement>(selector)].find(shown) ?? null;
  // Nach einem Ausfall der Engine steht ein Hinweis anstelle der Werkzeugleiste (engine-failed-notice.tsx).
  const toolbar = firstShown('[role="toolbar"], [data-region="notice"]');
  // Die Kopfzeile hat die Menüleiste zweimal, für breite Fenster und unter „Werkzeuge“ (editor-header.tsx).
  const menus = firstShown('[role="menubar"]') ?? (toolbar ? null : firstShown('[data-region="tools"]'));
  const sheets = firstShown('[data-region="sheets"]');
  const parts = [
    () => focusPart(menus),
    () => focusPart(toolbar),
    () => focusPart(sheets),
    () => {
      focusDocument();
      return true;
    },
  ];
  const active = root.activeElement;
  const inPart = [menus, toolbar, sheets].findIndex((part) => part?.contains(active));
  const current = inPart === -1 ? parts.length - 1 : inPart;
  for (let i = 1; i <= parts.length; i++) {
    const next = (current + step * i + parts.length * 2) % parts.length;
    if (parts[next]?.()) return;
  }
};
