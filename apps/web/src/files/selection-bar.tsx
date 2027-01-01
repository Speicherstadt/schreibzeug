import type { FileNode } from "@schreibzeug/files-api";
import { Download, FolderInput, Trash2, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { m } from "../paraglide/messages";
import { Button, ButtonLabel, TOUCH_SIZE } from "../ui/button";
import { useBulkActions } from "./bulk-actions";
import { MoveManyDialog } from "./move-dialog";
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
    className={`${TOUCH_SIZE} ${danger ? "text-[var(--danger)]!" : ""}`}
    busy={busy}
    onClick={onClick}
  >
    {icon}
    <ButtonLabel>{label}</ButtonLabel>
  </Button>
);

/**
 * Über der Tabelle, solange Zeilen gewählt sind: wie viele, und was mit allen geschehen kann. Verschieben und
 * Papierkorb stehen da, sobald eine davon die eigene ist, Herunterladen, sobald eine Datei dabei ist; über jede
 * einzelne entscheidet der Server, und was er ablehnt, nennt die Meldung (bulk-actions.ts). Solange etwas läuft, auch
 * hinter einem schon geschlossenen Dialog, geht nichts Zweites mit denselben Einträgen.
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
  /** Wie viele fertig sind; leer, wenn nichts läuft. */
  const [done, setDone] = useState<number | null>(null);
  const busy = done !== null;
  const count = String(selected.length);
  const [total, setTotal] = useState("");
  const owns = selected.some(({ role }) => role === "owner");
  const run = async (action: (onStep: (done: number) => void) => Promise<void>) => {
    setTotal(count);
    setDone(0);
    await action(setDone);
    setDone(null);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: eine benannte Gruppe von Knöpfen, kein Formular
    <div
      role="group"
      aria-label={m.selection_label()}
      className="flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--muted)] px-2 text-sm max-sm:gap-0 max-sm:px-1 @max-2xs:flex-wrap"
    >
      <span className="mr-auto min-w-0 px-1 font-medium max-sm:text-xs">
        {busy ? m.selection_progress({ done: String(done), count: total }) : m.selection_short({ count })}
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
          onClick={() => void run((onStep) => bulk.download(table, selected, onStep))}
        />
      )}
      {owns && (
        <BarButton
          icon={<Trash2 size={15} aria-hidden />}
          label={m.node_actions_trash()}
          danger
          busy={busy}
          onClick={() => void run((onStep) => bulk.trash(table, selected, onStep))}
        />
      )}
      <BarButton icon={<X size={15} aria-hidden />} label={m.selection_clear()} onClick={onClear} />
      <MoveManyDialog
        nodes={selected}
        open={moving}
        onMove={(target) => run((onStep) => bulk.move(table, selected, target, onStep))}
        onClose={() => setMoving(false)}
      />
    </div>
  );
};
