import { leaveField } from "./pdf-context-menu";
import type { PdfEngineApi, PdfFile, PdfWindow } from "./pdf-types";

export type PageCommands = {
  /** The pages selected in the thumbnails, or the page in view when none is, from 0. */
  selected: () => number[];
  /** Turns the selected pages clockwise by 90 degrees, or the other way. */
  rotate: (direction?: "right" | "left") => void;
  /** Removes the selected pages; false when that would leave no page or the engine refuses. */
  remove: () => boolean;
  /** A blank page before or after the page in view. */
  addBlank: (where: "before" | "after") => void;
  /** Puts the pages of another PDF after the page in view, or at the end. */
  append: (pdf: Uint8Array, where: "after" | "end") => void;
  /** The selected pages as a PDF of their own, with what was changed on them. */
  extract: () => Uint8Array;
  /**
   * The page, from 0, drawn at this resolution without its rotation, as the file has it (no
   * annotations); null for a page that is not in the file yet, as a blank one added.
   */
  render: (page: number, dpi: number) => HTMLCanvasElement | null;
  goTo: (page: number) => void;
};

/**
 * drawingfile.wasm draws the page into pixels (pdf/src/file.js `CFile.getPage`: `getPagePixmap`,
 * white behind it). Page sizes are in pixels at the page's Dpi (viewer.js reads them so).
 */
const renderPage = (file: PdfFile, page: number, dpi: number): HTMLCanvasElement | null => {
  const info = file.pages[page];
  if (!info) return null;
  const scale = dpi / info.Dpi;
  return file.getPage(page, Math.round(info.W * scale), Math.round(info.H * scale), true, 0xffffff);
};

/**
 * Pages: turned, added, removed (pdf/api.js), and moved between files the way pages are copied and
 * pasted in web-apps' thumbnails (pdf/src/document.js GetPagesBinary and, in InsertContent,
 * MergePagesBinary).
 */
export const createPageCommands = (win: PdfWindow, api: PdfEngineApi): PageCommands => {
  const selected = () => {
    const pages = api.getSelectedPages();
    return pages.length > 0 ? [...pages].sort((a, b) => a - b) : [api.getCurrentPage()];
  };
  return {
    selected,
    rotate: (direction = "right") => {
      leaveField(api);
      api.asc_RotatePage(direction === "right" ? 90 : -90, selected());
    },
    remove: () => {
      const pages = selected();
      if (pages.length >= api.getCountPages() || !api.asc_CanRemovePages(pages)) return false;
      leaveField(api);
      api.asc_RemovePage(pages);
      return true;
    },
    addBlank: (where) => {
      leaveField(api);
      api.asc_AddPage(api.getCurrentPage() + (where === "after" ? 1 : 0));
    },
    append: (pdf, where) => {
      const doc = api.getPDFDoc();
      leaveField(api);
      const position = where === "end" ? api.getCountPages() : api.getCurrentPage() + 1;
      try {
        doc.DoAction(
          () => doc.MergePagesBinary(position, pdf),
          win.AscDFH.historydescription_Pdf_AddPage,
          doc,
        );
      } finally {
        // Zur Sicherheit: Bliebe das nach einem Fehler stehen, meldete die Engine keine neuen Kommentare
        // mehr (pdf/src/document.js private_AddAnnotsByInfo, CheckComment).
        doc.Viewer.IsOpenAnnotsInProgress = false;
      }
    },
    extract: () => api.getPDFDoc().GetPagesBinary(selected(), false),
    render: (page, dpi) => renderPage(api.getPDFDoc().Viewer.file, page, dpi),
    goTo: (page) => api.goToPage(page),
  };
};
