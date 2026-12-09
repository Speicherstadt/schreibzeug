/**
 * Wie oft ein Schlüssel (ein Link, eine Adresse) in einem Zeitfenster etwas tun darf: ein festes
 * Fenster je Schlüssel, im Speicher des Prozesses. Für die Routen ohne Konto (routes.ts), bei denen
 * es keine Sitzung gibt, die Better Auths Begrenzung zählen könnte.
 */
export type Throttle = (
  key: string,
  now?: number,
) => { allowed: true } | { allowed: false; retryAfter: number };

/**
 * Höchstens so viele Schlüssel hält eine Drosselung (je Eintrag gut 100 Byte). Darüber vergisst sie
 * den ältesten: Wer so viele Netze hat, kommt um die Grenze je Adresse ohnehin herum, aber nicht an
 * Speicher und Rechenzeit des Servers.
 */
const MAX_KEYS = 100_000;

export const createThrottle = ({
  limit,
  windowMs,
  maxKeys = MAX_KEYS,
}: {
  limit: number;
  windowMs: number;
  maxKeys?: number;
}): Throttle => {
  // In der Reihenfolge, in der die Fenster begannen (ein neues Fenster setzt den Schlüssel neu ein).
  const windows = new Map<string, { start: number; count: number }>();
  let pruned = 0;
  return (key, now = Date.now()) => {
    // Abgelaufene Fenster räumt sie höchstens einmal je Fenster auf, sonst liefe bei vielen offenen
    // Fenstern jeder Aufruf über alle (sicherheit-pruefen zu #168, Befund 1).
    if (now - pruned >= windowMs) {
      for (const [other, window] of windows) if (now - window.start >= windowMs) windows.delete(other);
      pruned = now;
    }
    const window = windows.get(key);
    if (!window || now - window.start >= windowMs) {
      windows.delete(key);
      if (windows.size >= maxKeys) {
        const oldest = windows.keys().next();
        if (!oldest.done) windows.delete(oldest.value);
      }
      windows.set(key, { start: now, count: 1 });
      return { allowed: true };
    }
    window.count += 1;
    if (window.count <= limit) return { allowed: true };
    return { allowed: false, retryAfter: Math.ceil((window.start + windowMs - now) / 1000) };
  };
};
