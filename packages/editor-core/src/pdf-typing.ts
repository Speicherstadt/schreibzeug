/** Ob im PDF gerade jemand schreibt oder nach einem Tipp schreiben kann. */

import { type EngineTexts, errorForPerson, textsOf } from "./engine-texts";
import type { PdfTool } from "./pdf-state";
import { openTextBox } from "./pdf-typed-text-box";
import type { PdfEngineApi, PdfWindow } from "./pdf-types";

/** Ob ein Textfeld zum Anmerken offen ist. */
const isInTextBox = (api: PdfEngineApi): boolean => openTextBox(api.getPDFDoc()) !== null;

/**
 * Ob gerade ein Text- oder Kombifeld ausgefüllt oder in ein Textfeld zum Anmerken getippt wird.
 * Speichern beendet das: `Save` des Renderers verlässt zuerst das Feld (pdf/src/viewer.js
 * CHtmlPage.Save → pdf/src/document.js BlurActiveObject → pdf/src/annotations/freeText.js Blur),
 * und die Tasten danach gehen ins Leere. Tippen ins Feld ändert auch nichts, worauf das Autosave
 * wartet: Der Wert bleibt im Feld, bis es verlassen wird. Kästchen, Knöpfe und Listen sind beim
 * Klick schon übernommen (pdf/src/document.js OnMouseUpField), bei ihnen schneidet Speichern nichts
 * ab. Dieselben Zustände fragt die Engine ab, wenn sie Text markiert (CPDFDoc.SelectAll).
 */
export const isTyping = (win: PdfWindow, api: PdfEngineApi): boolean => {
  const { activeForm } = api.getPDFDoc();
  const { text, combobox } = win.AscPDF.FIELD_TYPES;
  const inForm = activeForm?.IsInForm() === true && [text, combobox].includes(activeForm.GetType());
  return inForm || isInTextBox(api);
};

/**
 * Ob der letzte Tipp etwas zum Hineinschreiben getroffen hat: ein Formularfeld oder ein offenes
 * Textfeld. Beim Formularfeld zählt, was unter dem Finger liegt, nicht ob es schon offen ist: Nach
 * einem Kästchen oder während seine Schrift lädt, öffnet die Engine es erst nach der Berührung
 * (pdf/src/document.js OnMouseDown, canInteract und checkFieldFont). Ebenso verlässt sie ein Textfeld
 * erst danach, solange sie zeichnet; ein Tipp daneben zählt deshalb nicht. Mit einem Werkzeug zum
 * Malen oder Schwärzen öffnet sie keins.
 */
export const canWriteWhereTapped = (win: PdfWindow, api: PdfEngineApi, tool: PdfTool): boolean => {
  if (tool !== "select" && tool !== "hand") return false;
  const { Viewer, mouseDownAnnot } = api.getPDFDoc();
  const field = Viewer.getPageFieldByMouse();
  if (!field) return isInTextBox(api) && Viewer.getPageAnnotByMouse() === mouseDownAnnot;
  const { text, combobox } = win.AscPDF.FIELD_TYPES;
  const type = field.GetType();
  return !field.IsReadOnly() && (type === text || (type === combobox && field.IsEditable?.() === true));
};

/**
 * The characters people type into forms and notes: printable ASCII, German letters and the usual
 * punctuation. The PDF editor finds a font for every new character and loads it while typing; until
 * it is there, the engine drops every further key (common/text_input2.js checkTextInput, onKeyDown),
 * so the second key of a fast typist went missing.
 */
export const TYPED_CHARACTERS =
  " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~" +
  "ÄÖÜäöüß€§°²³µ«»„“”‚‘’–—…•";

/** Loads the fonts for TYPED_CHARACTERS before anyone types, as the picker would on the first key. */
export const preloadTypingFonts = (win: PdfWindow, api: PdfEngineApi): void => {
  win.AscFonts.FontPickerByCharacter.getFontsByString(TYPED_CHARACTERS);
  api.getPDFDoc().checkFonts([], () => {});
};

/** So lange wartet ein Speichern höchstens auf die Schrift; 9 MB brauchen bei 16 Mbit/s etwa 5 s. */
const FONT_LIMIT_MS = 30_000;

