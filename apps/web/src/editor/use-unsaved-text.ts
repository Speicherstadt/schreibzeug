import type { TextEditor, TextForm } from "@schreibzeug/text-editor";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import type { UnsavedText } from "../lib/text-drafts";
import type { TextSave } from "./use-text-save";

/** Führt das Ende der Sitzung aus dem Editor zur Anmeldung, gibt er ab, was noch nicht gespeichert ist. */
export const useUnsavedText = (
  editor: TextEditor | null,
  form: TextForm,
  { unsure, bases }: Pick<TextSave, "unsure" | "bases">,
  onSignedOut: (unsaved: UnsavedText) => void,
): void => {
  const router = useRouter();
  const latest = useRef({ form, unsure, onSignedOut });
  latest.current = { form, unsure, onSignedOut };
  useEffect(() => {
    if (!editor) return;
    return () => {
      const { form, unsure, onSignedOut } = latest.current;
      if (router.state.location.pathname !== "/login" || !(editor.state().modified || unsure)) return;
      onSignedOut({ text: editor.text(), form, bases: bases() });
    };
  }, [editor, router, bases]);
};
