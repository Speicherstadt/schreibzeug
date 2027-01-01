import type { InputHTMLAttributes, Ref, TextareaHTMLAttributes } from "react";
import { FOCUS_RING } from "./focus-ring";

/**
 * Wie jedes Feld aussieht, ob Eingabe, mehrzeiliger Text oder Auswahl (ui/select.tsx). Bei erzwungenen
 * Farben fällt die Fehlerfarbe weg; dort zeigt ein dickerer Rand das ungültige Feld.
 */
export const FIELD = `min-w-0 rounded-md border border-[var(--input)] bg-[var(--background)] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] aria-invalid:border-[var(--danger)] forced-colors:aria-invalid:border-3 disabled:opacity-40 ${FOCUS_RING}`;

/** Ein Feld zum Kopieren (Link, Token) statt zum Tippen. */
const READ_ONLY = "[&[readonly]]:bg-[var(--muted)] [&[readonly]]:font-mono [&[readonly]]:text-xs";

/** Auf dem Handy 16 px: Bei kleinerer Schrift zoomt Safari auf dem iPhone beim Antippen in die Seite. */
export const FIELD_TEXT = "text-base sm:text-sm";

/** Auf dem Handy 44 px hoch (WCAG 2.5.5); ab `sm`: md in Formularen, sm neben den 32 px hohen Knöpfen. */
const heights = { sm: "h-11 px-2 sm:h-8", md: "h-11 px-3 sm:h-9" };

export type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "height"> & {
  height?: keyof typeof heights;
  ref?: Ref<HTMLInputElement> | undefined;
};

/** Ein einzeiliges Feld; das Label setzt die aufrufende Stelle. */
export const Input = ({ height = "md", className = "", ...props }: InputProps) => (
  <input {...props} className={`${FIELD} ${READ_ONLY} ${FIELD_TEXT} ${heights[height]} ${className}`} />
);

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> };

/** Ein mehrzeiliges Feld. */
export const Textarea = ({ className = "", ...props }: TextareaProps) => (
  <textarea {...props} className={`${FIELD} px-3 py-2 ${FIELD_TEXT} ${className}`} />
);
