import type { FileNode } from "@schreibzeug/files-api";
import { X } from "lucide-react";
import { Fragment, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useUser } from "../account/context";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { FLOATING_NOTE, FloatingNote, useFloatingMessage } from "../ui/floating-message";
import { isBehindDialog, useOnceUncovered } from "../ui/return-focus";
import { useNotice } from "../ui/use-notice";
import { useShown } from "../ui/use-shown";
import { keepMissed, takeMissed, useHasMissed } from "./missed-failures";
import type { SortList } from "./sort";
import type { Notice, TableContext } from "./table-notice";

/** `id`: jede Bestätigung ist neu, auch mit demselben Text wie die davor. */
type Confirmed = Notice & { id: number };
/** `unheard`: kam hinter einem Dialog; `id` bleibt, wenn sie danach noch einmal kommt. */
type Failure = Notice & { id: number; unheard: boolean };
/** Eine Zeile, die gleich geht, und wohin der Fokus dann soll: die folgenden, dann die davor. */
type Leaving = { id: string; next: readonly string[] };

const focusRow = (body: HTMLElement | null, id: string, options?: FocusOptions) =>
  body?.querySelector(`tr[data-id="${id}"]`)?.querySelector<HTMLElement>("a, button")?.focus(options);

/** Die Zeilen, die gleich gehen: Nimmt eine den Fokus mit, geht er zur nächsten. */
const useLeavingRows = (
  shown: readonly FileNode[],
  body: RefObject<HTMLElement | null>,
  emptyNote: RefObject<HTMLElement | null>,
) => {
  const [leaving, setLeaving] = useState<readonly Leaving[]>([]);
  useEffect(() => {
    const here = new Set(shown.map((node) => node.id));
    const gone = leaving.filter(({ id }) => !here.has(id));
    if (gone.length === 0) return;
    setLeaving(leaving.filter(({ id }) => here.has(id)));
    // Only the focus the removed row took with it; one the user put elsewhere meanwhile stays there.
    const lost = !document.activeElement || document.activeElement === document.body;
    if (!lost) return;
    // Kam inzwischen nur Neues dazu (jemand anderes, ein anderer Tab), dann zur ersten Zeile.
    const next = gone.at(-1)?.next.find((id) => here.has(id)) ?? shown[0]?.id;
    if (!next) {
      // Es war der letzte Eintrag: weiter bei dem, was statt der Tabelle dasteht, nicht oben auf der Seite.
      emptyNote.current?.focus();
      return;
    }
    focusRow(body.current, next);
  }, [leaving, shown, body, emptyNote]);
  return {
    leave: (id: string) => {
      const index = shown.findIndex((node) => node.id === id);
      const next = [...shown.slice(index + 1), ...shown.slice(0, index).reverse()].map((node) => node.id);
      setLeaving((last) => [...last.filter((entry) => entry.id !== id), { id, next }]);
    },
    stay: (id: string) => setLeaving((last) => last.filter((entry) => entry.id !== id)),
  };
};

/** Was nach dem Verlassen einer anderen Liste scheiterte, in einer Meldung mit der, die hier schon steht. */
const joinMissed = (current: Failure | null, missed: readonly Notice[], id: number): Failure | null => {
  const first = current ?? missed[0];
  if (!first) return null;
  // Allein bleibt sie, wie sie ist: Ein „vielleicht“ (`about`) nimmt eine spätere Absage des Servers zurück.
  if (!current && missed.length === 1) return { ...first, id, unheard: false };
  const row = first.stays ?? first.about;
  return {
    look: "error",
    text: [...(current ? [current] : []), ...missed].map(({ text }) => text).join(" "),
    id,
    unheard: false,
    ...(row ? { stays: row } : {}),
    ...(first.back ? { back: first.back } : {}),
  };
};

/**
 * The messages of one table and where the focus goes when a row leaves it. A failure stays until
 * it is closed or the next action succeeds, and each message is a new one (`id`), so the same text
 * twice is heard twice. Kommt ein Fehler erst, wenn diese Liste verlassen ist, meldet ihn die nächste
 * (missed-failures.ts).
 */
