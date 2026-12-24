import type { PivotCommands } from "@schreibzeug/editor-core";
import { useState } from "react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";

type PivotDialogProps = { pivots: PivotCommands; onClose: () => void };

/**
 * The source of a new pivot table, filled in with the table around the active cell; the table
 * goes on a new sheet, as web-apps' CreatePivotDialog.js does by default.
 */
export const PivotDialog = ({ pivots, onClose }: PivotDialogProps) => {
  const [source, setSource] = useState(() => pivots.sourceRange());
  const [invalid, setInvalid] = useState(false);

  return (
    <Dialog open title={m.pivot_dialog_title()} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (pivots.insert(source.trim())) setInvalid(true);
          else onClose();
        }}
      >
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">{m.pivot_dialog_source()}</span>
          <Input
            autoFocus
            value={source}
            onChange={(event) => {
              setSource(event.target.value);
              setInvalid(false);
            }}
            aria-invalid={invalid}
            aria-describedby={invalid ? "pivot-source-error" : undefined}
            className="font-mono"
          />
        </label>
        {invalid && (
          <p id="pivot-source-error" role="alert" className="m-0 text-sm text-[var(--danger)]">
            {m.pivot_dialog_invalid()}
          </p>
        )}
        <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.pivot_dialog_new_sheet()}</p>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{m.common_cancel()}</Button>
          <Button type="submit" variant="primary" disabled={!source.trim()}>
            {m.pivot_dialog_create()}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
