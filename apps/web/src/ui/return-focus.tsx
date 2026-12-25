import {
  type ChangeEvent,
  createContext,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { toolbarItems } from "./roving-toolbar";

type FocusDocument = () => void;

const DocumentFocus = createContext<RefObject<FocusDocument | null> | null>(null);

/** Hält fest, wie das offene Dokument den Fokus bekommt; ohne offenes Dokument nichts. */
export const DocumentFocusProvider = ({ children }: { children: ReactNode }) => {
  const focusDocument = useRef<FocusDocument | null>(null);
  return <DocumentFocus value={focusDocument}>{children}</DocumentFocus>;
};

/**
 * Der Editor meldet, wie sein Dokument den Fokus bekommt, solange er offen ist; `null`, solange es lädt.
 * Geht währenddessen ein Dialog zu, bekommt das Dokument ihn nach dem Laden: Beim PDF holt die Engine ihn sich
 * nur, bevor die Seiten da sind, also vielleicht noch hinter dem Dialog (editor-core frame.ts, leaveFocusToDialog).
 */
export const useDocumentFocus = (focusDocument: FocusDocument | null) => {
  const current = useContext(DocumentFocus);
  const isAwaited = useRef(false);
  useEffect(() => {
    if (!current) return;
    current.current = focusDocument;
    return () => {
      current.current = null;
    };
  }, [current, focusDocument]);
  useEffect(() => {
    if (focusDocument) {
      const mayFocus = hasLostFocus() && !isBehindDialog() && !isHostPageFocused() && !isTouchScreen();
      if (isAwaited.current && mayFocus) focusDocument();
      isAwaited.current = false;
      return;
    }
    const onClose = () => {
      isAwaited.current = true;
    };
    // `close` steigt nicht auf, kommt beim Abstieg aber hier vorbei.
    document.addEventListener("close", onClose, true);
    return () => document.removeEventListener("close", onClose, true);
  }, [focusDocument]);
};

const hasLostFocus = () => document.activeElement === null || document.activeElement === document.body;

/**
 * In Kontexts Frame (docs/kontext.md) tippt die Person vielleicht schon auf dessen Seite, wenn ein
 * Dialog erst mit der Antwort des Servers zugeht; `focus()` holte ihr den Fokus von dort weg.
 */
const isHostPageFocused = () => window.parent !== window && !document.hasFocus();

/**
 * Ob ein modaler Dialog offen ist. Der Frame der Engine nähme Fokus und Tasten mit `win.focus()` auch
 * dahinter an (`element.focus()` hält dort leaveFocusToDialog auf), und die Ordnerseite bekäme, was man auf
 * den Dialog zieht (files/use-upload.ts).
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
 * Gibt den Fokus zurück, wenn etwas über dem Dokument zugeht (Dialog, Suchleiste, Menü), damit das Tippen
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
  const clicked = useRef<HTMLButtonElement | null>(null);
  const escaped = useRef(false);

  // Vor jedem useEffect: Dort nimmt sich, was aufgeht, den Fokus.
  useLayoutEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    clicked.current = isClickedButton(active) && !isTouchScreen() ? active : null;
    before.current = clicked.current ? null : focusedElement();
  }, [open]);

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
      const opener = clicked.current;
      const mayOpenKeyboard = isTouchScreen() && !escaped.current;
      const isInDocument = previous !== null && previous.ownerDocument !== document;
      // Erst wenn der Dialog zu ist, davor nimmt die Seite dahinter keinen Fokus an, und erst nach
      // dem Klick, der ihn schloss: Der Browser setzt den Fokus nach `pointerdown` noch einmal.
      setTimeout(() => {
        if (!focusDocument?.current || isHostPageFocused()) return;
        // Ein <dialog> und ein Menü geben ihn dem Knopf selbst zurück.
        if (opener && document.activeElement === opener) opener.blur();
        if (!hasLostFocus()) return;
        if (!isInDocument) focusAgain(previous);
        if (!hasLostFocus() || isBehindDialog() || mayOpenKeyboard) return;
        if (isInDocument) focusAgain(previous);
        if (hasLostFocus()) focusDocument.current();
      });
    };
  }, [open, focusDocument]);
};

/**
 * Ein Knopf oder eine Liste in einer Werkzeugleiste, mit der Maus bedient, gibt den Fokus ins
 * Dokument: Sonst schaltete die Leertaste beim Weitertippen „Fett“ wieder aus, und Buchstaben
 * wählten in der Liste eine andere Schriftart. Mit der Tastatur bleibt er, wo er ist. Die Handler
 * gehören an das Element um die Leisten; was ein Knopf aufklappt, hat `useReturnFocus`.
 */
export const useToolbarFocus = () => {
  const focusDocument = useContext(DocumentFocus);
  const pointed = useRef<EventTarget | null>(null);
  const leave = (control: HTMLElement) =>
    setTimeout(() => {
      const isHere = document.activeElement === control || hasLostFocus();
      if (!isHere || control.getAttribute("aria-expanded") === "true") return;
      if (!isHostPageFocused() && !isBehindDialog() && !isTouchScreen()) focusDocument?.current?.();
    });
  return {
    onPointerDownCapture: (event: PointerEvent) => {
      pointed.current = event.target;
    },
    onKeyDownCapture: () => {
      pointed.current = null;
    },
    onClick: ({ target, detail }: MouseEvent) => {
      // Ohne Zeiger, also von der Tastatur oder einem Screenreader, ist `detail` 0 (wie in menu-bar.tsx).
      if (detail === 0) return;
      const button = target instanceof Element ? target.closest("button") : null;
      const toolbar = button?.closest<HTMLElement>('[role="toolbar"]');
      if (button && toolbar && toolbarItems(toolbar).includes(button)) leave(button);
    },
    onChange: ({ target }: ChangeEvent<HTMLElement>) => {
      if (target instanceof HTMLSelectElement && target === pointed.current) leave(target);
    },
  };
};
