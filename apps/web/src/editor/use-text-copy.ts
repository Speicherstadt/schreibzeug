import type { FileNode } from "@schreibzeug/files-api";
import type { TextEditor } from "@schreibzeug/text-editor";
import { useState } from "react";
import { m } from "../paraglide/messages";
import { useShown } from "../ui/use-shown";

/**
 * „Als Kopie speichern“ (conflict-dialog.tsx): legt den Text als neue Datei an und öffnet sie. Die Antwort
 * kann dauern, und der Dialog lässt sich davor schließen. Wer inzwischen weitergetippt hat, bleibt deshalb
 * bei seinem Text und erfährt, was der Kopie fehlt; wer die Datei verlassen hat, wird nicht zurückgeholt.
 */
export const useTextCopy = ({
  editor,
  bytesNow,
  create,
  open,
  notify,
}: {
  editor: TextEditor | null;
  /** Der Text in der Form der Datei; null, wenn sie ein Zeichen nicht kennt. */
  bytesNow: () => Uint8Array | null;
  create: (bytes: Uint8Array) => Promise<FileNode>;
  open: (fileId: string) => Promise<void>;
  notify: (message: string) => void;
}) => {
  const shown = useShown();
  /** Die letzte Kopie, der etwas fehlt; für den Dialog, denn die Meldung in der Kopfzeile vergeht. */
  const [incomplete, setIncomplete] = useState<{ text: string | undefined; message: string } | null>(null);

  const saveCopy = async () => {
    const bytes = bytesNow();
    if (!bytes) return;
    const copied = editor?.text();
    const copy = await create(bytes);
    if (!shown.current) return;
    if (editor?.text() === copied) return open(copy.id);
    const message = m.text_view_copy_without_latest({ name: copy.name });
    setIncomplete({ text: copied, message });
    notify(message);
  };
  const complete = incomplete !== null && editor?.text() === incomplete.text;
  return {
    saveCopy,
    /** Was der letzten Kopie fehlt, solange der Text von ihr abweicht. */
    lacking: complete ? null : (incomplete?.message ?? null),
    /** Die Meldung dazu, sobald sie nicht mehr stimmt, weil der Text wieder der Kopie entspricht. */
    outdated: complete ? incomplete.message : null,
  };
};
