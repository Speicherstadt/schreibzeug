import { useRef } from "react";
import { ownFailure } from "../api/client";
import { m } from "../paraglide/messages";
import type { SaveOutcome } from "./use-text-save";

/**
 * Eine Version einer Textdatei wiederherstellen, ohne dass etwas Getipptes verloren geht. Vorher speichert der Editor,
 * was offen ist; es steht dann unter „Versionen“. Danach noch einmal: Wer den Dialog schließt und weitertippt, während
 * es läuft, wird gefragt (conflict-dialog.tsx), statt dass `open` den Text ersetzt. Ist nichts offen, sendet das nichts.
 */
export const useRestore = (open: () => void) => {
  /** Leer, solange kein Editor dasteht. */
  const saveText = useRef<() => Promise<SaveOutcome>>(null);
  const save = async () => (await saveText.current?.()) ?? "stored";
  return {
    saveText,
    beforeRestore: async () => {
      const outcome = await save();
      if (outcome === "failed") throw ownFailure(m.text_page_not_restored());
      return outcome === "stored";
    },
    onRestored: async () => {
      if ((await save()) === "stored") open();
    },
  };
};
