import type { ButtonHTMLAttributes, KeyboardEvent, MouseEvent, Ref } from "react";
import { FOCUS_RING } from "./focus-ring";

type Variant = "primary" | "outline" | "ghost" | "toggle";

const base =
  "inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors " +
  `${FOCUS_RING} ` +
  "disabled:pointer-events-none disabled:opacity-40";

const variants: Record<Variant, string> = {
  // Der durchsichtige Rand wird mit erzwungenen Farben (Kontrastmodus) sichtbar; dort fällt die Fläche weg. Mit dem
  // Innenabstand ergibt er 16 px.
  primary:
    "h-9 px-[calc(1rem-1px)] border border-transparent bg-[var(--primary)] text-[var(--primary-foreground)] " +
    "hover:opacity-90",
  outline: "h-9 px-3 border border-[var(--border)] bg-[var(--background)] hover:bg-[var(--muted)]",
  ghost:
    "h-8 min-w-8 px-2 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]",
  toggle:
    "h-8 min-w-8 px-2 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] " +
    "aria-pressed:bg-[var(--border)] aria-pressed:text-[var(--foreground)]",
};

/** A finger's size on a phone (44 px, WCAG 2.5.5); from `sm` on the variant's own size. */
export const TOUCH_SIZE = "max-sm:h-11 max-sm:min-w-11";

/** Für Rückfragen: umbricht in großer Schrift, statt aus dem Dialog zu ragen; am Handy so hoch wie `TOUCH_SIZE`. */
export const WRAPPING = "h-auto! py-1 min-h-9 max-sm:min-h-11";

/**
 * Unlike `WRAPPING` only on a phone, for a long label in a list or a form: with larger text it breaks inside the
 * button, if need be within a word, and the button grows from a finger's size.
 */
export const PHONE_WRAPPING =
  "max-sm:h-auto max-sm:min-h-11 max-sm:py-1 hyphens-auto [overflow-wrap:anywhere]";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  /**
   * Seine Anfrage läuft: gesperrt für Klick, Tastatur und Absenden (auch Enter im Textfeld klickt ihn).
   * Anders als mit `disabled` behält er den Fokus, etwa für den nächsten Versuch nach einem Fehler.
   * Auch `false` heißt, dass er sendet: Gehaltenes Enter löst ihn dann nur einmal aus.
   */
  busy?: boolean | undefined;
  ref?: Ref<HTMLButtonElement>;
};

/** Wie ein Knopf aussehen, etwa für einen Link, der wie eine Aktion wirkt. */
export const buttonClass = (variant: Variant = "outline"): string => `${base} ${variants[variant]}`;

const preventClick = (event: MouseEvent) => event.preventDefault();

/** Mit dem Fokus auf dem Knopf sendete die gehaltene Taste nach jeder Antwort noch einmal. */
const preventRepeat = (event: KeyboardEvent) => {
  if (event.repeat && event.key === "Enter") event.preventDefault();
};

export const Button = ({
  variant = "outline",
  className = "",
  type = "button",
  busy,
  onClick,
  "aria-disabled": ariaDisabled,
  ...props
}: ButtonProps) => (
  <button
    type={type}
    // `!`, weil `hover:opacity-90` sonst gewänne; `pointer-events-none` nähme beim Klick den Fokus.
    className={`${buttonClass(variant)} ${busy ? "opacity-40!" : ""} ${className}`}
    aria-disabled={busy || ariaDisabled}
    onClick={busy ? preventClick : onClick}
    onKeyDown={busy === undefined ? undefined : preventRepeat}
    {...props}
  />
);

/** A button's word, kept for screen readers on a phone, where the button shows only its icon. */
export const ButtonLabel = ({ children }: { children: string }) => (
  <span className="sr-only sm:not-sr-only">{children}</span>
);
