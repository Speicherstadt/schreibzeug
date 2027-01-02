import type { Participant, ParticipantsEvent } from "./participants";
import type { ScreenReaderEvent } from "./screen-reader";
import {
  initialProgress,
  isAhead,
  isOwnAhead,
  type OwnSave,
  ownSaveStored,
  readProgress,
  type SessionProgress,
} from "./session-progress";
import { initialSpellingState, type SpellingEvent, type SpellingState } from "./spelling";

/** What every open document has, whatever the editor. */
export type DocumentState = {
  canUndo: boolean;
  canRedo: boolean;
  modified: boolean;
  /** Ob in einer offenen Zelle Text steht, den keine Kopie hat (cell-saving.ts); das Autosave lässt sie offen. */
  typing: boolean;
  pages: number;
  /** The zoom in percent, once the engine has told it. */
  zoom: number | null;
  /**
   * False while the connection to the other editors is lost; the engine takes no edits meanwhile
   * and catches up once it is back.
   */
  connected: boolean;
  /**
   * Die Engine ist endgültig getrennt und bleibt im Ansichtsmodus (sdkjs common/apiBase.js
   * setViewModeDisconnect): Nur neu geöffnet lässt sich das Dokument wieder bearbeiten. Vorher endet
   * ihre Aktion „Disconnect“, deshalb sagt `connected` das nicht.
   */
  ended: boolean;
  /**
   * True from the first error the engine did not catch until the file is opened again (events.ts
   * EDITING_ERROR): it takes no edits, and its copy no longer follows the others, so nothing from it
   * may become a version. `save` still makes a copy to download.
   */
  failed: boolean;
  /**
   * Ob gerade eingefügt wird und Bilder dafür noch unterwegs sind (pasted-images.ts): So lange nimmt
   * die Engine keine Eingabe an, und das Eingefügte steht noch nicht im Dokument.
   */
  pasting: boolean;
  /**
   * Ob Getipptes darauf wartet, dass die Engine es annimmt (held-input.ts), etwa in einem Absatz, der gerade jemand
   * anderem gehört, oder auf seine Schrift, im PDF (pdf-typing.ts): Es steht noch nicht im Dokument.
   */
  held: boolean;
};

export type EditorStatus = "loading" | "ready" | "error";

/** The search bar's answer: which match is selected (from 0, -1 for none) and how many there are. */
export type SearchState = { current: number; total: number; replaced: number | null };

export type CoreState = {
  status: EditorStatus;
  error: string | null;
  document: DocumentState;
  /** A shared session's change log against the stored file; stays empty when editing alone. */
  session: SessionProgress;
  search: SearchState;
  /** Spell checking, in the text and the presentation editor (spelling.ts). */
  spelling: SpellingState;
  /** Whether the engine reads the document out to a screen reader (screen-reader.ts). */
  screenReader: boolean;
  /** Wer die Datei sonst noch offen hat (participants.ts). Getrennt oder ausgefallen der letzte Stand. */
  participants: readonly Participant[];
};

/** What every engine tells, translated (events.ts). */
export type CoreEvent =
  | { type: "canUndo"; value: boolean }
  | { type: "canRedo"; value: boolean }
  | { type: "modified"; value: boolean }
  | { type: "typing"; value: boolean }
  | { type: "pages"; value: number }
  | { type: "zoom"; value: number }
  | { type: "searchCurrent"; current: number; total: number }
  | { type: "replaced"; count: number }
  | { type: "connected"; value: boolean }
  | { type: "ended" }
  | { type: "failed" }
  | { type: "pasting"; value: boolean }
  | { type: "held"; value: boolean }
  /** A message from the collaboration relay, as JSON text. */
  | { type: "message"; json: string; hasPending?: boolean; key?: string }
  /** The relay did not confirm what the engine sent before a save (send-pending.ts). */
  | { type: "silent" }
  /** A save of this copy, with the first `seen` changes of the session's log, is stored. */
  | ({ type: "stored" } & OwnSave)
  | { type: "ready" }
  | { type: "error"; message: string }
  | SpellingEvent
  | ScreenReaderEvent
  | ParticipantsEvent;

