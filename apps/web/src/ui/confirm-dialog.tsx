import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "./button";
import { Dialog } from "./dialog";

export type Confirmation = { title: string; text: string; confirm: string };

/** Fragt vor einer Aktion mit Folgen; `asked` leer: geschlossen. Der Fokus beginnt auf „Abbrechen“. */
export const ConfirmDialog = ({
  asked,
  onCancel,
  onConfirm,
}: {
  asked: Confirmation | null;
  onCancel: () => void;
  onConfirm: () => void;
}) => (
  <Dialog open={asked !== null} title={asked?.title ?? ""} onClose={onCancel}>
    {asked && (
      <>
        <p className="m-0 text-sm text-[var(--muted-foreground)]">{asked.text}</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" className={TOUCH_SIZE} onClick={onCancel}>
            {m.common_cancel()}
          </Button>
          <Button variant="primary" className={TOUCH_SIZE} onClick={onConfirm}>
            {asked.confirm}
          </Button>
        </div>
      </>
    )}
  </Dialog>
);
