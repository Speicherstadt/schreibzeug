import { useRef } from "react";
import { ownFailure } from "../api/client";
import { m } from "../paraglide/messages";
import type { LeaveSource } from "./leave-source";

/**
 * Eine Version einer Textdatei wiederherstellen, ohne dass etwas Getipptes verloren geht. Vorher speichert der Editor,
 * was offen ist; es steht dann unter „Versionen“. Danach noch einmal, falls jemand den Dialog schließt und weitertippt,
 * während es läuft: Meist lehnt der Server das ab, und die Person wird gefragt (conflict-dialog.tsx). Nimmt er es an,
 * ersetzt `open` den Text nur, wenn inzwischen nichts Neues dasteht. Ist nichts offen, sendet das nichts.
 */
export const useRestore = (open: () => void) => {
  /** Leer, solange kein Editor dasteht. */
  const openText = useRef<LeaveSource>(null);
  const save = async () => (await openText.current?.save()) ?? "stored";
  return {
    openText,
    beforeRestore: async () => {
      const outcome = await save();
      if (outcome === "failed") throw ownFailure(m.text_page_not_restored());
      return outcome === "stored";
    },
    onRestored: async () => {
      if ((await save()) === "stored" && !openText.current?.isUnsaved()) open();
    },
  };
};