/** Will jemand gehen, wartet es nur noch so lange: Nach zehn Sekunden fragt sonst ein Dialog (use-leave-after-save.ts). */
const LEAVING_LIMIT_MS = 5_000;

/** Wo ein Einfügen zurückgestellt ist, bis die Seite gezeichnet ist (pdf-paste.ts); Schriften lädt es erst danach. */
export const postponedPastes = new WeakSet<PdfEngineApi>();

/** So oft sieht auch die Engine nach (common/GlobalLoaders.js check_loaded_list). */
const FONT_POLL_MS = 50;

/** Ob Text ins offene Feld soll, den die Engine erst mit seiner Schrift einträgt. */
const isTextComing = (win: PdfWindow, api: PdfEngineApi): boolean =>
  isTyping(win, api) && (api.FontLoader.isWorking() || postponedPastes.has(api));

/** Ob jemand, der geht, lange genug auf die Schrift gewartet hat. */
const isLeavingOverdue = (since: number | undefined): boolean =>
  since !== undefined && Date.now() >= since + LEAVING_LIMIT_MS;

type TextWaiting = { onHeld: (isHeld: boolean) => void; leavingSince: () => number | undefined };

/**
 * Sagt, ob gerade Text auf seine Schrift wartet: Ist er der erste im Feld, weiß die Engine noch von keiner Änderung.
 * Anfang und Ende des Ladens meldet sie, bevor es gilt (common/apiBase.js sync_StartAction, sync_EndAction). Endet das
 * Warten anders, etwa weil ein Speichern das Feld verlässt, meldet sie nichts; deshalb sieht es so lange selbst nach.
 * Wer geht, wartet nicht länger darauf als das Speichern (`textArrived`).
 */
export const followArrivingText = (
  win: PdfWindow,
  api: PdfEngineApi,
  { onHeld, leavingSince }: TextWaiting,
): void => {
  const state: { isHeld: boolean; timer?: ReturnType<typeof setTimeout> } = { isHeld: false };
  const look = () => {
    clearTimeout(state.timer);
    const isComing = !win.closed && isTextComing(win, api);
    const isHeld = isComing && !isLeavingOverdue(leavingSince());
    if (isHeld !== state.isHeld) onHeld(isHeld);
    state.isHeld = isHeld;
    if (isComing) state.timer = setTimeout(look, FONT_POLL_MS);
  };
  const tell = () => queueMicrotask(look);
  api.asc_registerCallback("asc_onStartAction", tell);
  api.asc_registerCallback("asc_onEndAction", tell);
};

/** Was beim Öffnen fürs Tippen zu tun ist. */
export const prepareTyping = (win: PdfWindow, api: PdfEngineApi, waiting: TextWaiting): void => {
  preloadTypingFonts(win, api);
  followArrivingText(win, api, waiting);
};

/**
 * Wartet, bis im offenen Feld steht, was gerade hineinkam (#655). Fehlt noch eine Schrift, lädt die Engine sie und
 * trägt erst danach ein, was getippt (common/text_input2.js checkTextInput) oder eingefügt ist (word/api.js
 * pre_Paste), im selben Schritt, in dem `isWorking` endet. Speichern verlässt das Feld (`isTyping`), und der Text
 * fände dann keins mehr. Kommt die Schrift nicht rechtzeitig, scheitert das Speichern, statt ihn zu verlieren:
 * Das Feld bleibt offen und bekommt ihn noch. Geht jemand (`leavingSince`), speichert es ohne ihn, was sonst da ist:
 * Mit dem Editor wäre auch das weg.
 */
export const textArrived = async (
  win: PdfWindow,
  api: PdfEngineApi,
  options: { texts?: EngineTexts },
  leavingSince: () => number | undefined = () => undefined,
): Promise<void> => {
  const end = Date.now() + FONT_LIMIT_MS;
  while (!win.closed && isTextComing(win, api)) {
    if (isLeavingOverdue(leavingSince())) return;
    if (Date.now() >= end) throw errorForPerson(textsOf(options).fontStillLoading);
    await new Promise((resolve) => setTimeout(resolve, FONT_POLL_MS));
  }
};
