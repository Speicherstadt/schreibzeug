import type { ReactNode } from "react";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "./button";
import { Dialog } from "./dialog";

export type Confirmation = { title: string; text: string; confirm: string };

/**
 * Fragt vor einer Aktion mit Folgen; `asked` leer: geschlossen. Der Fokus beginnt auf „Abbrechen“.
 * `children`: was die Person vorher noch wählt; `ready` sagt dann, ob sie bestätigen kann, `failure`,
 * warum es nicht ging, wenn der Dialog auf den Server wartet. Der Knopf wird dabei `aria-disabled`, nicht
 * `disabled`: Sonst fiele der Fokus an die Seite.
 */
export const ConfirmDialog = ({
  asked,
  children,
  ready = true,
  failure,
  wide = false,
  onCancel,
  onConfirm,
}: {
  asked: Confirmation | null;
  children?: ReactNode;
  ready?: boolean;
  failure?: string | undefined;
  wide?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) => (
  <Dialog open={asked !== null} title={asked?.title ?? ""} wide={wide} onClose={onCancel}>
    {asked && (
      <>
        <p className="m-0 text-sm text-[var(--muted-foreground)]">{asked.text}</p>
        {children && <div className="flex flex-col gap-4 [&_:is(input,select)]:scroll-mb-32">{children}</div>}
        <div className="bottom-0 -mx-5 -mt-2 -mb-5 flex flex-col gap-3 bg-[var(--background)] px-5 pt-2 pb-5 [@media(min-height:23rem)]:sticky">
          {failure && (
            <p role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
              {failure}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" className={TOUCH_SIZE} onClick={onCancel}>
              {m.common_cancel()}
            </Button>
            <Button
              variant="primary"
              className={`${TOUCH_SIZE} aria-disabled:opacity-40`}
              aria-disabled={!ready || undefined}
              onClick={() => ready && onConfirm()}
            >
              {asked.confirm}
            </Button>
          </div>
        </div>
      </>
    )}
  </Dialog>
);
