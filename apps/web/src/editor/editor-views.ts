import type { ComponentType } from "react";
import type { EditorOf } from "../lib/format";
import { PdfView } from "./pdf-view";
import type { EditorViewProps } from "./props";
import { SheetView } from "./sheet-view";
import { SlideView } from "./slide-view";
import { WordView } from "./word-view";

/** The editor view for each editor (lib/format.ts editorOf); text files have a page of their own. */
export const VIEWS: Record<Exclude<EditorOf, "text">, ComponentType<EditorViewProps>> = {
  word: WordView,
  sheet: SheetView,
  slide: SlideView,
  pdf: PdfView,
};
