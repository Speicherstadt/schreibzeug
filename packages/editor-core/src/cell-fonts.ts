/** cell/api.js: lädt Schriften und ruft danach auf, was darauf wartet. */
export type FontLoadingApi = {
  _loadFonts(fonts: unknown, callback: () => void): void;
  /** Was auf die Schriften wartet, die gerade laden; sonst undefined (asyncFontsDocumentEndLoaded). */
  asyncMethodCallback: (() => void) | undefined;
};

/**
 * Lässt nichts fallen, was schon auf eine Schrift wartet. Die Engine merkt sich nur eins: Wer eine Schriftart oder ein
 * Zahlenformat wählt oder ein Blatt umbenennt, während die Formelleiste auf die Schrift für ein 野 wartet, verdrängte
 * deren Text, und sie nahm bis zum Neuladen keinen mehr an (cell/view/CellEditorView.js _onInputTextArea, `loadFonts`).
 */
export const keepWaitingForFonts = (api: FontLoadingApi): void => {
  const loadFonts = api._loadFonts;
  api._loadFonts = (fonts, callback) => {
    const waiting = api.asyncMethodCallback;
    const both = () => {
      waiting?.();
      callback.call(api);
    };
    loadFonts.call(api, fonts, waiting ? both : callback);
  };
};
