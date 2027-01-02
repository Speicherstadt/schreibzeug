import type { TextEditor, TextForm } from "@schreibzeug/text-editor";
import { useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useRef } from "react";
import type { UnsavedText } from "../lib/text-drafts";
import type { TextSave } from "./use-text-save";

type Handlers = {
  /** Der Editor steht und hat den Text, mit dem er aufging. */
  onOpened: () => void;
  onSignedOut: (unsaved: UnsavedText) => void;
};

/**
 * Führt das Ende der Sitzung aus dem Editor zur Anmeldung, gibt er ab, was noch nicht gespeichert ist. Nicht aber,
 * was die Person gerade verworfen hat (ergibt die Funktion dafür): Auch ihr eigener Weg hinaus endet ohne Sitzung
 * an der Anmeldung, und dort fragte das Fenster ein zweites Mal.
 */
export const useUnsavedText = (
  editor: TextEditor | null,
  form: TextForm,
  { unsure, bases }: Pick<TextSave, "unsure" | "bases">,
  handlers: Handlers,
): (() => void) => {
  const router = useRouter();
  const discarded = useRef<string | null>(null);
  const latest = useRef({ form, unsure, handlers });
  latest.current = { form, unsure, handlers };
  useEffect(() => {
    if (!editor) return;
    latest.current.handlers.onOpened();
    return () => {
      const { form, unsure, handlers } = latest.current;
      if (router.state.location.pathname !== "/login" || !(editor.state().modified || unsure)) return;
      const text = editor.text();
      if (text !== discarded.current) handlers.onSignedOut({ text, form, bases: bases() });
    };
  }, [editor, router, bases]);
  return useCallback(() => {
    discarded.current = editor?.text() ?? null;
  }, [editor]);
};
