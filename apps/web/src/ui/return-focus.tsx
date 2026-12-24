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

/** Die Engine nimmt Fokus und Tasten in ihrem Frame auch hinter einem modalen Dialog an. */
const isBehindDialog = () => document.querySelector("dialog:modal") !== null;

/** Der Finger ist der Hauptzeiger: Der Fokus im Dokument öffnete dort die Bildschirmtastatur. */
const isTouchScreen = () => window.matchMedia("(pointer: coarse)").matches;

/** Im Frame des Dokuments das Element darin, etwa das Namensfeld der Tabelle, sonst das der Seite. */
const focusedElement = (): Element | null => {
  const active = document.activeElement;
  return active instanceof HTMLIFrameElement ? (active.contentDocument?.activeElement ?? null) : active;
};

/**
 * Gibt den Fokus zurück, wenn etwas über dem Dokument zugeht (Dialog, Suchleiste), damit das Tippen
 * nicht auf der Seite landet (WCAG 2.4.3): an das Element, das ihn vorher hatte, etwa den Knopf in
 * der Werkzeugleiste oder das Namensfeld der Tabelle, sonst ins Dokument. Das Dokument liegt in einem
 * Frame; dorthin gibt der Browser ihn nach einem <dialog> nicht zurück, und ein Menüeintrag ist dann
 * schon weg. Wer den Fokus inzwischen hat, behält ihn, und ohne offenes Dokument bleibt es beim
 * Browser. Liegt noch ein Dialog darüber, geht er nicht ins Dokument.
 */
export const useReturnFocus = (open: boolean) => {
  const focusDocument = useContext(DocumentFocus);
  const before = useRef<Element | null>(null);

  // Vor jedem useEffect: Dort nimmt sich, was aufgeht, den Fokus.
  useLayoutEffect(() => {
    if (open) before.current = focusedElement();
  }, [open]);

  // Die Suchleiste ist nicht modal: Wer zwischendurch ins Dokument geht, war zuletzt dort. Firefox
  // nennt den Frame erst nach dem `blur` als aktives Element.
  useEffect(() => {
    if (!open) return;
    const onBlur = () =>
      setTimeout(() => {
        if (document.activeElement instanceof HTMLIFrameElement) before.current = focusedElement();
      });
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    return () => {
      const previous = before.current;
      // Erst wenn der Dialog wirklich zu ist: Davor nimmt die Seite dahinter keinen Fokus an.
      queueMicrotask(() => {
        if (!focusDocument?.current || !hasLostFocus() || isHostPageFocused()) return;
        const mayEnterDocument = !isBehindDialog() && !isTouchScreen();
        // Ein Element im Frame ist kein HTMLElement dieses Fensters.
        if (previous?.ownerDocument === document || mayEnterDocument)
          (previous as HTMLElement | null)?.focus();
        if (hasLostFocus() && mayEnterDocument) focusDocument.current();
      });
    };
  }, [open, focusDocument]);
};
