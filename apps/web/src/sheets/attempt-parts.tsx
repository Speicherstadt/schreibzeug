import type { useInputError } from "../api/use-input-error";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { WaitingNote } from "./waiting-note";

/** Die Teile eines Dialogs, der etwas an den Blättern ändert (use-sheet-attempt.ts). */

export const AttemptError = ({
  error,
  id,
}: {
  error: ReturnType<typeof useInputError>["error"];
  id: string;
}) =>
  error && (
    <p key={error.attempt} id={id} role="alert" className="m-0 text-sm text-[var(--danger)]">
      {error.message}
    </p>
  );

type AttemptButtonsProps = {
  isWaiting: boolean;
  confirm: string;
  /** Es fehlt noch etwas zum Absenden. */
  disabled?: boolean;
  onCancel: () => void;
};

/** Auf dem Handy steht der Hinweis aufs Warten über den Knöpfen. */
export const AttemptButtons = ({ isWaiting, confirm, disabled = false, onCancel }: AttemptButtonsProps) => (
  <div className="flex flex-wrap items-center justify-end gap-2">
    <WaitingNote isWaiting={isWaiting} />
    <div className="flex gap-2">
      <Button onClick={onCancel}>{m.common_cancel()}</Button>
      <Button variant="primary" type="submit" busy={isWaiting} disabled={disabled}>
        {confirm}
      </Button>
    </div>
  </div>
);
