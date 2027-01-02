import { createEngineColor } from "./colors";
import { createTextCommands, type TextCommands } from "./commands";
import { mergeCommentChanges } from "./comment-changes";
import { addWithLock } from "./comment-lock";
import { addAtPlace } from "./comment-place";
import { keepCommentSplits } from "./comment-undo";
import { waitForUnlock } from "./comment-wait";
import { type CommentAuthor, type CommentCommands, createCommentCommands } from "./comments";
import {
  type CursorLabelListener,
  cursorLabelSource,
  ENGINE_VIEW_ID,
  keepCursorLabels,
} from "./cursor-labels";
import {
  EDITOR_FORMAT,
  type EditorBinding,
  type OpenedDocument,
  type OpenOptions,
  openDocument,
} from "./document";
import { beforeOpening } from "./document-scripts";
import { textsOf } from "./engine-texts";
import type { EngineWindow, WordEngineApi, WordEventArgs, WordWindow } from "./engine-types";
import { stateEvents, toFontSize } from "./events";
import { skipFontsForMeasuring } from "./fallback-fonts";
import {
  createHeaderFooterCommands,
  type HeaderFooterCommands,
  leaveHiddenHeaderFooter,
  searchOnFromHiddenHeaderFooter,
} from "./header-footer";
import { holdInput } from "./held-input";
import { createLayoutCommands, type LayoutCommands, readLineSpacing, readSection } from "./layout";
import { createLinkCommands, type HyperlinkProps, type LinkCommands, readLink } from "./links";
import { readListKind } from "./lists";
import { createMarkingCommands, type MarkingCommands, readHighlight } from "./marking";
import { mobileConfig, smoothTouchScrolling } from "./paint-loop";
import { lockJoinedParagraphs } from "./paragraph-locks";
import { createReviewCommands, type ReviewCommands, readRevision, trackingOf } from "./review";
import type { SearchCommands } from "./search";
import {
  connectSpelling,
  limitSpellLanguages,
  type SpellingCommands,
  useDedicatedSpellWorker,
} from "./spelling";
import {
  type Comment,
  type EditorEvent,
  type EditorState,
  initialEditorState,
  reduceEditorState,
  type WordEvent,
} from "./state";
import { createTextSearchCommands } from "./text-search";
import {
  type ContextMenuListener,
  contextMenuSource,
  createListeners,
  createViewCommands,
  type ViewCommands,
} from "./view";
import { createInsertCommands, type InsertCommands } from "./word-insert";
import { layOutFully, layOutFullyNow } from "./word-layout";
import { createMailMergeCommands, type MailMergeCommands } from "./word-mail-merge";
import { dragTableOnPages } from "./word-mobile-table";
import {
  changeDocumentSizes,
  changeOnPages,
  changeTableIndent,
  createMobileViewCommands,
  documentFontSize,
  forgetSizesOnUndo,
  type MobileViewCommands,
  onPages,
  updateFieldsOnPages,
} from "./word-mobile-view";
import { typeBehindPictures } from "./word-picture";

export type OpenWordOptions = OpenOptions;

export type WordEditor = OpenedDocument<EditorState> & {
  commands: TextCommands;
  layout: LayoutCommands;
  headerFooter: HeaderFooterCommands;
  /** Table of contents, notes, breaks and text boxes. */
  insert: InsertCommands;
  links: LinkCommands;
  marking: MarkingCommands;
  /** Tracked changes. */
  review: ReviewCommands;
  /** The spell checker and the misspelled word at the cursor. */
  spelling: SpellingCommands;
  /** Strg+K in the document: the listener opens the link dialog. Returns the unsubscribe. */
  onLinkRequest: (listener: () => void) => () => void;
  /** Strg+click on a link: the listener opens the address. Returns the unsubscribe. */
  onLinkOpen: (listener: (url: string) => void) => () => void;
  comments: CommentCommands;
  view: ViewCommands;
  /** The text in the width of a phone's screen instead of pages (word-mobile-view.ts). */
  mobileView: MobileViewCommands;
  search: SearchCommands;
  /** Someone right-clicked in the document; the listener shows the menu. Returns the unsubscribe. */
  onContextMenu: (listener: ContextMenuListener) => () => void;
  /** The names over the others' cursors in a shared document; the listener gets them at once. */
  onCursorLabels: (listener: CursorLabelListener) => () => void;
  /** Serienbriefe: recipients, merge fields, preview, the letters as a new document. */
  mailMerge: MailMergeCommands;
};

