import {
  ENCODING_LABEL,
  encodeText,
  sha256Hex,
  type TextEditor,
  type TextForm,
} from "@schreibzeug/text-editor";
import { useCallback, useEffect, useRef, useState } from "react";
import { isApiFailure, isLost, messageOf } from "../api/client";
import { m } from "../paraglide/messages";
import type { DocumentSave } from "./use-document-save";

/** How long after the last change the text saves on its own; slower after a failed save. */
export const TEXT_AUTOSAVE_DELAY = { normal: 2_000, fallback: 15_000 } as const;

/** Was aus einem Speichern wurde; `asked`: Jemand anderes hat gespeichert, und conflict-dialog.tsx fragt. */
export type SaveOutcome = "stored" | "failed" | "asked";

export type TextSave = Omit<DocumentSave, "save"> & {
  save: () => Promise<SaveOutcome>;
  /**
   * Die Antwort auf ein Speichern ging verloren: Vielleicht steht in der Datei, was „Rückgängig“ im Text
   * schon zurückgenommen hat.
   */
  unsure: boolean;
  /**
   * Someone saved the file after this text was made from it: it no longer saves on its own, until
   * the person loads the new version or their copy opens (conflict-dialog.tsx).
   */
  conflict: boolean;
  /** The question what to do is open; closing it keeps the text and the conflict. */
  asking: boolean;
  dismiss: () => void;
  /** SHA-256 der Versionen, über die das nächste Speichern geht: die angenommene, dann eigene verlorene. */
  bases: () => string[];
};

/** The file in its own form; a character its encoding has no byte for is a failure, not lost. */
export const textBytes = (
  text: string,
  form: TextForm,
): { ok: true; bytes: Uint8Array } | { ok: false; message: string } => {
  const encoded = encodeText(text, form);
  return encoded.ok
    ? encoded
    : {
        ok: false,
        message: m.use_text_save_unencodable({
          character: encoded.character,
          encoding: ENCODING_LABEL[form.encoding],
        }),
      };
};

const isChangedSince = (error: unknown) =>
  isApiFailure(error) && error.status === 409 && error.error.code === "changed_since";

type StoreText = (bytes: Uint8Array, over: string) => Promise<unknown>;

/**
 * Speichert über die Version, die in der Datei stehen müsste, oder über eine eigene, deren Antwort verloren
 * ging (`others`). Der Server nimmt nur die neueste an; ist es keine davon, hat jemand anderes gespeichert.
 */
const storeOver = async (
  store: StoreText,
  bytes: Uint8Array,
  over: string,
  [next, ...others]: string[],
): Promise<void> => {
  try {
    await store(bytes, over);
  } catch (error) {
    if (next === undefined || !isChangedSince(error)) throw error;
    await storeOver(store, bytes, next, others);
  }
};

/**
 * Saving a text file by hand and on its own, a few seconds after the last change. Each save is
 * made over the version the last one stored (or the one opened); when someone saved in between,
 * the server refuses it (409) and the person chooses what happens (conflict-dialog.tsx), instead
 * of one of the two texts being overwritten.
 */