export const useTableMessages = (
  shown: readonly FileNode[],
  list: SortList,
  body: RefObject<HTMLElement | null>,
  emptyNote: RefObject<HTMLElement | null>,
) => {
  const { id: userId } = useUser();
  const isOpen = useShown();
  const [notice, confirm] = useNotice<Confirmed>();
  const confirmed = useRef(0);
  const failed = useRef(0);
  const [failure, setFailure] = useState<Failure | null>(null);
  const { leave, stay } = useLeavingRows(shown, body, emptyNote);

  // Die Meldung steht schon da und kommt noch einmal als neue.
  useOnceUncovered(failure?.unheard === true, () =>
    setFailure((current) => (current === failure && current ? { ...current, unheard: false } : current)),
  );
  const [held, setHeld] = useState<readonly Notice[]>([]);
  const say = (next: Notice) => {
    confirmed.current += 1;
    confirm({ ...next, id: confirmed.current });
  };
  useOnceUncovered(held.length > 0, () => {
    // Eine Zeile für alle: Nacheinander hörte man nur die letzte.
    say({
      look: held.some(({ look }) => look === "shown") ? "shown" : "said",
      text: held.map(({ text }) => text).join(", "),
    });
    setHeld([]);
  });

  // Nur die Meldung, die beim Start der Aktion schon dastand: Ein Fehler, der erst danach kam, bleibt.
  const settle = () => setFailure((current) => (current?.id === failure?.id ? null : current));
  const context: TableContext = {
    list,
    announce: (next) => {
      if (!isOpen.current) {
        if (next.look === "error") keepMissed(userId, next);
        return;
      }
      if (next.look === "error") {
        if (next.stays) stay(next.stays);
        failed.current += 1;
        setFailure({ ...next, id: failed.current, unheard: isBehindDialog() });
        return;
      }
      if (next.look === "shown") settle();
      if (isBehindDialog()) setHeld((last) => [...last, next]);
      else say(next);
    },
    succeeded: settle,
    refused: (id) => {
      stay(id);
      setFailure((current) => (current?.about === id ? null : current));
    },
    leaving: leave,
  };
  // Erst ohne Dialog davor: Sonst nähme ein Erfolg darin sie weg, bevor sie jemand sah.
  useOnceUncovered(useHasMissed(), () => {
    const missed = takeMissed(userId);
    if (missed.length === 0) return;
    failed.current += 1;
    const id = failed.current;
    setFailure((current) => joinMissed(current, missed, id));
  });
  /** Der Knopf geht mit der Meldung: Der Fokus geht vorher zu `back` oder ihrer Zeile, sonst an den Anfang der Liste. */
  const dismiss = (options?: FocusOptions) => {
    const row = shown.find(({ id }) => id === (failure?.stays ?? failure?.about)) ?? shown[0];
    // In einer anderen Liste gibt es `back` nicht mehr.
    if (failure?.back?.current) failure.back.current.focus(options);
    else if (row) focusRow(body.current, row.id, options);
    else emptyNote.current?.focus(options);
    setFailure(null);
  };
  return { notice, failure, dismiss, context };
};

/** Ob der Fokus in einem Feld der Seite steht; in einem Dialog verdeckt der sie ohnehin. */
const isTyping = () =>
  document.activeElement?.matches("input, textarea") && !document.activeElement.closest("dialog");

