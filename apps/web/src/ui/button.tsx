import type { ButtonHTMLAttributes, Ref } from "react";

type Variant = "primary" | "outline" | "ghost" | "toggle";

const base =
  "inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--foreground)] " +
  "disabled:pointer-events-none disabled:opacity-40";

const variants: Record<Variant, string> = {
  primary: "h-9 px-4 bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90",
  outline: "h-9 px-3 border border-[var(--border)] bg-[var(--background)] hover:bg-[var(--muted)]",
  ghost:
    "h-8 min-w-8 px-2 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]",
  toggle:
    "h-8 min-w-8 px-2 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] " +
    "aria-pressed:bg-[var(--border)] aria-pressed:text-[var(--foreground)]",
};

/** A finger's size on a phone (44 px, WCAG 2.5.5); from `sm` on the variant's own size. */
export const TOUCH_SIZE = "max-sm:h-11 max-sm:min-w-11";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  ref?: Ref<HTMLButtonElement>;
};

/** Wie ein Knopf aussehen, etwa für einen Link, der wie eine Aktion wirkt. */
export const buttonClass = (variant: Variant = "outline"): string => `${base} ${variants[variant]}`;

export const Button = ({ variant = "outline", className = "", type = "button", ...props }: ButtonProps) => (
  <button type={type} className={`${buttonClass(variant)} ${className}`} {...props} />
);

/** A button's word, kept for screen readers on a phone, where the button shows only its icon. */
export const ButtonLabel = ({ children }: { children: string }) => (
  <span className="sr-only sm:not-sr-only">{children}</span>
);
