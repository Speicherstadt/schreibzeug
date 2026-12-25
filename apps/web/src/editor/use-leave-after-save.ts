import { useBlocker } from "@tanstack/react-router";
import { useCallback, useEffect, useRef } from "react";

/** Länger hält ein Speichern niemanden auf, etwa ohne Antwort des Servers; es läuft dann weiter wie zuvor. */
const LEAVE_TIMEOUT_MS = 10_000;

/**
 * Verlässt den Editor erst, wenn ein laufendes Speichern fertig ist, auf jedem Weg innerhalb der App, auch
 * mit der Zurück-Taste des Browsers: Eine Kopie, die noch auf das Relay wartet (editor-core send-pending.ts),
 * nähme der Server danach vielleicht nicht mehr an, weil mit dem Editor die Sitzung endete oder der Kopie eine
 * Änderung fehlt (apps/server collab/restart.ts isOld). Nur der Wechsel einer Textdatei zu ihrer Kopie wartet
 * nicht (text-page.tsx). Vor dem Schließen des Tabs warnt save-status.tsx.
 */
export const useLeaveAfterSave = (saving: boolean): void => {
  const waiting = useRef(new Set<() => void>());
  const drop = useRef(() => {});
  const until = useRef(0);
  useEffect(() => {
    if (saving) return;
    for (const leave of waiting.current) leave();
    waiting.current.clear();
  }, [saving]);
  const shouldBlockFn = useCallback(async ({ action }: { action: string }) => {
    if (waiting.current.size === 0) until.current = Date.now() + LEAVE_TIMEOUT_MS;
    return new Promise<boolean>((resolve) => {
      if (action === "PUSH") {
        // Es gilt das letzte Ziel: Der Klick davor führt nirgends mehr hin, auch nicht später.
        drop.current();
        drop.current = () => resolve(true);
      }
      waiting.current.add(() => resolve(false));
      setTimeout(() => resolve(false), until.current - Date.now());
    });
  }, []);
  // Endet der Editor vorher, etwa beim Wechsel zu einer Kopie, führt der wartende Weg nicht aus dem nächsten weg.
  useEffect(() => () => drop.current(), []);
  useBlocker({ shouldBlockFn, disabled: !saving, enableBeforeUnload: false });
};