/** Eine Meldung mit „Schließen“; `onGone` sagt beim Gehen, ob der Fokus darin lag. */
const FailureBar = ({
  text,
  close,
  onDismiss,
  onGone,
}: {
  text: string;
  close: RefObject<HTMLButtonElement | null>;
  onDismiss: (options?: FocusOptions) => void;
  onGone: (hadFocus: boolean) => void;
}) => {
  const bar = useRef<HTMLDivElement>(null);
  const gone = useRef(onGone);
  useLayoutEffect(() => {
    const element = bar.current;
    // Beim Aufräumen steht es noch in der Seite.
    return () => gone.current(element?.contains(document.activeElement) ?? false);
  }, []);
  // Mit großer Schrift am Handy beginnt die Liste unter dem Fensterrand. Wer gerade tippt, behält sein Feld im Bild.
  useEffect(() => {
    // In Klammern: Neuere Browser geben ein Promise zurück, und React nähme es für die Funktion zum Aufräumen.
    if (!isTyping()) void bar.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <div
      ref={bar}
      role="alert"
      className="pointer-events-auto flex max-h-24 @max-[21rem]:max-h-32 overflow-y-auto items-start justify-between gap-3 rounded-md border border-[var(--danger)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--danger)] shadow"
    >
      <span className="min-w-0 grow [overflow-wrap:anywhere]">{text}</span>
      <Button
        ref={close}
        variant="ghost"
        // Große Schrift am Handy: Das Wort ließe dem Text kaum Platz. Dort in px, sonst wüchse der Knopf mit.
        className={`shrink-0 ${TOUCH_SIZE} @max-[21rem]:h-[44px] @max-[21rem]:min-w-[44px] @max-[21rem]:px-0`}
        // Mit der Maus (`detail` zählt ihre Klicks) bleibt die Seite stehen, wo man gerade liest.
        onClick={({ detail }) => onDismiss({ preventScroll: detail > 0 })}
      >
        <span className="@max-[21rem]:sr-only">{m.common_close()}</span>
        <X size={20} className="hidden @max-[21rem]:block" aria-hidden />
      </Button>
    </div>
  );
};

/**
 * The line above the table: always there, so a screen reader hears each change (WCAG 4.1.3). Was sie zeigt, nimmt
 * keinen Platz, damit keine Zeile rutscht (#348): Es liegt ganz oben auf der Seite, über dem Suchfeld, und haftet dort
 * beim Scrollen, damit man es auch von einer Zeile weit unten aus sieht; nur in sehr niedrigen Fenstern (unter `20rem`,
 * etwa bei 400 % Zoom) nicht, dort bliebe der Liste kein Platz. Was in der Tabelle den Fokus bekommt, hält Abstand
 * (ui/floating-message.tsx). Läge das Suchfeld oder ein Knopf mit dem Fokus darunter, weicht sie zur Liste aus. `z-2`
 * liegt über der Tabelle und der Leiste der Auswahl, aber unter den Menüs (ui/use-popover.ts).
 */
export const TableMessages = ({
  notice,
  failure,
  onDismiss,
  around,
}: {
  notice: Confirmed | null;
  failure: Failure | null;
  onDismiss: (options?: FocusOptions) => void;
  /** Was die Meldung und die Tabelle umschließt. */
  around: RefObject<HTMLElement | null>;
}) => {
  const box = useRef<HTMLDivElement>(null);
  const shown = [notice?.look === "shown" ? notice.text : "", failure?.text ?? ""].join("\n").trim();
  useFloatingMessage(around, box, shown || null, { keyboardOnly: true });
  const hadFocus = useRef(false);
  // Jede Meldung ist ein neues Element, und eine kann gehen, ohne dass jemand sie schließt. Lag der Fokus auf
  // „Schließen“, geht er auf das der nächsten, sonst in die Liste.
  const close = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!hadFocus.current) return;
    hadFocus.current = false;
    if (close.current) close.current.focus({ preventScroll: true });
    else onDismiss();
  });
  return (
    <div className="relative z-2 h-0 [@media(min-height:20rem)]:sticky [@media(min-height:20rem)]:top-[calc(var(--above,0px)+0.5rem)]">
      <div
        ref={box}
        className="pointer-events-none absolute top-[calc(-1*var(--above,0px))] left-0 flex w-full flex-col gap-2 @2xl:w-fit @2xl:max-w-xl"
      >
        <p
          role="status"
          data-testid="node-table-status"
          // Bei wenig Platz füllten beide die Seite und verdeckten den Fokus: Dann ist sie neben einem Fehler nur zu hören.
          className={
            notice?.look === "shown" ? `${FLOATING_NOTE} ${failure ? "@max-[21rem]:sr-only" : ""}` : "sr-only"
          }
        >
          {/* Die Zeile selbst bleibt dieselbe, nur ihr Inhalt ist neu: Sonst hört ein Screenreader nichts. */}
          {notice && (
            <Fragment key={notice.id}>
              {notice.look === "shown" ? (
                <FloatingNote>{notice.text}</FloatingNote>
              ) : (
                <span>{notice.text}</span>
              )}
            </Fragment>
          )}
        </p>
        {failure && (
          <FailureBar
            // Kommt sie nach einem Dialog noch einmal, ist sie für Screenreader eine neue.
            key={`${failure.id} ${failure.unheard}`}
            text={failure.text}
            close={close}
            onDismiss={onDismiss}
            onGone={(had) => (hadFocus.current = had)}
          />
        )}
      </div>
    </div>
  );
};
