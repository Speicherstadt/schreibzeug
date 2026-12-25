import type { PdfScriptAction } from "./document-scripts";
import type {
  CommentApi,
  CommentEventArgs,
  CommonEventArgs,
  EngineApiBase,
  EngineColor,
  EngineCommentData,
  EngineWindow,
  FindApi,
  ViewApi,
} from "./engine-types";
import type { PdfActionClasses, PdfActionQueue } from "./pdf-action-types";
import type { PdfAnnotationInfo, PdfAnswer, PdfAnswered, PdfAnsweredKind } from "./pdf-note-types";
import type { PdfRenderer } from "./pdf-renderer-types";
import type { ResizeApi } from "./pdf-zoom";

/**
 * The part of the PDF editor's API that Schreibzeug uses, typed by hand like engine-types.ts. The
 * editor is `PDFEditorApi` (sdkjs pdf/api.js), built into the text-document bundle; every member is
 * named after its source.
 */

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

/** common/apiCommon.js `asc_CStroke`: the pen of a shape or ink annotation. */
export interface EngineStroke {
  put_type(type: number): void;
  put_color(color: EngineColor): void;
  put_width(width: number): void;
  put_transparent(alpha: number): void;
  asc_putPrstDash(dash: number): void;
}

/** pdf/src/annotations/base.js and ink.js: the calls an ink signature needs (pdf-signature.ts). */
export interface PdfAnnotation {
  SetBorderWidth(width: number): void;
  SetBorderStyle(style: number): void;
  /** RGB from 0 to 1. */
  SetBorderColor(rgb: number[]): void;
  /** Ink only: the strokes as flat [x, y, x, y, …] in page points from the top left. */
  SetInkPoints(paths: number[][]): void;
}

/** pdf/src/viewer.js `CHtmlPage`, as far as placing a stamp reads it. */
export interface PdfViewer {
  currentPage: number;
  getPageRotate(page: number): number;
  /** The part of the page in view, as fractions of its width and height. */
  getViewingRect(page: number): { x: number; y: number; r: number; b: number };
  /**
   * Das Formularfeld unter dem letzten Klick oder Tipp, falls eins; es muss noch nicht offen sein.
   * `IsEditable` hat nur das Kombifeld: ob man auch frei hineinschreiben darf (pdf/src/forms/combobox.js).
   */
  getPageFieldByMouse(): { GetType(): number; IsReadOnly(): boolean; IsEditable?(): boolean } | null;
  /** Die Anmerkung unter dem letzten Klick oder Tipp, falls eine; dasselbe Objekt wie `mouseDownAnnot`. */
  getPageAnnotByMouse(): PdfDocument["mouseDownAnnot"];
  /** Was nach dem nächsten Zeichnen laufen soll, etwa ein zurückgestellter Klick (pdf-paint.ts). */
  onAfterPaintCallback: Array<() => void>;
  /** Ruft das nach jedem Zeichnen ab. */
  afterPaintCallbacks: () => void;
  file: PdfFile;
  /** Die Vorschau der Seiten (pdf/src/thumbnails.js); `isInFocus`, wenn Tasten dort gelten. */
  thumbnails?: { isInFocus: boolean };
  /** Ob gerade Anmerkungen eingelesen werden; solange meldet die Engine keine neuen Kommentare. */
  IsOpenAnnotsInProgress: boolean;
  /** Ob die Maustaste auf den Seiten gedrückt ist. */
  isMouseDown: boolean;
  /** Rollt beim Markieren weiter, wenn die Maus neben den Seiten ist; die Engine ruft es im Takt auf. */
  selectWheel: () => void;
}

/** pdf/src/file.js `CFile`: the file as drawingfile.wasm reads it. */
export interface PdfFile {
  /** The pages, without their rotation, in pixels at Dpi (pdf/src/viewer.js). */
  pages: Array<{ W: number; H: number; Dpi: number }>;
  /** Ob Text der Seite markiert ist. */
  isSelectionUse(): boolean;
  /** The page drawn at this size; null when it is not in the file (a page added since). */
  getPage(
    page: number,
    width: number,
    height: number,
    noCache: boolean,
    background: number,
  ): HTMLCanvasElement | null;
}