export const useTextSave = ({
  editor,
  form,
  openedSha256,
  lostSha256 = [],
  modified,
  readOnly,
  store,
}: {
  editor: TextEditor | null;
  form: TextForm;
  openedSha256: string;
  /** Eigene Kopien aus der Zeit vor einer neuen Anmeldung, deren Antwort verloren ging (text-drafts.ts). */
  lostSha256?: string[] | undefined;
  /** Changed since the last save (the editor's state); every new change starts the wait again. */
  modified: { value: boolean; revision: number };
  readOnly: boolean;
  /** Stores the bytes over the version with that SHA-256. */
  store: StoreText;
}): TextSave => {
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [asking, setAsking] = useState(false);
  const [unsure, setUnsure] = useState(lostSha256.length > 0);
  const over = useRef(openedSha256);
  /** SHA-256 der eigenen Kopien, von denen niemand weiß, ob sie ankamen. */
  const lost = useRef<string[]>(lostSha256);
  /** Wie `conflict`, aber auch für ein Speichern, das schon vor dem Konflikt bestellt war. */
  const refused = useRef(false);
  const running = useRef<Promise<SaveOutcome> | null>(null);

  const saveOnce = useCallback(async (): Promise<SaveOutcome> => {
    // An unchanged file is not written: its bytes stay as they are, also lines that end otherwise.
    if (!editor || readOnly || !(editor.state().modified || lost.current.length > 0)) return "stored";
    const text = editor.text();
    const encoded = textBytes(text, form);
    if (!encoded.ok) {
      setFailure(encoded.message);
      return "failed";
    }
    const keepLost = (copies: string[]) => {
      lost.current = copies;
      setUnsure(copies.length > 0);
    };
    // Ohne Netz geht nichts hinaus, also kommt auch nichts an.
    const isSent = navigator.onLine;
    try {
      await storeOver(store, encoded.bytes, over.current, lost.current);
      over.current = await sha256Hex(encoded.bytes);
      keepLost([]);
      editor.markSaved(text);
      setFailure(null);
      return "stored";
    } catch (error) {
      const changedSince = isChangedSince(error);
      // Nach einem Konflikt lehnt der Server jede Kopie über die alte Version ab: Dann kam auch keine an.
      if (changedSince || refused.current) keepLost([]);
      else if (isSent && error instanceof Error && isLost(error))
        keepLost([...new Set([...lost.current, await sha256Hex(encoded.bytes)])]);
      setFailure(
        m.use_text_save_not_saved({
          reason: changedSince ? m.use_text_save_changed_since() : messageOf(error),
        }),
      );
      if (changedSince) {
        refused.current = true;
        setConflict(true);
        setAsking(true);
      }
      return changedSince ? "asked" : "failed";
    }
  }, [editor, form, readOnly, store]);

  // A save asked for while one runs follows it, so it holds what was typed meanwhile.
  const save = useCallback(async () => {
    const next = (running.current ?? Promise.resolve()).then(saveOnce);
    running.current = next;
    setSaving(true);
    const outcome = await next;
    if (running.current === next) {
      running.current = null;
      setSaving(false);
    }
    return outcome;
  }, [saveOnce]);

  const open = modified.value || unsure;
  const wait = failure ? TEXT_AUTOSAVE_DELAY.fallback : TEXT_AUTOSAVE_DELAY.normal;
  // biome-ignore lint/correctness/useExhaustiveDependencies: every new change starts the wait again
  useEffect(() => {
    if (readOnly || !open || saving || conflict) return;
    const timer = setTimeout(() => void save(), wait);
    return () => clearTimeout(timer);
  }, [readOnly, open, modified.revision, saving, conflict, wait, save]);

  // Ist nichts mehr offen, etwa nach „Rückgängig“, gilt auch der Fehler nicht mehr; auch nicht der eines
  // Versuchs, der da noch lief.
  useEffect(() => {
    if (!open && failure) setFailure(null);
  }, [open, failure]);

  // Wer selbst speichert, wartet auf eine Antwort: Auch derselbe Grund ist dann eine neue Ansage.
  const saveByHand = useCallback(() => {
    setFailure(null);
    return save();
  }, [save]);

  // Nach einem Konflikt speichert nichts mehr von selbst: Ist etwas offen, muss das dastehen, auch wenn
  // „Rückgängig“ den Fehler zwischendurch gelöscht hat.
  const unresolved =
    conflict && modified.value && !saving
      ? m.use_text_save_not_saved({ reason: m.use_text_save_changed_since() })
      : null;

  const bases = useCallback(() => [over.current, ...lost.current], []);

  return {
    save: saveByHand,
    saving,
    failure: failure ?? unresolved,
    unsure,
    conflict,
    asking,
    dismiss: () => setAsking(false),
    bases,
  };
};
