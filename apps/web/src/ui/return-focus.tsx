import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";

type FocusDocument = () => void;

const DocumentFocus = createContext<RefObject<FocusDocument | null> | null>(null);

/** Hält fest, wie das offene Dokument den Fokus bekommt; ohne offenes Dokument nichts. */
export const DocumentFocusProvider = ({ children }: { children: ReactNode }) => {
  const focusDocument = useRef<FocusDocument | null>(null);
  return <DocumentFocus value={focusDocument}>{children}</DocumentFocus>;
};

/** Der Editor meldet, wie sein Dokument den Fokus bekommt, solange er offen ist. */
export const useDocumentFocus = (focusDocument: FocusDocument | null) => {
  const current = useContext(DocumentFocus);
  useEffect(() => {
    if (!current) return;
    current.current = focusDocument;
    return () => {
      current.current = null;
    };
  }, [current, focusDocument]);
};

const hasLostFocus = () => document.activeElement === null || document.activeElement === document.body;

/**
 * In Kontexts Frame (docs/kontext.md) tippt die Person vielleicht schon auf dessen Seite, wenn ein
 * Dialog erst mit der Antwort des Servers zugeht; `focus()` holte ihr den Fokus von dort weg.
 */
const isHostPageFocused = () => window.parent !== window && !document.hasFocus();

/**
 * Ob ein modaler Dialog offen ist. Die Engine nimmt Fokus und Tasten in ihrem Frame auch dahinter an,
 * und die Ordnerseite bekäme, was man auf den Dialog zieht (files/use-upload.ts).
 */
export const isBehindDialog = () => document.querySelector("dialog:modal") !== null;

/** Der Finger ist der Hauptzeiger: Der Fokus im Dokument öffnete dort die Bildschirmtastatur. */
const isTouchScreen = () => window.matchMedia("(pointer: coarse)").matches;

/** Ein Knopf, den die Maus angeklickt hat und nicht die Tastatur; in einem Dialog bleibt er der Ort. */
const isClickedButton = (element: Element | null): element is HTMLButtonElement =>
  element instanceof HTMLButtonElement && !element.matches(":focus-visible") && !element.closest("dialog");

/** Das fokussierte Element, auch in einem Frame: das Namensfeld der Tabelle oder die Eingabe der Engine. */
const focusedElement = (): Element | null => {
  const active = document.activeElement;
  return active instanceof HTMLIFrameElement ? (active.contentDocument?.activeElement ?? null) : active;
};

/** Ein Element im Frame gehört zu dessen eigenem HTMLElement, `instanceof` griffe dort nicht. */
const focusAgain = (element: Element | null) => {
  if (element?.isConnected) (element as HTMLElement).focus();
};

/**
 * Gibt den Fokus zurück, wenn etwas über dem Dokument zugeht (Dialog, Suchleiste), damit das Tippen
 * nicht auf der Seite landet (WCAG 2.4.3): an das Element, das ihn vorher hatte, etwa den Knopf in
 * der Werkzeugleiste, sonst ins Dokument. Das Dokument liegt in einem Frame; dorthin gibt der
 * Browser ihn nach einem <dialog> nicht zurück, und ein Menüeintrag ist dann schon weg.
 * Mit der Maus angeklickt, behält ein Knopf ihn nicht: Wer so arbeitet, tippt im Dokument weiter,
 * und die Leertaste löste den Knopf noch einmal aus. So macht es auch web-apps (documenteditor/main
 * Main.js onEditComplete); Safari fokussiert angeklickte Knöpfe gar nicht erst.
 * Wer den Fokus inzwischen hat, behält ihn, und ohne offenes Dokument bleibt es beim Browser. Liegt
 * noch ein Dialog darüber, geht er nicht ins Dokument.
 */
export const useReturnFocus = (open: boolean) => {
  const focusDocument = useContext(DocumentFocus);
  const before = useRef<Element | null>(null);
  const escaped = useRef(false);

  // Vor jedem useEffect: Dort nimmt sich, was aufgeht, den Fokus.
  useLayoutEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    // Den Knopf merkte sich sonst auch der <dialog> und gäbe ihm den Fokus selbst zurück.
    if (focusDocument?.current && isClickedButton(active) && !isTouchScreen()) active.blur();
    before.current = focusedElement();
  }, [open, focusDocument]);

  // Die Suchleiste ist nicht modal: Wer zwischendurch ins Dokument geht, war zuletzt dort. Firefox
  // nennt den Frame erst nach dem `blur` als aktives Element. Escape kommt von einer richtigen
  // Tastatur; dann geht im Dokument auch am Tablet keine Bildschirmtastatur auf.
  useEffect(() => {
    if (!open) return;
    const onBlur = () =>
      setTimeout(() => {
        if (document.activeElement instanceof HTMLIFrameElement) before.current = focusedElement();
      });
    const onKey = (event: KeyboardEvent) => {
      escaped.current = event.key === "Escape";
    };
    escaped.current = false;
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    return () => {
      const previous = before.current;
      const mayOpenKeyboard = isTouchScreen() && !escaped.current;
      const isInDocument = previous !== null && previous.ownerDocument !== document;
      // Erst wenn der Dialog zu ist, davor nimmt die Seite dahinter keinen Fokus an, und erst nach
      // dem Klick, der ihn schloss: Der Browser setzt den Fokus nach `pointerdown` noch einmal.
      setTimeout(() => {
        if (!focusDocument?.current || !hasLostFocus() || isHostPageFocused()) return;
        if (!isInDocument) focusAgain(previous);
        if (!hasLostFocus() || isBehindDialog() || mayOpenKeyboard) return;
        if (isInDocument) focusAgain(previous);
        if (hasLostFocus()) focusDocument.current();
      });
    };
  }, [open, focusDocument]);
};
