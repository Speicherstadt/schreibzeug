import { useEffect, useRef } from "react";

/**
 * Setzt den Fokus nach dem nächsten Rendern: für Schritte, die das fokussierte Element aushängen
 * (ein Knopf verschwindet, eine Ansicht wechselt), damit der Fokus nicht auf die Seite fällt
 * (WCAG 2.4.3). `find` sucht das Ziel erst, wenn der neue Stand im DOM steht.
 */
export const useFocusLater = () => {
  const target = useRef<(() => HTMLElement | null | undefined) | null>(null);
  useEffect(() => {
    const find = target.current;
    if (!find) return;
    target.current = null;
    find()?.focus();
  });
  return (find: () => HTMLElement | null | undefined) => {
    target.current = find;
  };
};
