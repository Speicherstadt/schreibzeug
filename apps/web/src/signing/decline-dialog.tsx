import { useId, useState } from "react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";

export type DeclineDialogProps = {
  open: boolean;
  /** Wer um die Unterschrift bat: sieht, dass abgelehnt wurde. */
  requester: string;
  /** Die Ablehnung ist unterwegs; der Dialog bleibt offen, bis sie angekommen ist. */
  pending: boolean;
  /** Warum sie nicht ankam; der Grund bleibt im Feld, um es noch einmal zu versuchen. */
  failure: string | null;
  onClose: () => void;
  onDecline: (reason: string) => void;
};

/** Ablehnen, mit einem Grund, wenn man einen nennen will; es beendet den Vorgang für alle. */
export const DeclineDialog = ({ open, ...form }: DeclineDialogProps) => (
  <Dialog open={open} title={m.decline_dialog_title()} onClose={form.onClose}>
    {open && <DeclineForm {...form} />}
  </Dialog>
);

const DeclineForm = ({
  requester,
  pending,
  failure,
  onClose,
  onDecline,
}: Omit<DeclineDialogProps, "open">) => {
  const [reason, setReason] = useState("");
  const id = useId();
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onDecline(reason);
      }}
    >
      <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.decline_dialog_intro({ requester })}</p>
      <label htmlFor={id} className="text-sm font-medium">
        {m.decline_dialog_reason()}
      </label>
      <textarea
        id={id}
        value={reason}
        maxLength={500}
        rows={3}
        onChange={(event) => setReason(event.target.value)}
        className="rounded-md border border-[var(--border)] bg-[var(--background)] p-2 text-sm"
      />
      {failure && (
        <p role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
          {failure}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          {m.common_cancel()}
        </Button>
        <Button type="submit" variant="primary" disabled={pending}>
          {m.decline_dialog_confirm()}
        </Button>
      </div>
    </form>
  );
};
