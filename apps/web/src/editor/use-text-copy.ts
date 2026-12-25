import type { FileNode } from "@schreibzeug/files-api";
import type { TextEditor } from "@schreibzeug/text-editor";
import { useEffect, useRef } from "react";
import { m } from "../paraglide/messages";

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
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  return async () => {
    const bytes = bytesNow();
    if (!bytes) return;
    const copied = editor?.text();
    const copy = await create(bytes);
    if (!shown.current) return;
    if (editor?.text() === copied) await open(copy.id);
    else notify(m.text_view_copy_without_latest({ name: copy.name }));
  };
};
