import type { FileNode } from "@schreibzeug/files-api";
import { Download, FolderInput, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import { m } from "../paraglide/messages";
import { Button, ButtonLabel, TOUCH_SIZE } from "../ui/button";
import { useBulkActions } from "./bulk-actions";
import { MoveDialog } from "./move-dialog";

/** "3 Einträge ausgewählt", for the bar and the line above the table. */
export const selectedText = (count: number): string =>
  (count === 1 ? m.selection_count_one : m.selection_count_other)({ count: String(count) });

/**
 * Above the table while rows are selected: how many, and what to do with all of them. Moving and
 * the trash are offered when one of them is the user's own, the download when one is a file; the
 * server decides for each (bulk-actions.ts), and the alert names what it refused.
 */
export const SelectionBar = ({ selected, onClear }: { selected: FileNode[]; onClear: () => void }) => {
  const bulk = useBulkActions();
  const [moving, setMoving] = useState(false);
  // Not `disabled` while a run lasts: that would take the focus from the button just pressed.
  const busy = useRef(false);
  const owns = selected.some((node) => node.role === "owner");
  const run = (action: () => Promise<void>) => async () => {
    if (busy.current) return;
    busy.current = true;
    await action().finally(() => {
      busy.current = false;
    });
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of buttons with a name, not a form's fieldset
    <div
      role="group"
      aria-label={m.selection_label()}
      className="flex flex-wrap items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--muted)]/60 px-2 py-1 text-sm"
    >
      <span className="mr-auto px-1 font-medium">{selectedText(selected.length)}</span>
      {owns && (
        <Button variant="ghost" className={TOUCH_SIZE} onClick={() => setMoving(true)}>
          <FolderInput size={15} aria-hidden />
          <ButtonLabel>{m.node_actions_move()}</ButtonLabel>
        </Button>
      )}
      {selected.some((node) => node.kind === "file") && (
        <Button variant="ghost" className={TOUCH_SIZE} onClick={run(() => bulk.download(selected))}>
          <Download size={15} aria-hidden />
          <ButtonLabel>{m.node_actions_download()}</ButtonLabel>
        </Button>
      )}
      {owns && (
        <Button variant="ghost" className={TOUCH_SIZE} onClick={run(() => bulk.trash(selected))}>
          <Trash2 size={15} aria-hidden />
          <ButtonLabel>{m.node_actions_trash()}</ButtonLabel>
        </Button>
      )}
      <Button variant="ghost" className={TOUCH_SIZE} onClick={onClear}>
        <X size={15} aria-hidden />
        <ButtonLabel>{m.selection_clear()}</ButtonLabel>
      </Button>
      <MoveDialog
        nodes={selected}
        open={moving}
        onClose={() => setMoving(false)}
        onMove={(parentId) => bulk.move(selected, parentId)}
      />
    </div>
  );
};