/** sdkjs `SetFontRenderingMode`: 3 = hinting for normal screens, 1 = none for high-DPI (web-apps uses the same). */
export const fontRenderingMode = (devicePixelRatio: number): number => (devicePixelRatio > 1 ? 1 : 3);

/**
 * put_ListTypeCustom applies the list in a promise and the selection does not move, so no
 * asc_onFocusObject follows; the list at the cursor is read again once it is applied.
 */
const withListRefresh = (commands: TextCommands, refreshList: () => void): TextCommands => ({
  ...commands,
  toggleList: (kind) => commands.toggleList(kind).then(refreshList),
});

/** A table takes the widths of its columns from the text as laid out (word/Editor/Table.js, Document.js): on the page. */
const wordCommands = (
  win: WordWindow,
  api: WordEngineApi,
  state: () => EditorState,
  refreshList: () => void,
): TextCommands => {
  const commands = createTextCommands(api, state, win.AscCommon, createEngineColor(win.Asc.asc_CColor));
  return {
    ...withListRefresh(commands, refreshList),
    insertTable: (columns, rows) => changeOnPages(api, () => commands.insertTable(columns, rows)),
    addColumn: (where) => changeOnPages(api, () => commands.addColumn(where)),
    deleteColumn: () => changeOnPages(api, () => commands.deleteColumn()),
  };
};

/** The page numbers of a table of contents are those of the pages, which the mobile view does not have. */
const wordInsertCommands = (win: WordWindow, api: WordEngineApi, focus: () => void): InsertCommands => {
  const commands = createInsertCommands(api, win.Asc, () => new win.Asc.CTableOfContentsPr(), focus);
  return {
    ...commands,
    tableOfContents: () => changeOnPages(api, commands.tableOfContents),
    updateTableOfContents: () => changeOnPages(api, commands.updateTableOfContents),
  };
};

/**
 * SetPaintFormat sets the painter without telling (word/api.js); the engine reports only that it
 * is off again (sync_PaintFormatCallback). web-apps keeps the button state itself, and so does this.
 */
const withPainterState = (commands: MarkingCommands, report: (on: boolean) => void): MarkingCommands => ({
  ...commands,
  togglePaintFormat: (on) => {
    commands.togglePaintFormat(on);
    report(on);
  },
});

/** The spell checker of a text or presentation editor, on as the options say (document.ts). */
export const spellingFor = (
  win: { Asc: { c_oAscTypeSelectElement: { SpellCheck: number } } },
  api: Parameters<typeof connectSpelling>[0],
  onFocusObject: Parameters<typeof connectSpelling>[1],
  dispatch: Parameters<typeof connectSpelling>[3],
  options: Pick<OpenOptions, "spellCheck" | "mode">,
): SpellingCommands => {
  dispatch({ type: "spellCheck", value: options.spellCheck !== false && options.mode !== "view" });
  return connectSpelling(api, onFocusObject, win.Asc.c_oAscTypeSelectElement.SpellCheck, dispatch);
};

/**
 * Kommentare wie überall, nur setzt ein neuer den Cursor ans Ende der kommentierten Stelle: Die Engine
 * lässt sie markiert und markiert ohne Auswahl selbst das Wort am Cursor (word/Editor/Document.js
 * AddComment → SelectCurrentWord). Wer weitertippt, ersetzte sie samt Kommentar (#306).
 * api.asc_RemoveSelection verließe dabei ein Textfeld (word/Editor/DrawingsController.js).
 */
const createWordComments = (
  win: WordWindow,
  api: WordEngineApi,
  getComments: () => Comment[],
  user: CommentAuthor,
): CommentCommands => {
  const document = () => api.WordControl.m_oLogicDocument;
  const commands = createCommentCommands(
    api,
    getComments,
    user,
    () => new win.Asc.asc_CCommentDataWord(null),
    Date.now,
    () => {
      if (document().IsTextSelectionUse()) document().MoveCursorRight(false, false);
    },
    waitForUnlock(() => win.AscCommon.CollaborativeEditing),
  );
  return {
    ...commands,
    // Auch dort, wo kein Text steht, behält er seine Stelle (comment-place.ts).
    // Zu zweit wartet er auf die Sperre des Absatzes (comment-lock.ts).
    add: (text) =>
      addWithLock(win, api, () =>
        addAtPlace(document(), win.AscCommon.ParaComment, () => commands.add(text)),
      ),
  };
};

