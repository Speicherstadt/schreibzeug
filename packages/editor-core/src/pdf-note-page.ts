import { replacing } from "./cut-after-write";
import type { CommentApi } from "./engine-types";
import type { PdfDocument, PdfEngineApi } from "./pdf-types";
import { createStore } from "./store";

/**
 * Legt an, als wäre kein Link angeklickt. Die Engine schriebe den Text sonst in den Link statt auf die Seite, und
 * in der gespeicherten Datei fehlte die Notiz (pdf/src/document.js AddComment, Zweig `mouseDownAnnot`).
 */
const withoutLink = <R>(pdf: Pick<PdfDocument, "mouseDownAnnot">, add: () => R): R =>
  pdf.mouseDownAnnot?.IsLink() ? replacing(pdf, "mouseDownAnnot", null, add) : add();

/**
 * Die Seite, zu der eine neue Notiz gehört. Die Engine nimmt die, die beim Anlegen am letzten Punkt des Zeigers
 * liegt (pdf/src/document.js AddComment). Bis dahin hat die Kommentarspalte die Seiten verkleinert, und dort liegt
 * oft eine andere. Hier zählt die Seite in dem Moment, in dem jemand die Notiz beginnt.
 */
export const createNotePage = (api: Pick<PdfEngineApi, "getPDFDoc">) => {
  // Der Eintrag statt der Nummer: Wer inzwischen Seiten löscht oder einfügt, verschiebt die Nummern.
  const chosen = createStore<object | null>(null);
  const viewer = () => api.getPDFDoc().Viewer;
  return {
    /** Merkt sich diese Seite, sonst die gelesene. */
    choose: (page = viewer().pagesInfo.pages[viewer().currentPage]) => chosen.set(() => page ?? null),
    /** Die Seite an diesem Punkt des Frames. */
    at: ({ x, y }: { x: number; y: number }): object | undefined => {
      const found = viewer().getPageByCoords(x, y);
      return found ? viewer().pagesInfo.pages[found.index] : undefined;
    },
    /** Legt neue Notizen auf der gemerkten Seite an; gibt es sie nicht mehr, auf der gelesenen. */
    adding: (comments: CommentApi): CommentApi => ({
      ...comments,
      asc_addComment: (data) => {
        const { pagesInfo, currentPage } = viewer();
        const kept = pagesInfo.pages.findIndex((page) => page === chosen.get());
        const index = kept < 0 ? currentPage : kept;
        return replacing(
          viewer(),
          "getPageByCoords",
          () => ({ index, x: 0, y: 0 }),
          () => withoutLink(api.getPDFDoc(), () => comments.asc_addComment(data)),
        );
      },
    }),
  };
};

export type NotePage = ReturnType<typeof createNotePage>;
