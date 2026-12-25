/** Der Ring um das Element mit Tastaturfokus, für Knöpfe und Felder gleich (DESIGN.md, „Bausteine“). */
export const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--foreground)]";

/** Derselbe Ring innen, wo eine scrollende Leiste ihn außen abschnitte (Blattreiter). */
export const FOCUS_RING_INSIDE =
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--foreground)]";

/**
 * Derselbe Ring innen, in der Schriftfarbe einer mit `--primary` gefüllten Fläche: für Knöpfe, um die ein Rahmen den
 * Ring außen abschneidet (Ansicht einer Notiz).
 */
export const FOCUS_RING_ON_PRIMARY =
  "focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[var(--primary-foreground)]";

/**
 * Der Ring auf einem Farbfeld: innen, denn der Umriss außen heißt dort „gewählt“, und hell und dunkel, denn eins von
 * beiden hebt sich von jeder Farbe ab.
 */
export const FOCUS_RING_ON_COLOR =
  "not-aria-pressed:focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--background),inset_0_0_0_4px_var(--foreground)]";
