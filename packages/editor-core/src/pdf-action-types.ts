/** Die Aktionen eines PDFs, wie die Engine sie führt; was daraus wird, steht in pdf-actions.ts. */

/** pdf/src/forms/formActions.js: was ein Klick auf einen Link oder Knopf auslöst. */
export interface PdfAction {
  Do(...args: unknown[]): unknown;
  /** Wodurch sie ausgelöst wurde (`PDF_TRIGGERS_TYPES`). */
  GetTriggerType(): number;
}

/** pdf/src/document.js `CActionQueue`: arbeitet die Aktionen eines Klicks nacheinander ab. */
export interface PdfActionQueue {
  curAction: PdfAction | null;
  IsInProgress(): boolean;
  /** Beginnt die nächste Aktion oder beendet die Warteschlange. */
  Continue(): void;
}

/** Was `AscPDF` dazu mitbringt (pdf/src/forms/formActions.js). */
export type PdfActionClasses = {
  /** Wodurch eine Aktion ausgelöst wird. */
  PDF_TRIGGERS_TYPES: Record<"MouseUp" | "MouseDown", number>;
} & Partial<
  Record<
    "CActionGoTo" | "CActionNamed" | "CActionURI" | "CActionHideShow" | "CActionReset",
    { prototype: PdfAction }
  >
>;
