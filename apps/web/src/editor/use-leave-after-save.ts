import { useBlocker } from "@tanstack/react-router";
import { useCallback, useEffect, useRef } from "react";

/** Länger hält ein Speichern niemanden auf, etwa ohne Antwort des Servers; es läuft dann weiter wie zuvor. */
const LEAVE_TIMEOUT_MS = 10_000;

/**
 * Verlässt den Editor erst, wenn ein laufendes Speichern fertig ist, auf jedem Weg innerhalb der App, auch
 * mit der Zurück-Taste des Browsers: Mit ihm endet die Sitzung, und der Server nähme eine Kopie, die noch
 * auf das Relay wartet (editor-core send-pending.ts), danach nicht mehr an (apps/server collab/restart.ts
 * isOld). Vor dem Schließen des Tabs warnt save-status.tsx.
 */
export const useLeaveAfterSave = (saving: boolean): void => {
  const waiting = useRef(new Set<() => void>());
  useEffect(() => {
    if (saving) return;
    for (const leave of waiting.current) leave();
    waiting.current.clear();
  }, [saving]);
  const shouldBlockFn = useCallback(async ({ action }: { action: string }) => {
    // Ein zweiter Klick auf „Zurück“ kommt nicht noch einmal in den Verlauf.
    if (action === "PUSH" && waiting.current.size > 0) return true;
    await new Promise<void>((resolve) => {
      waiting.current.add(resolve);
      setTimeout(resolve, LEAVE_TIMEOUT_MS);
    });
    return false;
  }, []);
  useBlocker({ shouldBlockFn, disabled: !saving, enableBeforeUnload: false });
};