/** Ein Verlauf der Engine (word/Editor/History.js, pdf/src/history/history.js). */
export interface PdfHistory {
  Can_Undo(): boolean;
  Can_Redo(): boolean;
  Clear_Redo(): void;
  /** Dazwischen hält er nichts fest. */
  TurnOff(): void;
  TurnOn(): void;
  /** Wie oft er gerade abgeschaltet ist; er hält nur etwas fest, solange das 0 ist. */
  TurnOffHistory: number;
}

/** Was im PDF ausgewählt ist (common/Drawings/CommonController.js, pdf/src/GraphicObjects.js). */
export interface PdfSelection {
  /**
   * `IsForm` haben Felder, Anmerkungen und Zeichnungen (pdf/src/forms/base/base.js, annotations/base.js,
   * drawings/drawingPrototype.js), `IsTextMarkup` nur Anmerkungen; `transform` ist die Lage auf der Seite,
   * nicht jedes Objekt hat eine (pdf-selection.ts).
   */
  selectedObjects: Array<{ IsForm(): boolean; IsTextMarkup?(): boolean; transform?: object }>;
  /** Der Rahmen um die Auswahl; mit `true` auch, während in einem Objekt getippt wird. */
  getSelectedObjectsBounds: (inText?: boolean) => object | null;
}

/** Wo die Maus oder der Finger ist, im Fenster des Frames (common/Drawings/WorkEvents.js global_mouseEvent). */
export type MousePosition = { X: number; Y: number };

