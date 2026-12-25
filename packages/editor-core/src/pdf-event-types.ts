import type { CommentEventArgs, CommonEventArgs } from "./engine-types";

/** pdf/api.js `CPdfContextMenuData` */
export interface PdfContextMenuArgs {
  /** `c_oAscPdfContextMenuTypes`: Common 0, Thumbnails 1. */
  get_Type(): number;
  get_X(): number;
  get_Y(): number;
  get_PageNum(): number;
}

/** Events of the PDF editor (pdf/api.js, pdf/src/document.js, pdf/src/viewer.js `sendEvent`). */
export type PdfEventArgs = CommonEventArgs &
  CommentEventArgs & {
    asc_onCountPages: [count: number];
    /** The page in view, from 0. */
    asc_onCurrentPage: [page: number];
    asc_onZoomChange: [percent: number];
    asc_onCanUndo: [canUndo: boolean];
    asc_onCanRedo: [canRedo: boolean];
    /** common/apiBase.js sync_setSearchCurrent: which match is selected (from 0) and how many there are. */
    asc_onSetSearchCurrent: [current: number, total: number];
    /** A marker tool (highlight, underline, strikeout) switched on or off: its annotation type. */
    asc_onMarkerFormatChanged: [type: number | undefined, on: boolean];
    /** pdf/api.js SetRedactTool */
    asc_onRedactState: [on: boolean];
    /** pdf/api.js: drawing a shape annotation started or ended. */
    asc_onStartAddShapeChanged: [on: boolean];
    asc_onContextMenu: [data: PdfContextMenuArgs];
    /** Ein Klick auf einen Link; die Engine wartet, bis eine der beiden Antworten kommt (pdf-actions.ts). */
    asc_onOpenLinkPdfForm: [url: string, open: () => void, decline: () => void];
  };
