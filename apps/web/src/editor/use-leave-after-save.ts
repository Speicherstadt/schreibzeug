import { useEffect, useState } from "react";

/**
 * Verlässt den Editor erst, wenn ein laufendes Speichern fertig ist: Mit ihm endet die Sitzung, und der
 * Server nähme eine Kopie, die noch auf das Relay wartet (editor-core send-pending.ts), danach nicht mehr
 * an (apps/server collab/restart.ts isOld). Wer noch einmal klickt, geht sofort.
 */
export const useLeaveAfterSave = (saving: boolean, leave: () => void): (() => void) => {
  const [leaving, setLeaving] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal, sobald das Speichern fertig ist
  useEffect(() => {
    if (leaving && !saving) leave();
  }, [leaving, saving]);
  return () => (saving && !leaving ? setLeaving(true) : leave());
};