/** The PDF document behind the editor (pdf/src/document.js `CPDFDoc`). */
export interface PdfDocument {
  Viewer: PdfViewer;
  GetActionsQueue(): PdfActionQueue;
  /** Das Formularfeld mit diesem Namen, falls es eines gibt. */
  GetField(name: string): object | null | undefined;
  /** Setzt diese Felder zurück, alle außer diesen, oder ohne Namen alle. */
  ResetForms(names: string[], allExcept: boolean): void;
  /** Der Verlauf, den auch die anderen bekommen, und der des offenen Felds (pdf-history.ts). */
  History: PdfHistory;
  LocalHistory: PdfHistory;
  /** Schreibt wieder in den gemeinsamen Verlauf und leert den des Felds. */
  SetGlobalHistory(): void;
  /** Schreibt in den Verlauf des offenen Felds, den die anderen nicht bekommen. */
  SetLocalHistory(): void;
  /** Verlässt das offene Formularfeld wie nach Enter und übernimmt, was darin steht. */
  EnterDownActiveField(): void;
  /** Verlässt das Feld oder Textfeld, in das geschrieben wird, und übernimmt, was darin steht. */
  BlurActiveObject(): void;
  CollaborativeEditing: {
    /** Ob einer der schon gesendeten eigenen Schritte zurückzunehmen ist. */
    CanUndo(): boolean;
    /** Ob die Engine auf das Relay wartet; so lange nimmt sie nichts an. */
    Get_GlobalLock(): boolean;
    Is_SingleUser(): boolean;
    /** Spielt ein, was andere geändert haben (pdf/src/CollaborativeEditing.js). */
    Apply_Changes(done?: () => void): void;
    /** Spielt genau das ein (common/CollaborativeEditingBase.js), innerhalb von `Apply_Changes`. */
    Apply_OtherChanges(): void;
  };
  /** Der Schritt zurück hinter `Undo` (pdf/api.js). */
  DoUndo(): void;
  /** Nimmt den letzten Schritt zurück, den das Relay abgelehnt hat. */
  Document_Undo(): void;
  /** Welche Aktion zuletzt lief (common/HistoryCommon.js historydescription_…). */
  GetActionDescription(): number;
  GetController(): PdfSelection;
  /** Ein Klick im Fenster des Frames; `mouse` ist die Maus der Engine, die weiterläuft (pdf/src/viewer.js). */
  OnMouseDown(x: number, y: number, mouse: MousePosition): void;
  OnMouseUp(x: number, y: number, mouse: MousePosition): void;
  /**
   * Das Formularfeld, in das geklickt wurde, falls eins (pdf/src/document.js); `IsInForm`, solange
   * es ausgefüllt wird (pdf/src/forms/base/base.js). `IsPassword` haben nur Textfelder
   * (pdf/src/forms/text.js).
   */
  activeForm: {
    IsInForm(): boolean;
    GetType(): number;
    IsPassword?(): boolean;
    /** Ob beim Verlassen zu übernehmen ist, was im Feld steht (pdf/src/forms/base/base.js). */
    IsNeedCommit(): boolean;
    SetNeedCommit(isNeeded: boolean): void;
    /** Ersetzt den Text, wenn sich der Wert ändert; nur Text- und Kombifeld. */
    UpdateDisplayValue?(text: string): void;
    /** Setzt den Text einer gewählten Option, auch beim Einspielen; nur Kombifeld. */
    SelectOption?(index: number): void;
    /** Zeigt wieder den Wert des Felds; danach ist nichts mehr zu übernehmen. */
    UndoNotAppliedChanges(): void;
    /** Sein Text; der Cursor ans Ende, ohne etwas zu markieren (pdf/src/forms/textBoxContent.js). */
    GetDocContent(): { MoveCursorToEndPos(select: boolean): void };
  } | null;
  /** Die Anmerkungen aller Seiten; `GetApIdx` ist ihre Nummer in der Datei (`AP.i`), undefined bei neuen. */
  annots: Array<{ _contents?: string | null | undefined; GetApIdx(): number | undefined }>;
  /**
   * Die Anmerkung, in die geklickt wurde oder die eben entstand, falls eine. `IsInTextBox` heißt nur
   * beim Textfeld (`IsFreeText`), dass es zum Tippen offen ist (pdf/src/annotations/freeText.js);
   * Formen erben eine andere Fassung (pdf/src/drawings/drawingPrototype.js), Notizen keine.
   */
  mouseDownAnnot: {
    IsTextMarkup(): boolean;
    IsFreeText(): boolean;
    IsInTextBox?(): boolean;
    GetContents(): string | undefined;
  } | null;
  /** Meldet die Kommentare einer Anmerkung mit asc_onAddComment (pdf/src/document.js). */
  CheckComment(annotation: object): void;
  /** Was im offenen Feld markiert ist, sonst auf den Seiten (pdf/src/document.js); `false`: auch mehrzeilig. */
  GetSelectedText(clearText: false, options: Record<string, never>): string | undefined;
  /** Die Anmerkung mit dieser Kennung, falls sie im PDF steht (pdf/src/document.js). */
  GetAnnotById(id: string): object | undefined;
  AddAnnotByProps(props: Record<string, unknown>): PdfAnnotation;
  GetPagesCount(): number;
  /**
   * Loads the fonts by name and those the character picker has collected; true when all are there
   * already, otherwise the callback follows once they are.
   */
  checkFonts(names: string[], callback: () => void): boolean;
  /** One step of the history: the action, its description (AscDFH), `this` for it. */
  DoAction(action: () => void, description: number, self: unknown): void;
  /** Puts the pages of another PDF in at this position, from 0 (pages pasted in the thumbnails). */
  MergePagesBinary(position: number, pdf: Uint8Array): void;
  /** These pages, from 0, as a PDF of their own with the changes made to them; base64 unless false. */
  GetPagesBinary(pages: number[], base64: false): Uint8Array;
}

/** Worin die Engine das Kopierte sammelt, je Format (common/clipboard_base.js `pushData`). */
export type EngineClipboard = { pushData(format: number, data: string): void };

