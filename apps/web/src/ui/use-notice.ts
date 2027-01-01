import { useCallback, useEffect, useState } from "react";

/** Zum Lesen: rund 15 Zeichen je Sekunde. */
const MS_PER_CHARACTER = 70;

/** Wie lange ein Text stehen bleibt: so lange, wie man ihn liest, mindestens `durationMs`. */
export const shownFor = (text: string, durationMs: number): number =>
  Math.max(durationMs, text.length * MS_PER_CHARACTER);

/**
 * A short message that goes away by itself after a few seconds (a long text stays until it can be read), or at once with null; a text, or `T` for one that says
 * more (files/table-notice.ts). A declaration, as `<T>(` would read as JSX to i18n.test.ts.
 */
export function useNotice<T = string>(durationMs = 6000) {
  const [notice, setNotice] = useState<T | null>(null);
  useEffect(() => {
    if (notice === null) return;
    const text = typeof notice === "string" ? notice : "";
    const timer = setTimeout(() => setNotice(null), shownFor(text, durationMs));
    return () => clearTimeout(timer);
  }, [notice, durationMs]);
  return [notice, useCallback((message: T | null) => setNotice(message), [])] as const;
}
