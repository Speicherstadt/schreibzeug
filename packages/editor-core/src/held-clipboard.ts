/** Kopieren, Ausschneiden und Einfügen für Eingaben, die warten (held-input.ts). */

const isCommand = ({ ctrlKey, metaKey, altKey }: KeyboardEvent) => (ctrlKey || metaKey) && !altKey;

/** Der Buchstabe wie bei der Engine und dem Browser, auch wenn die Tastatur kyrillisch schreibt. */
const letterOf = ({ keyCode, key }: KeyboardEvent) =>
  (keyCode ? String.fromCharCode(keyCode) : key).toLowerCase();

/** Strg+V, Cmd+V oder Umschalt+Einfg: Der Browser macht daraus ein `paste`, und das zählt. */
export const isPaste = (event: KeyboardEvent) =>
  (isCommand(event) && letterOf(event) === "v") || (event.shiftKey && event.key === "Insert");

/**
 * Ob die Taste kopiert oder ausschneidet, auch mit Strg+Einfg und Umschalt+Entf: Das macht sonst der
 * Browser, solange sie gedrückt wird.
 */
export const clipboardKey = (event: KeyboardEvent): "copy" | "cut" | null => {
  if (event.key === "Delete" && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey)
    return "cut";
  if (!isCommand(event) || event.shiftKey) return null;
  if (event.key === "Insert") return "copy";
  return ({ c: "copy", x: "cut" } as const)[letterOf(event)] ?? null;
};

/** Die Daten eines `paste` gelten nur, solange es läuft. */
export const copyOf = (source: DataTransfer): DataTransfer => {
  const copy = new DataTransfer();
  for (const type of source.types) if (type !== "Files") copy.setData(type, source.getData(type));
  for (const file of source.files) copy.items.add(file);
  return copy;
};

/**
 * Ob der Browser jetzt in die Zwischenablage schreiben lässt. Die Engine löscht beim Ausschneiden auch
 * dann, wenn er es ablehnt (common/clipboard_base.js Button_Cut, Copy_New).
 */
export const mayWriteClipboard = (win: Pick<Window, "document" | "navigator">) =>
  win.document.hasFocus() && win.navigator.userActivation?.isActive !== false;

/** common/clipboard_base.js: was sie zuletzt kopiert hat, je Format (c_oAscClipboardDataFormat). */
export type Clipboard = { LastCopyBinary: { type: number; data: string }[] | null };

/** Was die Engine zuletzt kopiert hat, wie sie es beim Einfügen erwartet (_private_onpaste). */
export const lastCopy = (clipboard: Clipboard | undefined): DataTransfer | null => {
  const formats = clipboard?.LastCopyBinary;
  if (!formats?.length) return null;
  const copy = new DataTransfer();
  for (const { type, data } of formats) {
    if (type === 1) copy.setData("text/plain", data);
    if (type === 2) copy.setData("text/html", data);
    if (type === 4) copy.setData("text/x-custom", `asc_internalData2;${data}`);
  }
  return copy;
};
