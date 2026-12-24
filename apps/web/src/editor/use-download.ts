import { useCallback } from "react";
import { reasonOf } from "../lib/reason";
import { m } from "../paraglide/messages";
import type { MenuItem } from "../ui/menu";
import { useNotice } from "../ui/use-notice";

/**
 * Lädt herunter und sagt für einige Sekunden, warum es nicht ging: Die Engine oder der Konverter können
 * dabei scheitern, und ohne Meldung hielte man eine fehlende Kopie für gesichert.
 */
export const useDownload = (onDownload: () => unknown, items: MenuItem[]) => {
  const [failure, setFailure] = useNotice(15_000);
  const attempt = useCallback(
    async (download: () => unknown) => {
      // Erst weg, dann neu: Derselbe Fehler noch einmal wird sonst nicht wieder angesagt.
      setFailure(null);
      try {
        await download();
      } catch (error) {
        setFailure(m.use_download_failed({ reason: reasonOf(error) }));
      }
    },
    [setFailure],
  );
  return {
    failure,
    download: () => void attempt(onDownload),
    items: items.map((item) => ({ ...item, onSelect: () => void attempt(item.onSelect) })),
  };
};
