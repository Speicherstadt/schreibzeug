import {
  type ChangeEvent,
  createContext,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";

type FocusDocument = () => void;

const DocumentFocus = createContext<RefObject<FocusDocument | null> | null>(null);

/** Worauf die Maus zuletzt drückte; nach einem Tastendruck nichts mehr. */
const Pointed = createContext<RefObject<Element | null> | null>(null);

/** Hält fest, wie das offene Dokument den Fokus bekommt; ohne offenes Dokument nichts. */
export const DocumentFocusProvider = ({ children }: { children: ReactNode }) => {
  const focusDocument = useRef<FocusDocument | null>(null);
  const pointed = useRef<Element | null>(null);
  useEffect(() => {
    const onPointer = ({ target }: Event) => {
      pointed.current = target instanceof Element ? target : null;
    };
    const onKey = () => {
      pointed.current = null;
    };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);
  return (
    <DocumentFocus value={focusDocument}>
      <Pointed value={pointed}>{children}</Pointed>
    </DocumentFocus>
  );
};

/**
 * Der Editor meldet, wie sein Dokument den Fokus bekommt, solange er offen ist; `null`, solange es lädt.
 * Geht währenddessen ein Dialog zu oder verlässt jemand ein Feld, bekommt das Dokument ihn nach dem Laden: Beim
 * PDF holt die Engine ihn sich nur, bevor die Seiten da sind, also vielleicht, solange ihn dort noch jemand
 * benutzte (editor-core frame.ts, leaveFocusInUse).
 * In Kontexts Frame heißt „ohne Fokus“ auch, dass nur ein anderer Tab vorn ist. Dann bekommt es ihn, sobald die
 * Person zurückkommt und nichts anderes ihn hat.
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
      const giveFocus = () => {
        if (hasLostFocus() && !isBehindDialog() && !isHostPageFocused() && !isTouchScreen()) focusDocument();
      };
      if (isAwaited.current) giveFocus();
      isAwaited.current = false;
      return isHostPageFocused() ? onNextWindowFocus(giveFocus) : undefined;
    }
    const onLeave = () => {
      isAwaited.current = true;
    };
    // `close` steigt nicht auf, kommt beim Abstieg aber hier vorbei.
    document.addEventListener("close", onLeave, true);
    document.addEventListener("focusout", onLeave);
    return () => {
      document.removeEventListener("close", onLeave, true);
      document.removeEventListener("focusout", onLeave);
    };
  }, [focusDocument]);
};

/** Ruft `then` einmal auf, wenn das Fenster den Fokus bekommt; das angeklickte Element bekommt ihn erst danach. */
const onNextWindowFocus = (then: () => void) => {
  const stop = new AbortController();
  const onFocus = () => setTimeout(() => !stop.signal.aborted && then());
  window.addEventListener("focus", onFocus, { once: true, signal: stop.signal });
  return () => stop.abort();
};

const isNowhere = ({ activeElement, body }: Document) => activeElement === null || activeElement === body;

/**
 * Ob gerade niemand die Tasten bekommt. Auch dann, wenn der Frame der Engine den Fokus hat, aber darin kein Element:
 * So steht es nach „Kopieren“ im Menü (editor-core view.ts, `clipboardOf`).
 */
export const hasLostFocus = () => {
  const active = document.activeElement;
  const frame = active instanceof HTMLIFrameElement ? active.contentDocument : null;
  return isNowhere(document) || (frame !== null && isNowhere(frame));
};

/**
 * In Kontexts Frame (docs/internals/kontext-internals.md) tippt die Person vielleicht schon auf dessen Seite, wenn ein
 * Dialog erst mit der Antwort des Servers zugeht; `focus()` holte ihr den Fokus von dort weg.
 */
export const isHostPageFocused = () => window.parent !== window && !document.hasFocus();

/**
 * Ob ein modaler Dialog offen ist. Der Frame der Engine nähme Fokus und Tasten mit `win.focus()` auch
 * dahinter an (`element.focus()` hält dort leaveFocusInUse auf), und die Ordnerseite bekäme, was man auf
 * den Dialog zieht (files/use-upload.ts).
 */
export const isBehindDialog = () => document.querySelector("dialog:modal") !== null;

/** Der Finger ist der Hauptzeiger: Der Fokus im Dokument öffnete dort die Bildschirmtastatur. */
export const isTouchScreen = () => window.matchMedia("(pointer: coarse)").matches;

/**
 * Ein Knopf, den die Maus angeklickt hat und nicht die Tastatur; in einem Dialog bleibt er der Ort.
 * Hatte er den Fokus schon von der Tastatur, bleibt er auch nach einem Mausklick `:focus-visible`.
 */
const isClickedButton = (element: Element | null, pointed: Element | null): element is HTMLButtonElement =>
  element instanceof HTMLButtonElement &&
  (!element.matches(":focus-visible") || element.contains(pointed)) &&
  !element.closest("dialog");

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
 * Die zurückgegebene Funktion lässt ihn beim nächsten Schließen ins Dokument statt auf den Knopf und
 * sagt, ob es ihn dort bekommt: nicht ohne offenes Dokument und nicht auf Touch-Geräten.
 * Mit `isInEditor` lässt der angeklickte Knopf ihn auch los, solange das Dokument noch lädt: Dann holt ihn die
 * Engine oder `useDocumentFocus`. In der Dateiliste, wo keins kommt, behält er ihn.
 */
export const useReturnFocus = (open: boolean, isInEditor = false) => {
  const focusDocument = useContext(DocumentFocus);
  const before = useRef<Element | null>(null);
  const clicked = useRef<HTMLButtonElement | null>(null);
  const escaped = useRef(false);
  const pointed = useContext(Pointed);
  const toDocument = useRef(false);

  // Vor jedem useEffect: Dort nimmt sich, was aufgeht, den Fokus.
  useLayoutEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    toDocument.current = false;
    clicked.current = isClickedButton(active, pointed?.current ?? null) && !isTouchScreen() ? active : null;
    before.current = clicked.current ? null : focusedElement();
  }, [open, pointed]);

  // Die Suchleiste ist nicht modal: Wer zwischendurch ins Dokument geht, war zuletzt dort. Firefox
  // nennt den Frame erst nach dem `blur` als aktives Element. Escape kommt von einer richtigen
  // Tastatur; dann geht im Dokument auch am Tablet keine Bildschirmtastatur auf.
  useEffect(() => {
    if (!open) return;
    const onBlur = () =>
      setTimeout(() => {
        if (!(document.activeElement instanceof HTMLIFrameElement)) return;
        before.current = focusedElement();
        // Wer später wieder auf dem Knopf steht, kam mit der Tastatur dorthin zurück.
        clicked.current = null;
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
        if ((!focusDocument?.current && !isInEditor) || isHostPageFocused()) return;
        // Ein <dialog> und ein Menü geben ihn dem Knopf selbst zurück.
        if (opener && document.activeElement === opener) opener.blur();
        if (!focusDocument?.current || !hasLostFocus()) return;
        if (!isInDocument && !toDocument.current) focusAgain(previous);
        if (!hasLostFocus() || isBehindDialog() || mayOpenKeyboard) return;
        if (isInDocument) focusAgain(previous);
        if (hasLostFocus()) focusDocument.current();
      });
    };
  }, [open, focusDocument, isInEditor]);

  return () => {
    toDocument.current = Boolean(focusDocument?.current) && !isTouchScreen();
    return toDocument.current;
  };
};