export interface PdfEngineApi extends EngineApiBase<PdfEventArgs>, CommentApi, ViewApi, FindApi {
  /** Legt das Ausgewählte in diesen Formaten (`c_oAscClipboardDataFormat`) in die Zwischenablage. */
  asc_CheckCopy(clipboard: EngineClipboard, formats: number): void;
  /** Löscht das Ausgewählte, nachdem es kopiert ist. */
  asc_SelectionCut(): void;
  WordControl: ResizeApi["WordControl"];
  /** Selects the match with this id, from 0. */
  asc_SelectSearchElement(id: number): void;
  /** common/apiBase.js: marks all matches, or takes the marks away. */
  asc_selectSearchingResults(show: boolean): void;
  getPDFDoc(): PdfDocument;
  getDocumentRenderer(): PdfRenderer;
  getCountPages(): number;
  getCurrentPage(): number;
  goToPage(page: number): void;
  /** The pages selected in the thumbnails, from 0. */
  getSelectedPages(): number[];
  /** Rotates the pages by the angle, in degrees, clockwise. */
  asc_RotatePage(angle: number, pages: number[]): void;
  asc_RemovePage(pages: number[]): void;
  asc_CanRemovePages(pages: number[]): boolean;
  /** A blank page at this position, from 0. */
  asc_AddPage(position: number): void;
  /**
   * A marker tool on the selected text: the annotation type and colour, or off (`value` false).
   * pdf/api.js SetMarkerFormat(nType, value, opacity, r, g, b).
   */
  SetMarkerFormat(
    type: number | undefined,
    value: boolean,
    opacity?: number,
    r?: number,
    g?: number,
    b?: number,
  ): void;
  /** Starts drawing a shape annotation with this pen, or stops (type ""). */
  StartAddAnnot(type: number | "", pen: EngineStroke | undefined, apply: boolean): void;
  /** A text box annotation on the current page (`FREE_TEXT_INTENT_TYPE`). */
  AddFreeTextAnnot(intent: number): void;
  /** Marks text or areas to black out; ApplyRedact blacks them out in the file. */
  SetRedactTool(on: boolean): void;
  ApplyRedact(): void;
  HasRedact(): boolean;
  /** common/apiBase.js: freehand drawing with this pen, until asc_StopInkDrawer. */
  asc_StartDrawInk(pen: EngineStroke): void;
  asc_StopInkDrawer(): void;
  /** word/api.js: "select" selects text and objects, "hand" moves the page. */
  asc_setViewerTargetType(type: "select" | "hand"): void;
  Undo(): void;
  Redo(): void;
  Resize(): void;
  asc_showComments(): void;
  SetUnchangedDocument(): void;
  /** The user the document was opened for (asc_CUserInfo). */
  User: { asc_getUserName(): string };
  /** common/apiBase.js: `c_oAscRestrictionType`; View keeps the page content and form design fixed. */
  asc_setRestriction(restriction: number): void;
}

/** Aktionen, deren Kürzel Schreibzeug im PDF herausnimmt (word/apiDefines.js, shortcuts.ts). */
export type PdfShortcut =
  | "Bold"
  | "Italic"
  | "Underline"
  | "Strikeout"
  | "Superscript"
  | "Subscript"
  | "IncreaseFontSize"
  | "DecreaseFontSize"
  | "LeftPara"
  | "CenterPara"
  | "RightPara"
  | "JustifyPara"
  | "InsertEquation"
  | "Indent"
  | "UnIndent";

