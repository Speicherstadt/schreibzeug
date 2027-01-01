import { useEffect, useRef } from "react";
import { answerMayClose, inDesktopApp } from "../desktop";
import type { LeaveSource } from "./leave-source";
import { saveAll, useRunningSave } from "./use-leave-after-save";

/**
 * Speichert, bevor die Desktop-App das Fenster schließt, endet oder einen anderen Ordner zeigt. Sie tut das,
 * ohne `beforeunload` zu fragen, fragt aber vorher die Seite, immer wieder, höchstens ein paar Sekunden lang
 * (apps/desktop src-tauri/src/ending.rs). Auf die erste Frage speichert der Editor wie beim Verlassen
 * (use-leave-after-save.ts), nur ohne Dialog: Scheitert es, hält er das Fenster nicht auf.
 */
export const useSaveBeforeClose = (source: LeaveSource | null, saving: boolean): void => {
  const latest = useRef(source);
  latest.current = source;
  const { isSaving, saved } = useRunningSave(saving);
  const attempt = useRef<"none" | "running" | "done">("none");

  useEffect(() => {
    if (!inDesktopApp()) return;
    const finish = () => {
      attempt.current = "done";
    };
    const save = async () => {
      latest.current?.onLeave?.();
      await saved();
      await saveAll(
        () => latest.current,
        () => true,
      );
    };
    return answerMayClose(() => {
      const isOpen = isSaving.current || Boolean(latest.current?.isUnsaved());
      if (attempt.current === "none" && isOpen) {
        attempt.current = "running";
        void save().then(finish, finish);
      }
      return attempt.current !== "running";
    });
  }, [isSaving, saved]);
};
