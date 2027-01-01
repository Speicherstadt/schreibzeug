import type { Comment } from "@schreibzeug/editor-core";
import { type MouseEvent, useEffect, useRef } from "react";
import { hasLostFocus, isTouchScreen } from "../ui/return-focus";

/** Von der Tastatur ist `detail` 0; mit der Maus geht der Fokus ins Dokument (`useClickFocus`). */
const isFromKeyboard = ({ detail }: MouseEvent) => detail === 0;

/** Nur solange sie den Fokus hat, ist die Karte fokussierbar: Sonst bekäme sie ihn auch nach einem Klick auf den Text. */
const focusCard = (card: HTMLElement) => {
  card.tabIndex = -1;
  const release = () => {
    // Nur das Fenster hat den Fokus verloren: Ohne `tabindex` stünde er danach nirgends.
    if (document.activeElement === card) return;
    card.removeAttribute("tabindex");
    card.removeEventListener("blur", release);
  };
  card.addEventListener("blur", release);
  card.focus();
};

/**
 * Gesendet sperrt sich der Knopf und verlöre den Fokus. Er geht in das Feld, für die nächste Antwort; auf einem
 * Touch-Gerät auf die Karte, denn im Feld ginge die Bildschirmtastatur auf.
 */
export const focusAfterSend = (event: MouseEvent, field: HTMLElement | null) => {
  if (!isFromKeyboard(event) || !field) return;
  const card = field.closest("article");
  if (!isTouchScreen()) field.focus();
  else if (card) focusCard(card);
};

/**
 * Mit der Karte verschwindet der Löschknopf, den die Tastatur gedrückt hat. Der Fokus geht auf die nächste Karte, nach
 * der letzten auf die davor, ohne eine weitere auf „Kommentare schließen“; `ordered` ist die Reihenfolge der Spalte.
 */
export const useFocusAfterRemove = (ordered: Comment[]) => {
  const panel = useRef<HTMLElement>(null);
  const removed = useRef<{ id: string; next: string | undefined } | null>(null);
  useEffect(() => {
    if (!removed.current || ordered.some(({ id }) => id === removed.current?.id)) return;
    const { next } = removed.current;
    removed.current = null;
    if (!hasLostFocus()) return;
    const card = [...(panel.current?.querySelectorAll<HTMLElement>("[data-comment]") ?? [])].find(
      (element) => element.dataset.comment === next,
    );
    if (card) focusCard(card);
    else panel.current?.querySelector<HTMLElement>("[data-close-comments]")?.focus();
  }, [ordered]);
  const rememberNext = (id: string, event: MouseEvent) => {
    const index = ordered.findIndex((comment) => comment.id === id);
    const next = (ordered[index + 1] ?? ordered[index - 1])?.id;
    removed.current = isFromKeyboard(event) ? { id, next } : null;
  };
  return { panel, rememberNext };
};
