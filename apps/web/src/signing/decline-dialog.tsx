import { useId, useState } from "react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Textarea } from "../ui/input";

export type DeclineDialogProps = {
  open: boolean;
  /** Wer um die Unterschrift bat: sieht, dass abgelehnt wurde, und liest den Grund. */
  requester: string;
  /** Die Ablehnung ist unterwegs; der Dialog bleibt offen, bis sie angekommen ist. */
  pending: boolean;
  /** Warum sie nicht ankam; der Grund bleibt im Feld, um es noch einmal zu versuchen. */
  failure: string | null;
  onClose: () => void;
  onDecline: (reason: string) => void;
};

/** Ablehnen, mit einem Grund, wenn man einen nennen will; es beendet den Vorgang für alle. */
export const DeclineDialog = ({ open, ...form }: DeclineDialogProps) => {
  const introId = useId();
  return (
    // Der Fokus beginnt im Feld unter dem Text; die Folgen sind deshalb die Beschreibung des Dialogs.
    <Dialog open={open} title={m.decline_dialog_title()} describedBy={introId} onClose={form.onClose}>
      {open && <DeclineForm introId={introId} {...form} />}
    </Dialog>
  );
};

const DeclineForm = ({
  introId,
  requester,
  pending,
  failure,
  onClose,
  onDecline,
}: Omit<DeclineDialogProps, "open"> & { introId: string }) => {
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
      <p id={introId} className="m-0 text-sm text-[var(--muted-foreground)]">
        {m.decline_dialog_intro({ requester })}
      </p>
      <label htmlFor={id} className="text-sm font-medium">
        {m.decline_dialog_reason()}
      </label>
      <p id={`${id}-readers`} className="m-0 text-xs text-[var(--muted-foreground)]">
        {m.decline_dialog_readers({ requester })}
      </p>
      <Textarea
        id={id}
        value={reason}
        maxLength={500}
        rows={3}
        aria-describedby={`${id}-readers`}
        onChange={(event) => setReason(event.target.value)}
      />
      {failure && (
        <p role="alert" className="m-0 text-sm text-[var(--danger)]">
          {failure}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          {m.common_cancel()}
        </Button>
        <Button type="submit" variant="primary" busy={pending}>
          {m.decline_dialog_confirm()}
        </Button>
      </div>
    </form>
  );
};
