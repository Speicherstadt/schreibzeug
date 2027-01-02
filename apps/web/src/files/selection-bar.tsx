import type { FileNode } from "@schreibzeug/files-api";
import { Download, FolderInput, Trash2, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { useBulkActions } from "./bulk-actions";
import { MoveManyDialog } from "./move-dialog";
import { useRunning } from "./running";
import { useTableNotice } from "./table-notice";

/** „3 Einträge ausgewählt“, für die Zeile, die ein Screenreader vorliest. */
export const selectedText = (count: number): string =>
  (count === 1 ? m.selection_count_one : m.selection_count_other)({ count: String(count) });

const BarButton = ({
  icon,
  label,
  busy,
  danger = false,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  busy?: boolean;
  danger?: boolean;
  onClick: () => void;
}) => (
  <Button
    variant="ghost"
    className={`${TOUCH_SIZE} [&>svg]:shrink-0 ${danger ? "text-[var(--danger)]!" : ""}`}
    title={label}
    busy={busy}
    onClick={onClick}
  >
    {icon}
    {/* Nach dem Platz der Liste, nicht des Fensters: Neben der Seitenleiste verdeckten die Wörter die Zahl. */}
    <span className="sr-only whitespace-nowrap @3xl:not-sr-only">{label}</span>
  </Button>
);

/**
 * Über der Tabelle, solange Zeilen gewählt sind: wie viele, und was mit allen geschehen kann. Verschieben und
 * Papierkorb stehen da, sobald eine davon die eigene ist, Herunterladen, sobald eine Datei dabei ist; über jede
 * einzelne entscheidet der Server, und was er ablehnt, nennt die Meldung (bulk-actions.ts). Solange mit einem davon
 * etwas läuft, auch hinter einem geschlossenen Dialog oder nach dem Ziehen, geht nichts Zweites (running.ts).
 */
export const SelectionBar = ({
  selected,
  onClear,
}: {
  selected: readonly FileNode[];
  onClear: () => void;
}) => {
  const table = useTableNotice();
  const bulk = useBulkActions();
  const [moving, setMoving] = useState(false);
  const running = useRunning(selected);
  const busy = running !== undefined;
  const owns = selected.some(({ role }) => role === "owner");
  return (
    // biome-ignore lint/a11y/useSemanticElements: eine benannte Gruppe von Knöpfen, kein Formular
    <div
      role="group"
      aria-label={m.selection_label()}
      className="flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--muted)] px-2 text-sm max-sm:gap-0 max-sm:px-1 @max-[21rem]:px-px! @max-2xs:flex-wrap @max-2xs:px-1!"
    >
      <span className="mr-auto min-w-0 px-1 font-medium max-sm:px-0 max-sm:text-xs @max-[21rem]:text-[0.7rem]!">
        {running
          ? m.selection_progress({ done: String(running.done), count: String(running.ids.size) })
          : m.selection_short({ count: String(selected.length) })}
      </span>
      {owns && (
        <BarButton
          icon={<FolderInput size={15} aria-hidden />}
          label={m.node_actions_move()}
          busy={busy}
          onClick={() => setMoving(true)}
        />
      )}
      {selected.some(({ kind }) => kind === "file") && (
        <BarButton
          icon={<Download size={15} aria-hidden />}
          label={m.node_actions_download()}
          busy={busy}
          onClick={() => void bulk.download(table, selected)}
        />
      )}
      {owns && (
        <BarButton
          icon={<Trash2 size={15} aria-hidden />}
          label={m.node_actions_trash()}
          danger
          busy={busy}
          onClick={() => void bulk.trash(table, selected)}
        />
      )}
      <BarButton icon={<X size={15} aria-hidden />} label={m.selection_clear()} onClick={onClear} />
      <MoveManyDialog
        nodes={selected}
        open={moving}
        onMove={(target) => bulk.move(table, selected, target)}
        onClose={() => setMoving(false)}
      />
    </div>
  );
};
