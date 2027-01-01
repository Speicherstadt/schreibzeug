import { useCallback, useRef } from "react";
import { messageOf } from "../api/client";
import { m } from "../paraglide/messages";
import type { MenuItem } from "../ui/menu";
import { useNotice } from "../ui/use-notice";
import { editorFailure } from "./in-editor";

/**
 * Lädt herunter und sagt für einige Sekunden, warum es nicht ging: Die Engine oder der Konverter können
 * dabei scheitern, und ohne Meldung hielte man eine fehlende Kopie für gesichert.
 */
export const useDownload = (onDownload: () => unknown, items: MenuItem[]) => {
  // Je Versuch eine eigene Meldung: Derselbe Fehler noch einmal wird sonst nicht wieder angesagt.
  const [failure, setFailure] = useNotice<{ message: string; attempt: number }>(15_000);
  const attempts = useRef(0);
  const latest = useRef(new Map<string, number>());
  const run = useCallback(
    async (format: string, download: () => unknown) => {
      attempts.current += 1;
      const attempt = attempts.current;
      latest.current.set(format, attempt);
      setFailure(null);
      try {
        await download();
      } catch (error) {
        // Wer noch einmal geklickt hat, erfährt, wie dieser Versuch ausging, nicht der überholte.
        if (latest.current.get(format) !== attempt) return;
        setFailure({ message: m.use_download_failed({ reason: messageOf(editorFailure(error)) }), attempt });
      }
    },
    [setFailure],
  );
  return {
    failure,
    download: () => void run("", onDownload),
    items: items.map((item) => ({ ...item, onSelect: () => void run(item.label, item.onSelect) })),
  };
};
