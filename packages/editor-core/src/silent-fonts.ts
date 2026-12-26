/**
 * Bricht Schriftanfragen ab, auf die gar nichts mehr kommt, weder Daten noch ein Fehler, etwa hinter einem Proxy
 * (#611). Die Engine setzt keine Zeitgrenze (common/Drawings/Externals.js `LoadFontArrayBuffer`) und nahm so lange
 * keine Taste an. Der Abbruch zählt bei ihr wie ein Fehler: Sie fragt noch zweimal, dann gibt engine-errors.ts die
 * Schrift auf.
 */

/** So lange darf es still sein; alle drei Versuche enden vor der Grenze beim Speichern eines PDF (pdf-typing.ts). */
export const FONT_SILENCE_MS = 8_000;

type FontWindow = { XMLHttpRequest: { prototype: XMLHttpRequest } };

/** An ihren Schriftanfragen vermerkt die Engine, für welche Datei sie sind. */
const isForFont = (request: XMLHttpRequest): boolean => "fontFile" in request;

/** Vor dem Öffnen bleibt `isOpen` false: Dort gilt die Zeitgrenze für das ganze Dokument (document.ts). */
export const endSilentFontRequests = (win: FontWindow, isOpen: () => boolean): void => {
  const waiting = new Set<XMLHttpRequest>();
  const timer: { id?: ReturnType<typeof setTimeout> } = {};
  // Eine Uhr für alle: Der Browser lädt nur wenige Dateien zugleich, die übrigen warten still, bis sie dran sind.
  const listenAgain = () => {
    clearTimeout(timer.id);
    if (waiting.size > 0) timer.id = setTimeout(endAll, FONT_SILENCE_MS);
  };
  const endAll = () => {
    if (!isOpen()) return listenAgain();
    const silent = [...waiting];
    waiting.clear();
    for (const request of silent) {
      // Danach kommt auch keine späte Antwort mehr, die Text mit dem Ersatz schon anders gesetzt vorfände.
      request.abort();
      request.onerror?.(new ProgressEvent("error"));
    }
  };
  const { prototype } = win.XMLHttpRequest;
  const send = prototype.send;
  prototype.send = function (body) {
    if (isForFont(this)) {
      waiting.add(this);
      this.addEventListener("readystatechange", listenAgain);
      this.addEventListener("progress", listenAgain);
      this.addEventListener("loadend", () => {
        waiting.delete(this);
        listenAgain();
      });
      listenAgain();
    }
    send.call(this, body);
  };
};
