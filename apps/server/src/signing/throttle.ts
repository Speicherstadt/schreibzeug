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
 * die ältere Hälfte: Wer so viele Netze hat, kommt um die Grenze je Adresse ohnehin herum, aber nicht
 * an Speicher und Rechenzeit des Servers. Ein vergessener Link bekommt so zehn Versuche mehr für
 * 50 000 Anfragen anderer Schlüssel; das lohnt nicht (sicherheit-pruefen zu #168, Runde 2).
 */
const MAX_KEYS = 100_000;

type Window = { start: number; count: number };

/**
 * Zwei Generationen statt einer Map, die aufgeräumt werden muss: Neue und benutzte Fenster liegen in
 * `current`. Nach jedem Zeitfenster, und wenn `current` die halbe Obergrenze erreicht, wird sie zu
 * `previous`, und die alte `previous` fällt weg. Ein Fenster aus `previous` ist nach dem Wechsel
 * spätestens abgelaufen, wenn es wegfällt. Nichts läuft je über alle Einträge (Befund 1), und nichts
 * verdrängt einzeln am Anfang einer Map (Befund 3: in Bun lief das über die Lücken gelöschter Einträge).
 */
export const createThrottle = ({
  limit,
  windowMs,
  maxKeys = MAX_KEYS,
}: {
  limit: number;
  windowMs: number;
  maxKeys?: number;
}): Throttle => {
  let current = new Map<string, Window>();
  let previous = new Map<string, Window>();
  let turned = 0;
  const turn = (now: number) => {
    previous = current;
    current = new Map();
    turned = now;
  };
  const find = (key: string): Window | undefined => {
    const recent = current.get(key);
    if (recent) return recent;
    const older = previous.get(key);
    if (older) current.set(key, older);
    return older;
  };
  return (key, now = Date.now()) => {
    if (now - turned >= windowMs) turn(now);
    let window = find(key);
    if (!window || now - window.start >= windowMs) {
      window = { start: now, count: 0 };
      current.set(key, window);
    }
    window.count += 1;
    if (current.size >= maxKeys / 2) turn(now);
    if (window.count <= limit) return { allowed: true };
    return { allowed: false, retryAfter: Math.ceil((window.start + windowMs - now) / 1000) };
  };
};