/** The PDF editor's frame (engine/frame/editor/pdf/main). */
export interface PdfWindow extends EngineWindow {
  AscCommon: EngineWindow["AscCommon"] & {
    /** common/apiCommon.js: the name of a new annotation. */
    CreateGUID(): string;
    /** common/Drawings/WorkEvents.js: der letzte Druck oder das letzte Loslassen einer Taste. */
    global_mouseEvent: { Button: number };
    g_mouse_button_right: number;
    /** Der Verlauf, in den die Engine gerade schreibt: der des Dokuments oder der des offenen Felds. */
    History: PdfHistory;
    /** common/TableId.js: vergibt die Kennungen neuer Objekte, solange es nicht abgeschaltet ist. */
    g_oTableId: { m_bTurnOff: boolean };
    /** common/clipboard_base.js */
    c_oAscClipboardDataFormat: { Text: number; Html: number };
  };
  Asc: EngineWindow["Asc"] & {
    PDFEditorApi: new (config: Record<string, unknown>) => PdfEngineApi;
    asc_CCommentDataWord: new (data: null) => EngineCommentData;
    asc_CStroke: new () => EngineStroke;
    /** common/commonDefines.js */
    c_oAscStrokeType: { STROKE_COLOR: number };
    /** common/commonDefines.js `c_oDashType` */
    c_oDashType: { solid: number };
    c_oAscPdfContextMenuTypes: { Thumbnails: number };
    /** word/apiDefines.js, das der PDF-Editor mitbenutzt (configs/word.json) */
    c_oAscDocumentShortcutType: Record<PdfShortcut, number>;
    /** common/commonDefines.js */
    c_oAscRestrictionType: { View: number };
  };
  /** common/HistoryCommon.js */
  AscDFH: {
    historydescription_Pdf_AddPage: number;
    historydescription_Pdf_AddAnnot: number;
    historydescription_Pdf_RemoveComment: number;
  };
  /** common/libfont: the font picker that finds a font for each character typed. */
  AscFonts: {
    FontPickerByCharacter: { getFontsByString(text: string): void; getFontBySymbol(char: number): string };
  };
  /** pdf/src/defines.js, pdf/src/annotations/freeText.js */
  AscPDF: Record<`CAnnotation${PdfAnsweredKind}`, { prototype: PdfAnswered }> & {
    ANNOTATIONS_TYPES: Record<
      "Text" | "FreeText" | "Highlight" | "Underline" | "Strikeout" | "Square" | "Circle" | "Line" | "Ink",
      number
    >;
    /** pdf/src/defines.js */
    BORDER_TYPES: { solid: number };
    /** pdf/src/defines.js: die Felder mit Text zum Tippen. */
    FIELD_TYPES: { text: number; combobox: number };
    FREE_TEXT_INTENT_TYPE: { freeText: number };
    /** pdf/src/annotations/base.js: ein Datum der Datei („D:2026…“); null, wenn es nicht zu lesen ist. */
    ParsePDFDate(date: string | undefined): { getTime(): number | undefined } | null;
    /** pdf/src/annotations/text.js: der Prüfstatus einer Notiz, in der Datei selbst eine Antwort. */
    TEXT_ANNOT_STATE_MODEL: { Marked: number; Review: number };
    /** pdf/src/annotations/text.js: Notiz und Antwort; ohne Text meldet sie nichts. */
    CAnnotationText: { prototype: PdfAnswer };
    /** pdf/src/annotations/text.js: der Stand einer Notiz; „erledigt“ heißen Accepted und Completed. */
    TEXT_ANNOT_STATE: Record<"Accepted" | "Completed" | "None" | "Unknown", number>;
    CPDFDoc: {
      prototype: PdfDocument & {
        /** pdf/src/document.js: liest die Anmerkungen einer geöffneten oder angehängten Datei ein. */
        private_AddAnnotsByInfo(infos: PdfAnnotationInfo[], firstPage?: number): unknown;
      };
    };
    /** pdf/src/document.js: hängt eine Antwort aus der Datei an ihre Anmerkung. */
    ReadAnnotReplyJSON(
      answered: PdfAnswered,
      reply: {
        Contents?: string;
        State?: number;
        StateModel?: number;
        rect?: Record<"x1" | "y1" | "x2" | "y2", number>;
      },
    ): void;
    /** pdf/src/forms/formActions.js: present once sdk-all.js has loaded (document-scripts.ts). */
    CActionRunScript?: { prototype: PdfScriptAction };
  } & PdfActionClasses;
}