/** The text editor (word/api.js) on top of the shared opening flow (document.ts). */
const wordBinding: EditorBinding<
  WordWindow,
  WordEventArgs,
  WordEngineApi,
  EditorState,
  WordEvent,
  Pick<
    WordEditor,
    | "commands"
    | "layout"
    | "headerFooter"
    | "insert"
    | "links"
    | "marking"
    | "review"
    | "spelling"
    | "onLinkRequest"
    | "onLinkOpen"
    | "comments"
    | "view"
    | "mobileView"
    | "search"
    | "onContextMenu"
    | "onCursorLabels"
    | "mailMerge"
  >
> = {
  format: EDITOR_FORMAT.word,
  createApi: (win, options) => {
    limitSpellLanguages(win.AscCommon);
    useDedicatedSpellWorker(win);
    const api = new win.Asc.asc_docs_api({
      "id-view": "editor_sdk",
      translate: textsOf(options).translate,
      ...mobileConfig(options),
    });
    api.SetFontRenderingMode(fontRenderingMode(win.devicePixelRatio));
    return beforeOpening(api, () => {
      skipFontsForMeasuring(win);
      mergeCommentChanges(win, api);
    });
  },
  initialState: initialEditorState,
  reduce: (state, event) => reduceEditorState(state, event as EditorEvent),
  events: (win, api) => ({
    ...stateEvents(win.AscCommon, win.Asc.c_oAscAsyncAction.Disconnect),
    asc_onFontSize: (value) => ({
      type: "fontSize",
      value: documentFontSize(win.AscWord.ParaRun, api.WordControl.m_oLogicDocument, toFontSize(value)),
    }),
  }),
  setup: ({ win, api, store, dispatch, options }) => {
    const focusEngine = () => {
      win.focus();
      api.getFocusElement().focus();
    };
    const refreshList = () =>
      dispatch({ type: "list", value: readListKind(api, win.Asc.c_oAscNumberingFormat) });
    api.asc_registerCallback("asc_onFocusObject", (objects) => {
      refreshList();
      const { Table, Header, Hyperlink } = win.Asc.c_oAscTypeSelectElement;
      const has = (type: number) => objects.some((object) => object.asc_getObjectType() === type);
      dispatch({ type: "inTable", value: has(Table) });
      // word/api.js sync_HeadersAndFootersPropCallback: a header or footer is being edited.
      dispatch({ type: "inHeaderFooter", value: has(Header) });
      if (has(Header)) leaveHiddenHeaderFooter(api);
      const link = objects.find((object) => object.asc_getObjectType() === Hyperlink);
      dispatch({ type: "link", value: link ? readLink(link.get_ObjectValue?.() as HyperlinkProps) : null });
    });
    const layoutConstants = {
      portrait: win.Asc.c_oAscPageOrientation.PagePortrait,
      lineRuleAuto: win.Asc.linerule_Auto,
    };
    api.asc_registerCallback("asc_onSectionProps", (props) =>
      dispatch({ type: "page", value: readSection(props, layoutConstants) }),
    );
    api.asc_registerCallback("asc_onParaSpacingLine", (spacing) =>
      dispatch({ type: "lineSpacing", value: readLineSpacing(spacing, layoutConstants) }),
    );
    api.asc_registerCallback("asc_onTextHighLight", () =>
      dispatch({
        type: "highlight",
        value: readHighlight(api.get_TextProps().get_TextPr()?.get_HighLight()),
      }),
    );
    api.asc_registerCallback("asc_onPaintFormatChanged", (state) =>
      dispatch({ type: "painting", value: state !== 0 }),
    );
    api.asc_registerCallback("asc_onOnTrackRevisionsChange", (local, global) =>
      dispatch({ type: "tracking", value: trackingOf(local, global) }),
    );
    // The balloon shows the changes at the cursor only, not those in a selection (onApiShowChange).
    api.asc_registerCallback("asc_onShowRevisionsChange", (changes, isShow) => {
      const view = win.document.getElementById("editor_sdk")?.getBoundingClientRect() ?? { left: 0, top: 0 };
      const types = win.Asc.c_oAscRevisionsChangeType;
      dispatch({
        type: "revisions",
        value: isShow
          ? changes.map((change) => {
              const revision = readRevision(change, types);
              return { ...revision, x: view.left + revision.x, y: view.top + revision.y };
            })
          : [],
      });
    });
    const linkRequests = createListeners<void>();
    const linkOpens = createListeners<string>();
    api.asc_registerCallback("asc_onDialogAddHyperlink", () => linkRequests.emit());
    api.asc_registerCallback("asc_onHyperlinkClick", (url) => linkOpens.emit(url));
    const onContextMenu = contextMenuSource(api, () => win.document.getElementById("editor_sdk"), {
      headerFooter: win.Asc.c_oAscContextMenuTypes.ChangeHdrFtr,
    });
    return {
      view: createViewCommands(api, win),
      mobileView: createMobileViewCommands(api, () => ({
        width: win.innerWidth,
        pixelRatio: win.devicePixelRatio,
      })),
      search: createTextSearchCommands(
        api,
        () => new win.AscCommon.CSearchSettings(),
        () => dispatch({ type: "searchCurrent", current: -1, total: 0 }),
      ),
      onContextMenu,
      onCursorLabels: cursorLabelSource(api, () => win.document.getElementById(ENGINE_VIEW_ID)),
      links: createLinkCommands(
        api,
        () => new win.Asc.CHyperlinkProperty(),
        win.Asc.c_oAscTypeSelectElement.Hyperlink,
      ),
      marking: withPainterState(createMarkingCommands(api), (on) =>
        dispatch({ type: "painting", value: on }),
      ),
      spelling: spellingFor(
        win,
        api,
        (listener) => api.asc_registerCallback("asc_onFocusObject", listener),
        dispatch,
        options,
      ),
      review: createReviewCommands(api, win.Asc.c_oAscDisplayModeInReview, (display) =>
        dispatch({ type: "reviewDisplay", value: display }),
      ),
      onLinkRequest: linkRequests.add,
      onLinkOpen: linkOpens.add,
      headerFooter: createHeaderFooterCommands(api, focusEngine),
      mailMerge: createMailMergeCommands(win, api, options.convert, textsOf(options), options.expectReply),
      insert: wordInsertCommands(win, api, focusEngine),
      layout: createLayoutCommands(api, () => new win.Asc.CDocumentSectionProps(), layoutConstants),
      commands: wordCommands(win, api, store.get, refreshList),
      comments: createWordComments(win, api, () => store.get().comments, options.user),
    };
  },
  contentReady: (api, win, { shared, spellCheck, onHeld }) => {
    // Spell checking in the engine's own worker with the dictionaries we ship (spelling.ts); web-apps
    // switches it here too (documenteditor/mobile Main.jsx).
    api.asc_setSpellCheck(spellCheck);
    typeBehindPictures(api.WordControl.m_oLogicDocument, api);
    updateFieldsOnPages(api, api.WordControl.m_oLogicDocument);
    forgetSizesOnUndo(api.WordControl.m_oLogicDocument);
    searchOnFromHiddenHeaderFooter(api);
    // Marks commented text and reports the comments at the cursor (asc_onShowComment), as web-apps
    // does with live commenting on; resolved comments stay unmarked.
    api.asc_showComments(false);
    // Others' text is not highlighted; web-apps sets this for the text editor only (Collaboration.jsx).
    if (shared) {
      api.SetCollaborativeMarksShowType(win.Asc.c_oAscCollaborativeMarksShowType.None);
      keepCursorLabels(win.AscCommon);
      lockJoinedParagraphs(win, api);
      keepCommentSplits(win);
      holdInput(win, api, null, onHeld);
    }
    changeDocumentSizes(win.AscWord.Paragraph);
    changeTableIndent(win.AscWord.CTable);
    dragTableOnPages(win.AscWord.CTable);
    smoothTouchScrolling(win, {
      loop: api.WordControl.paintMessageLoop,
      delegate: win.AscCommon.CMobileDelegateEditor,
    });
    api.Resize();
    api.zoomFitToWidth();
  },
  resize: (api) => api.Resize(),
  // word/api.js: marks the current state as saved and sends asc_onDocumentModifiedChanged.
  markUnchanged: (api) => api.SetUnchangedDocument(),
  // As word/api.js `_downloadAs` for a PDF to print: all pages, printed look (no marks).
  // Die Mobilansicht hat ihren eigenen Umbruch; den der Seiten macht onPages in einem Zug.
  layOut: async (api, win) => {
    if (!api.WordControl.IsReaderMode()) await layOutFully(win, api.WordControl.m_oLogicDocument);
  },
  printCommands: (api, win) =>
    onPages(api, () => {
      layOutFullyNow(win, api.WordControl.m_oLogicDocument);
      return api.WordControl.m_oDrawingDocument.ToRendererPart(true, true);
    }),
};

/** Opens a .docx in the text engine of a frame mounted with kind "word" (see document.ts). */
export const openWordDocument = (win: EngineWindow, options: OpenWordOptions): Promise<WordEditor> =>
  openDocument(win as WordWindow, options, wordBinding);
