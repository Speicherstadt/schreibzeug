import type { FileNode } from "@schreibzeug/files-api";
import { ChevronLeft, ChevronRight, Folder, Upload } from "lucide-react";
import { useId, useRef, useState } from "react";
import { failureHere, messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { FileBadge } from "../files/file-badge";
import { useFolderWalk } from "../files/folder-walk";
import { kindOf } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { FOCUS_RING } from "../ui/focus-ring";
import { newConverter } from "./engine";
import { readPicked } from "./in-editor";
import { isRecipientTable, type Recipients, recipientsOf, tableOf } from "./mail-merge";

type RecipientsDialogProps = {
  open: boolean;
  /** Where the browsing starts: the folder of the open document. */
  folderId: string | null;
  onClose: () => void;
  onChoose: (recipients: Recipients) => void;
};

/**
 * "Empfänger wählen": a table from the user's files (walking the folders as the move dialog does)
 * or from the computer, read and shown before it is taken.
 */
export const RecipientsDialog = ({ open, folderId, onClose, onChoose }: RecipientsDialogProps) => (
  <Dialog open={open} title={m.recipients_dialog_title()} wide onClose={onClose}>
    {open && <Chooser folderId={folderId} onClose={onClose} onChoose={onChoose} />}
  </Dialog>
);

const readTable = async (name: string, bytes: Uint8Array) => {
  const converter = newConverter();
  try {
    return recipientsOf(name, await tableOf(name, bytes, converter.convert));
  } catch (error) {
    throw failureHere(error, m.recipients_dialog_unreadable());
  } finally {
    converter.terminate();
  }
};

/** Kommt die Tabelle nicht an oder lässt sie sich nicht lesen, ist das auch ein Ergebnis: Sonst bliebe der Dialog ohne ein Wort gesperrt. */
const loadTable = async (name: string, load: () => Promise<Uint8Array>) => {
  try {
    return await readTable(name, await load());
  } catch (error) {
    return { ok: false as const, error: messageOf(error) };
  }
};

/** Ein Ordner oder eine Tabelle in der Liste. */
const Entry = ({ node, busy, onChoose }: { node: FileNode; busy: boolean; onChoose: () => void }) => (
  <li>
    <button
      type="button"
      aria-label={
        node.kind === "folder"
          ? m.recipients_dialog_open_folder({ name: node.name })
          : m.recipients_dialog_choose({ name: node.name })
      }
      // Wie `busy` am Button: gesperrt, aber der Fokus bleibt.
      aria-disabled={busy || undefined}
      onClick={busy ? undefined : onChoose}
      className="flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-[var(--muted)] aria-disabled:opacity-40"
    >
      {node.kind === "folder" ? (
        <Folder size={16} className="shrink-0 text-[var(--muted-foreground)]" aria-hidden />
      ) : (
        <FileBadge kind={kindOf(node)} size={20} />
      )}
      <span className="flex-1 truncate">{node.name}</span>
      {node.kind === "folder" && (
        <ChevronRight size={14} className="text-[var(--muted-foreground)]" aria-hidden />
      )}
    </button>
  </li>
);

/** Was übernommen wird: wie viele Empfänger, welche Felder und die ersten Zeilen. */
const Preview = ({ recipients: { source, rows } }: { recipients: Recipients }) => {
  const [header = [], ...recipients] = rows;
  return (
    <div className="flex flex-col gap-1 text-sm" data-testid="recipients-preview">
      <p className="m-0">
        {(recipients.length === 1 ? m.recipients_dialog_summary_one : m.recipients_dialog_summary_other)({
          source,
          count: recipients.length,
          fields: header.join(", "),
        })}
      </p>
      <div className="overflow-x-auto rounded-md border border-[var(--border)]">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr>
              {header.map((name) => (
                <th key={name} className="border-b border-[var(--border)] px-2 py-1 text-left font-medium">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {recipients.slice(0, 3).map((row, index) => (
              // Rows have no key of their own; the first three are shown in order.
              // biome-ignore lint/suspicious/noArrayIndexKey: see above
              <tr key={index}>
                {row.map((value, column) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: columns by position
                  <td key={column} className="px-2 py-1">
                    {value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

const Chooser = ({ folderId: start, onClose, onChoose }: Omit<RecipientsDialogProps, "open">) => {
  const { commands } = useFiles();
  const { folderId, listing, here, list, unloaded, up, into } = useFolderWalk(start, m.client_unreachable());
  const [chosen, setChosen] = useState<Recipients | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const placeId = useId();
  const entries = (listing.data?.children ?? []).filter(
    (child) => child.kind === "folder" || isRecipientTable(child.name),
  );

  const take = async (name: string, load: () => Promise<Uint8Array>) => {
    setBusy(true);
    setFailure(null);
    setChosen(null);
    const result = await loadTable(name, load);
    setBusy(false);
    if (result.ok) setChosen(result.recipients);
    else setFailure(m.in_editor_picked_failed({ name, error: result.error }));
  };
  /** Die Meldung gehört zum Ordner davor; im neuen läse sie sich wie dessen Inhalt. */
  const walk = (step: () => void) => {
    setFailure(null);
    step();
  };
  const fromFiles = (node: FileNode) =>
    void take(node.name, async () => new Uint8Array(await commands.content(node.id)));

  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.recipients_dialog_hint()}</p>
      <div className="flex items-center gap-1 text-sm">
        {folderId !== null && (
          <Button
            variant="ghost"
            aria-label={m.recipients_dialog_up()}
            className="aria-disabled:opacity-40"
            aria-disabled={!up || undefined}
            onClick={up && (() => walk(up))}
          >
            <ChevronLeft size={16} />
          </Button>
        )}
        <span id={placeId} className="truncate font-medium">
          {here ?? m.move_dialog_unknown_folder()}
        </span>
      </div>
      <ul
        ref={list}
        tabIndex={-1}
        aria-labelledby={placeId}
        className={`m-0 flex max-h-56 min-h-24 list-none flex-col overflow-y-auto rounded-md border border-[var(--border)] p-1 ${FOCUS_RING}`}
      >
        {unloaded}
        {listing.isPending && !unloaded && (
          <li className="p-2 text-sm text-[var(--muted-foreground)]">{m.recipients_dialog_loading()}</li>
        )}
        {listing.data && entries.length === 0 && (
          <li className="p-2 text-sm text-[var(--muted-foreground)]">{m.recipients_dialog_empty()}</li>
        )}
        {entries.map((node) => (
          <Entry
            key={node.id}
            node={node}
            busy={busy}
            onChoose={() => (node.kind === "folder" ? walk(() => into(node)) : fromFiles(node))}
          />
        ))}
      </ul>
      <div>
        <Button variant="ghost" busy={busy} onClick={() => input.current?.click()}>
          <Upload size={14} />
          {m.recipients_dialog_from_computer()}
        </Button>
        <input
          ref={input}
          type="file"
          className="hidden"
          data-testid="recipients-input"
          accept=".xlsx,.ods,.xls,.csv"
          onChange={(event) => {
            const picked = event.target.files?.[0];
            event.target.value = "";
            if (picked) void take(picked.name, () => readPicked(picked));
          }}
        />
      </div>
      {busy && (
        <p role="status" className="m-0 text-sm">
          {m.recipients_dialog_reading()}
        </p>
      )}
      {failure && (
        <p role="alert" className="m-0 text-sm text-[var(--danger)]">
          {failure}
        </p>
      )}
      {chosen && <Preview recipients={chosen} />}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          {m.common_cancel()}
        </Button>
        <Button
          variant="primary"
          disabled={!chosen}
          onClick={() => {
            if (chosen) onChoose(chosen);
            onClose();
          }}
        >
          {m.common_apply()}
        </Button>
      </div>
    </div>
  );
};
