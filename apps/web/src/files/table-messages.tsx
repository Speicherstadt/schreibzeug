import type { FileNode } from "@schreibzeug/files-api";
import { X } from "lucide-react";
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef, useState } from "react";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { isBehindDialog } from "../ui/return-focus";
import { useNotice } from "../ui/use-notice";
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

/**
 * Hinter einem modalen Dialog hört ein Screenreader die Meldung nicht. Ist er zu, kommt sie noch einmal als neue.
 */
const useSayAgain = (failure: Failure | null, setFailure: Dispatch<SetStateAction<Failure | null>>) => {
  useEffect(() => {
    if (!failure?.unheard) return;
    const sayAgain = () => {
      if (isBehindDialog()) return;
      setFailure((current) => (current === failure ? { ...current, unheard: false } : current));
    };
    // Bei jedem Rendern: Ging der Dialog mit seiner Zeile, ist er weg, ohne dass ein `close` kommt.
    sayAgain();
    // `close` steigt nicht auf, kommt beim Abstieg aber hier vorbei.
    document.addEventListener("close", sayAgain, true);
    return () => document.removeEventListener("close", sayAgain, true);
  });
};

/**
 * The messages of one table and where the focus goes when a row leaves it. A failure stays until
 * it is closed or the next action succeeds, and each message is a new one (`id`), so the same text
 * twice is heard twice.
 */
export const useTableMessages = (
  shown: readonly FileNode[],
  list: SortList,
  body: RefObject<HTMLElement | null>,
  emptyNote: RefObject<HTMLElement | null>,
) => {
  const [notice, confirm] = useNotice<Confirmed>();
  const confirmed = useRef(0);
  const failed = useRef(0);
  const [failure, setFailure] = useState<Failure | null>(null);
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

  useSayAgain(failure, setFailure);

  // Nur die Meldung, die beim Start der Aktion schon dastand: Ein Fehler, der erst danach kam, bleibt.
  const settle = () => setFailure((current) => (current?.id === failure?.id ? null : current));
  const context: TableContext = {
    list,
    announce: (next) => {
      if (next.look === "error") {
        if (next.stays) setLeaving((last) => last.filter(({ id }) => id !== next.stays));
        failed.current += 1;
        setFailure({ ...next, id: failed.current, unheard: isBehindDialog() });
        return;
      }
      if (next.look === "shown") settle();
      confirmed.current += 1;
      confirm({ ...next, id: confirmed.current });
    },
    succeeded: settle,
    refused: (id) => {
      setLeaving((last) => last.filter((entry) => entry.id !== id));
      setFailure((current) => (current?.about === id ? null : current));
    },
    leaving: (id) => {
      const index = shown.findIndex((node) => node.id === id);
      const next = [...shown.slice(index + 1), ...shown.slice(0, index).reverse()].map((node) => node.id);
      setLeaving((last) => [...last.filter((entry) => entry.id !== id), { id, next }]);
    },
  };
  /** Der Knopf geht mit der Meldung: Der Fokus geht vorher zu `back` oder ihrer Zeile, sonst an den Anfang der Liste. */
  const dismiss = (options?: FocusOptions) => {
    const row = shown.find(({ id }) => id === (failure?.stays ?? failure?.about)) ?? shown[0];
    if (failure?.back) failure.back.current?.focus(options);
    else if (row) focusRow(body.current, row.id, options);
    else emptyNote.current?.focus(options);
    setFailure(null);
  };
  return { notice, failure, dismiss, context };
};

/** Ob der Fokus in einem Feld der Seite steht; in einem Dialog verdeckt der sie ohnehin. */
const isTyping = () =>
  document.activeElement?.matches("input, textarea") && !document.activeElement.closest("dialog");

/**
 * The line above the table: always there, so a screen reader hears each change (WCAG 4.1.3). Eine
 * Fehlermeldung haftet beim Scrollen oben, damit man sie auch von einer Zeile weit unten aus sieht; nur in sehr
 * niedrigen Fenstern (unter `20rem`, etwa bei 400 % Zoom) nicht, dort bliebe der Liste kein Platz. Solange sie
 * haftet, hält mit `scroll-mt-28` Abstand, was in der Tabelle den Fokus bekommt (node-table.tsx), bei wenig Platz
 * mit `scroll-mt-36`; `max-h-24` und `max-h-32` halten sie darunter. `z-1` liegt über der Tabelle, aber unter den
 * Menüs (ui/use-popover.ts).
 */
export const TableMessages = ({
  notice,
  failure,
  onDismiss,
}: {
  notice: Confirmed | null;
  failure: Failure | null;
  onDismiss: (options?: FocusOptions) => void;
}) => {
  const bar = useRef<HTMLDivElement>(null);
  // Kommt sie nach einem Dialog noch einmal, ist sie für Screenreader eine neue.
  const said = failure ? `${failure.id} ${failure.unheard}` : undefined;
  // Mit großer Schrift am Handy beginnt die Liste unter dem Fensterrand. Wer gerade tippt, behält sein Feld im Bild.
  useEffect(() => {
    if (isTyping()) return;
    // In Klammern: Neuere Browser geben ein Promise zurück, und React nähme es für die Funktion zum Aufräumen.
    if (said !== undefined) void bar.current?.scrollIntoView?.({ block: "nearest" });
  }, [said]);
  return (
    <>
      <p
        role="status"
        data-testid="node-table-status"
        className={
          notice?.look === "shown"
            ? "m-0 text-sm text-[var(--muted-foreground)] [overflow-wrap:anywhere]"
            : "sr-only"
        }
      >
        {/* Die Zeile selbst bleibt dieselbe, nur ihr Inhalt ist neu: Sonst hört ein Screenreader nichts. */}
        {notice && <span key={notice.id}>{notice.text}</span>}
      </p>
      {failure && (
        <div
          key={said}
          ref={bar}
          role="alert"
          className="top-2 z-1 flex max-h-24 @max-[21rem]:max-h-32 overflow-y-auto items-start justify-between gap-3 rounded-md border border-[var(--danger)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--danger)] [@media(min-height:20rem)]:sticky"
        >
          <span className="min-w-0 grow [overflow-wrap:anywhere]">{failure.text}</span>
          <Button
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
      )}
    </>
  );
};
