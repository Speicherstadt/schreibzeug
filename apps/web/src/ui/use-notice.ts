import { useCallback, useEffect, useState } from "react";

/**
 * A short message that goes away by itself after a few seconds, or at once with null; a text, or `T` for one that says
 * more (files/table-notice.ts). A declaration, as `<T>(` would read as JSX to i18n.test.ts.
 */
export function useNotice<T = string>(durationMs = 6000) {
  const [notice, setNotice] = useState<T | null>(null);
  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => setNotice(null), durationMs);
    return () => clearTimeout(timer);
  }, [notice, durationMs]);
  return [notice, useCallback((message: T | null) => setNotice(message), [])] as const;
}
