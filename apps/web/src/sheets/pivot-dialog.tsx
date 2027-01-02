import type { PivotCommands } from "@schreibzeug/editor-core";
import { useState } from "react";
import { fieldProps } from "../api/input-error";
import { m } from "../paraglide/messages";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { AttemptButtons, AttemptError } from "./attempt-parts";
import { type SheetErrors, useSheetAttempt } from "./use-sheet-attempt";

type PivotDialogProps = { pivots: PivotCommands; onClose: () => void };

const PIVOT_ERRORS: SheetErrors = {
  invalid: m.pivot_dialog_invalid,
  locked: m.pivot_dialog_locked,
  // Ein neues Blatt lässt die Engine auch in einer geschützten Datei zu, und weg sein kann es noch nicht.
  protected: m.pivot_dialog_locked,
  gone: m.pivot_dialog_locked,
};

/**
 * The source of a new pivot table, filled in with the table around the active cell; the table
 * goes on a new sheet, as web-apps' CreatePivotDialog.js does by default.
 */
export const PivotDialog = ({ pivots, onClose }: PivotDialogProps) => {
  const [source, setSource] = useState(() => pivots.sourceRange());
  const { error, isWaiting, attempt, reset } = useSheetAttempt(PIVOT_ERRORS, onClose);

  return (
    <Dialog open title={m.pivot_dialog_title()} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void attempt((signal) => pivots.insert(source.trim(), signal));
        }}
      >
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">{m.pivot_dialog_source()}</span>
          <Input
            autoFocus
            value={source}
            onChange={(event) => {
              setSource(event.target.value);
              reset();
            }}
            {...fieldProps(error, "pivot-source-error")}
            spellCheck={false}
            autoCapitalize="off"
            className="font-mono"
          />
        </label>
        <AttemptError error={error} id="pivot-source-error" />
        <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.pivot_dialog_new_sheet()}</p>
        <AttemptButtons
          isWaiting={isWaiting}
          confirm={m.pivot_dialog_create()}
          disabled={!source.trim()}
          onCancel={onClose}
        />
      </form>
    </Dialog>
  );
};