export const initialCoreState: CoreState = {
  status: "loading",
  error: null,
  document: {
    canUndo: false,
    canRedo: false,
    modified: false,
    typing: false,
    pages: 0,
    zoom: null,
    connected: true,
    ended: false,
    failed: false,
    pasting: false,
    held: false,
  },
  session: initialProgress,
  search: { current: -1, total: 0, replaced: null },
  spelling: initialSpellingState,
  screenReader: false,
  participants: [],
};

const CORE_TYPES: ReadonlySet<string> = new Set([
  "canUndo",
  "canRedo",
  "modified",
  "typing",
  "pages",
  "zoom",
  "searchCurrent",
  "replaced",
  "connected",
  "ended",
  "failed",
  "pasting",
  "held",
  "message",
  "silent",
  "stored",
  "ready",
  "error",
  "spellCheck",
  "misspelled",
  "screenReader",
  "participants",
]);

export const isCoreEvent = (event: { type: string }): event is CoreEvent => CORE_TYPES.has(event.type);

const withDocument = <S extends CoreState>(state: S, document: Partial<DocumentState>): S => ({
  ...state,
  document: { ...state.document, ...document },
});

/** The shared part of every editor's reducer. */
export const reduceCore = <S extends CoreState>(state: S, event: CoreEvent): S => {
  switch (event.type) {
    case "canUndo":
      return withDocument(state, { canUndo: event.value });
    case "canRedo":
      return withDocument(state, { canRedo: event.value });
    case "modified":
      return withDocument(state, { modified: event.value });
    case "typing":
      return withDocument(state, { typing: event.value });
    case "pages":
      return withDocument(state, { pages: event.value });
    case "zoom":
      return withDocument(state, { zoom: event.value });
    case "searchCurrent":
      return { ...state, search: { current: event.current, total: event.total, replaced: null } };
    case "replaced":
      return { ...state, search: { current: -1, total: 0, replaced: event.count } };
    case "connected":
      return withDocument(state, { connected: event.value });
    case "ended":
      return withDocument(state, { ended: true });
    case "failed":
      return withDocument(state, { failed: true });
    case "pasting":
      return withDocument(state, { pasting: event.value });
    case "held":
      return withDocument(state, { held: event.value });
    case "message": {
      const heard = state.session.silent ? { ...state.session, silent: false } : state.session;
      const session = readProgress(heard, event.json, event.hasPending, event.key);
      return session === state.session ? state : { ...state, session };
    }
    case "silent":
      return { ...state, session: { ...state.session, silent: true } };
    case "stored": {
      const session = ownSaveStored(state.session, event);
      return session === state.session ? state : { ...state, session };
    }
    case "ready":
      return { ...state, status: "ready", error: null };
    case "error":
      return { ...state, status: "error", error: event.message };
    case "spellCheck":
      return { ...state, spelling: { ...state.spelling, enabled: event.value } };
    case "misspelled":
      return { ...state, spelling: { ...state.spelling, misspelled: event.value } };
    case "screenReader":
      return state.screenReader === event.value ? state : { ...state, screenReader: event.value };
    case "participants":
      return { ...state, participants: event.value };
  }
};

/**
/**
 * Changes that are not in a stored version yet: the engine's own, the session's, a paste under way, or typed text:
 * what stands in an open cell, or what the engine does not take yet.
 */
export const hasUnsavedChanges = (state: CoreState): boolean =>
  hasOwnUnsavedChanges(state) || isAhead(state.session);

/** Dasselbe ohne das, was nur andere geändert haben: Das geht nicht verloren, wenn diese Person geht. */
export const hasOwnUnsavedChanges = ({ document, session }: CoreState): boolean => {
  const { modified, typing, pasting, held } = document;
  return modified || typing || pasting || held || isOwnAhead(session);
};
