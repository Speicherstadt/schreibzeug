import { type ReactNode, useId } from "react";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE, WRAPPING } from "./button";
import { Dialog } from "./dialog";

export type Confirmation = {
  title: string;
  text: string;
  confirm: string;
  cancel?: string;
  /** Welche Antwort der Hauptknopf ist; ohne Angabe die, nach der die Person gefragt hat (DESIGN.md, „Bausteine“). */
  primary?: "confirm" | "cancel";
};

/**
 * Fragt vor einer Aktion mit Folgen; `asked` leer: geschlossen. Der Fokus beginnt auf „Abbrechen“, bei
 * `primary: "cancel"` auf dem Dialog, weil die Frage dann von selbst kommt (`uninvited`). Der Text ist die
 * Beschreibung des Dialogs, damit ein Screenreader ihn beim Öffnen vorlesen kann (WAI-ARIA APG, Dialog (Modal)).
 * `children`: was die Person vorher noch wählt; `ready` sagt dann, ob sie bestätigen kann, `failure`,
 * warum es nicht ging, wenn der Dialog auf den Server wartet; `pending`, was dann läuft (sonst leer):
 * Aufhalten lässt es sich nicht mehr, deshalb heißt „Abbrechen“ solange „Schließen“. Der Knopf wird dabei
 * `aria-disabled`, nicht `disabled`: Sonst fiele der Fokus an die Seite.
 */
export const ConfirmDialog = ({
  asked,
  children,
  ready = true,
  failure,
  pending,
  wide = false,
  onCancel,
  onConfirm,
}: {
  asked: Confirmation | null;
  children?: ReactNode;
  ready?: boolean;
  failure?: string | undefined;
  pending?: string;
  wide?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) => {
  const textId = useId();
  const isCancelPrimary = asked?.primary === "cancel";
  return (
    <Dialog
      open={asked !== null}
      title={asked?.title ?? ""}
      describedBy={textId}
      wide={wide}
      uninvited={isCancelPrimary}
      onClose={onCancel}
    >
      {asked && (
        <>
          {/* Wechselt der Text, während der Dialog fragt (files/uploads-hold.tsx), sagt ein Screenreader ihn an. */}
          <p id={textId} aria-live="polite" className="m-0 text-sm text-[var(--muted-foreground)]">
            {asked.text}
          </p>
          {children && (
            <div className="flex flex-col gap-4 [&_:is(input,select)]:scroll-mb-32">{children}</div>
          )}
          <div className="bottom-0 -mx-5 -mt-2 -mb-5 flex flex-col gap-3 bg-[var(--background)] px-5 pt-2 pb-5 [@media(min-height:23rem)]:sticky">
            {failure && (
              <p role="alert" className="m-0 text-sm text-[var(--danger)]">
                {failure}
              </p>
            )}
            {pending !== undefined && (
              // Leer nur unsichtbar, nicht `hidden`: sonst fehlt die Region im Zugänglichkeitsbaum, wenn der Text kommt.
              <p role="status" className="m-0 text-sm text-[var(--muted-foreground)] empty:sr-only">
                {pending}
              </p>
            )}
            {/* Passen die Knöpfe nicht nebeneinander (320 px, große Schrift), stehen sie untereinander. */}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant={isCancelPrimary ? "primary" : "ghost"}
                className={isCancelPrimary ? WRAPPING : TOUCH_SIZE}
                onClick={onCancel}
              >
                {pending ? m.common_close() : (asked.cancel ?? m.common_cancel())}
              </Button>
              <Button
                variant={isCancelPrimary ? "outline" : "primary"}
                className={`${WRAPPING} aria-disabled:opacity-40`}
                aria-disabled={!ready || undefined}
                // Der zweite Klick eines Doppelklicks und ein gehaltenes Enter bestätigen nicht noch einmal: Nach einer
                // schnellen Ablehnung stünde da schon etwas anderes, das noch niemand gelesen hat.
                onKeyDown={(event) => event.repeat && event.preventDefault()}
                onClick={({ detail }) => ready && detail <= 1 && onConfirm()}
              >
                {asked.confirm}
              </Button>
            </div>
          </div>
        </>
      )}
    </Dialog>
  );
};
