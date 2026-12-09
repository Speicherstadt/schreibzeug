/**
 * Wie oft ein Schlüssel (ein Link, eine Adresse) in einem Zeitfenster etwas tun darf: ein festes
 * Fenster je Schlüssel, im Speicher des Prozesses. Für die Routen ohne Konto (routes.ts), bei denen
 * es keine Sitzung gibt, die Better Auths Begrenzung zählen könnte.
 */
export type Throttle = (
  key: string,
  now?: number,
) => { allowed: true } | { allowed: false; retryAfter: number };

/** Ab so vielen Schlüsseln werden abgelaufene Fenster aufgeräumt, damit der Speicher nicht wächst. */
const PRUNE_AT = 10_000;

export const createThrottle = ({ limit, windowMs }: { limit: number; windowMs: number }): Throttle => {
  const windows = new Map<string, { start: number; count: number }>();
  return (key, now = Date.now()) => {
    if (windows.size >= PRUNE_AT) {
      for (const [other, window] of windows) if (now - window.start >= windowMs) windows.delete(other);
    }
    const window = windows.get(key);
    if (!window || now - window.start >= windowMs) {
      windows.set(key, { start: now, count: 1 });
      return { allowed: true };
    }
    window.count += 1;
    if (window.count <= limit) return { allowed: true };
    return { allowed: false, retryAfter: Math.ceil((window.start + windowMs - now) / 1000) };
  };
};
