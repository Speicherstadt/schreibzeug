import { useEffect, useRef } from "react";
import { answerMayClose, inDesktopApp } from "../desktop";
import type { LeaveSource } from "./leave-source";
import { saveAll, useRunningSave } from "./use-leave-after-save";

/**
 * Speichert, bevor die Desktop-App das Fenster schließt, endet oder einen anderen Ordner zeigt. Sie
 * fragt dann nicht nach `beforeunload`, sondern vorher die Seite, immer wieder, bis zu ihrer Frist
 * (apps/desktop src-tauri/src/ending.rs). Auf die erste Frage speichert der Editor wie beim Verlassen
 * (use-leave-after-save.ts), nur ohne Dialog: Scheitert es, hält er das Fenster nicht auf.
 */
export const useSaveBeforeClose = (source: LeaveSource | null, saving: boolean): void => {
  const latest = useRef(source);
  latest.current = source;
  const { isSaving, saved } = useRunningSave(saving);
  /** „done“ gilt für eine Antwort: Blieb das Fenster doch offen, speichert die nächste Frage wieder. */
  const attempt = useRef<"none" | "running" | "done">("none");

  useEffect(() => {
    if (!inDesktopApp()) return;
    const finish = () => {
      attempt.current = "done";
      latest.current?.onStay?.();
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
      if (attempt.current === "running") return false;
      attempt.current = "none";
      return true;
    });
  }, [isSaving, saved]);
};
