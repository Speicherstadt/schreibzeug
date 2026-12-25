import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { EDGE, FREE, limitHeight, measure } from "./fit-height";
import { type MenuItem, MenuList } from "./menu";
import { useReturnFocus } from "./return-focus";

export type ContextMenuProps = {
  /** Where the click was, in the coordinates of the window; `byKeys`: opened by a key, not a click. */
  at: { x: number; y: number; byKeys: boolean };
  label: string;
  groups: MenuItem[][];
  onClose: () => void;
};

/**
 * A menu at the point of a right click. It moves left or up when it would leave the window, and scrolls when it is
 * higher than that. It closes on a click elsewhere, Escape, when the focus goes elsewhere on the page (F6), or when
 * the window loses it to the document, which gets the focus back (return-focus.tsx).
 */
export const ContextMenu = ({ at: { x, y, byKeys }, label, groups, onClose }: ContextMenuProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: x, top: y });
  useReturnFocus(true);

  useLayoutEffect(() => {
    const move = () => {
      if (!ref.current) return;
      const { clientWidth, clientHeight } = document.documentElement;
      Object.assign(ref.current.style, FREE);
      limitHeight(ref.current, measure(ref.current), clientHeight - EDGE);
      // Neu gemessen, steht die Liste wieder oben: Der Eintrag mit Fokus bleibt zu sehen.
      if (ref.current.contains(document.activeElement))
        document.activeElement?.scrollIntoView({ block: "nearest" });
      const box = ref.current.getBoundingClientRect();
      setPlace({
        left: Math.max(EDGE, Math.min(x, clientWidth - box.width - EDGE)),
        top: Math.max(EDGE, Math.min(y, clientHeight - box.height - EDGE)),
      });
    };
    move();
    window.addEventListener("resize", move);
    return () => window.removeEventListener("resize", move);
  }, [x, y]);

  // The first entry takes the focus: keys work in the menu, and the window holds the focus, so a
  // click back into the document (its frame) blurs the window and closes the menu. The ring shows where
  // it is after a key; the browser cannot tell, as the key went to the frame (regions.ts).
  useEffect(() => {
    ref.current
      ?.querySelector<HTMLElement>("[role^='menuitem']:not(:disabled)")
      ?.focus({ focusVisible: byKeys });
  }, [byKeys]);

  // Vor jedem useEffect wieder da: Dort nimmt sich die Suchleiste den Fokus, und `onClose` ist mit jedem
  // Rendern neu.
  useLayoutEffect(() => {
    const menu = ref.current;
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    // Unter Windows meldet die Menütaste ihr Kontextmenü beim Loslassen, dann schon am Eintrag mit dem
    // Fokus: Ohne das öffnete sich das Menü des Browsers über diesem.
    const onNativeMenu = (event: MouseEvent) => {
      if (ref.current?.contains(event.target as Node)) event.preventDefault();
    };
    // Ohne Ziel verlässt der Fokus die Seite (`blur`), oder der Eintrag ist weg.
    const onFocusOut = ({ relatedTarget }: FocusEvent) => {
      if (relatedTarget && !menu?.contains(relatedTarget as Node)) onClose();
    };
    menu?.addEventListener("focusout", onFocusOut);
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("contextmenu", onNativeMenu);
    document.addEventListener("keydown", onKey);
    window.addEventListener("blur", onClose);
    return () => {
      menu?.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("contextmenu", onNativeMenu);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      style={{ left: place.left, top: place.top }}
      className="fixed z-30 max-w-[calc(100vw-1rem)] rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 shadow-lg"
    >
      <MenuList label={label} groups={groups} onDone={onClose} />
    </div>
  );
};