/**
 * Gibt den Fokus ins Dokument, wenn ein Feld fertig ist, etwa der Dateiname. Auf Touch-Geräten nur nach Escape: Das
 * kommt von einer richtigen Tastatur.
 */
export const useLeaveToDocument = () => {
  const focusDocument = useContext(DocumentFocus);
  return ({ escaped = false } = {}) => {
    if (isHostPageFocused() || isBehindDialog() || (isTouchScreen() && !escaped)) return;
    focusDocument?.current?.();
  };
};

/** Was ein Knopf aufklappt, und Dialoge: Sie geben den Fokus selbst zurück (`useReturnFocus`). */
const OPENED = '[role="menu"], [data-panel], [role="dialog"], dialog';

/**
 * Ein Knopf oder eine Liste rund um das Dokument (Kopfzeile, Werkzeugleiste, Blattleiste, …), mit der
 * Maus bedient, gibt den Fokus ins Dokument: Sonst schaltete die Leertaste beim Weitertippen „Fett“
 * wieder aus oder legte noch ein Blatt an, und Buchstaben wählten in der Liste eine andere
 * Schriftart. Mit der Tastatur bleibt er, wo er ist. Die Handler gehören an das Element um die
 * Knöpfe.
 */
export const useClickFocus = () => {
  const leaveToDocument = useLeaveToDocument();
  const pointed = useContext(Pointed);
  const leave = (control: HTMLElement) => {
    const isHere = document.activeElement === control || hasLostFocus();
    if (!isHere || control.getAttribute("aria-expanded") === "true") return;
    leaveToDocument();
  };
  return {
    onClick: ({ target, detail }: MouseEvent) => {
      // Von der Tastatur ist `detail` 0 (wie in menu-bar.tsx).
      if (detail === 0) return;
      const button = target instanceof Element ? target.closest("button") : null;
      // Nach dem Klick und dem Rendern, das er auslöst, aber vor der nächsten Taste: Beim Speichern steht
      // die Seite, solange die Engine die Datei schreibt, und was derweil getippt wird, wartet schon.
      if (button && !button.closest(OPENED)) queueMicrotask(() => leave(button));
    },
    onChange: ({ target }: ChangeEvent<HTMLElement>) => {
      if (target instanceof HTMLSelectElement && target === pointed?.current) setTimeout(() => leave(target));
    },
  };
};

/** Holt nach, was hinter einem modalen Dialog niemand hört: `act` läuft, sobald keiner mehr offen ist. */
export const useOnceUncovered = (waiting: boolean, act: () => void) =>
  useEffect(() => {
    if (!waiting) return;
    const check = () => {
      if (!isBehindDialog()) act();
    };
    // Bei jedem Rendern: Ging der Dialog mit seiner Zeile, ist er weg, ohne dass ein `close` kommt.
    check();
    // `close` steigt nicht auf, kommt beim Abstieg aber hier vorbei.
    document.addEventListener("close", check, true);
    return () => document.removeEventListener("close", check, true);
  });
