import { useEffect, useState } from "react";
import { messageOf } from "../api/client";
import { m } from "../paraglide/messages";
import { FOCUS_RING } from "../ui/focus-ring";
import { useLeaveToDocument } from "../ui/return-focus";

/** "Angebot.docx" → ["Angebot", ".docx"]: people rename the part before the extension. */
export const splitExtension = (name: string): [string, string] => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
};

export type FileTitleProps = {
  name: string;
  /** Stores a new name; absent when the user may not rename. Rejects with the reason. */
  onRename?: ((name: string) => Promise<unknown>) | undefined;
  /** Why it failed; null as soon as the next try starts, so the same reason is a new message. */
  onError: (message: string | null) => void;
};

/**
 * The file's name at the top, editable in place as in Google Docs: Enter or leaving the field
 * renames, Escape goes back; after both, typing goes on in the document. The extension stays as it is.
 */
export const FileTitle = ({ name, onRename, onError }: FileTitleProps) => {
  const [base, extension] = splitExtension(name);
  const [draft, setDraft] = useState(base);
  useEffect(() => setDraft(base), [base]);
  const leaveToDocument = useLeaveToDocument();

  if (!onRename) {
    return <h1 className="m-0 truncate text-[15px] font-semibold">{base}</h1>;
  }
  const commit = async () => {
    const next = draft.trim();
    if (!next || next === base) return setDraft(base);
    onError(null);
    try {
      await onRename(`${next}${extension}`);
    } catch (error) {
      setDraft(base);
      onError(messageOf(error));
    }
  };
  return (
    <input
      aria-label={m.file_title_label()}
      value={draft}
      size={Math.max(4, draft.length)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(event) => {
        // Wer etwa Japanisch schreibt, bestätigt damit erst ein Wort des Namens.
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          // Sonst käme die Taste noch im Dokument an, als neuer Absatz.
          event.preventDefault();
          event.currentTarget.blur();
          leaveToDocument();
        }
        if (event.key === "Escape") {
          setDraft(base);
          // The blur after Escape finds the old name and changes nothing.
          const field = event.currentTarget;
          requestAnimationFrame(() => {
            field.blur();
            leaveToDocument({ escaped: true });
          });
        }
      }}
      className={`-mx-1 min-w-0 max-w-full truncate rounded-md [field-sizing:content] border border-transparent bg-transparent px-1 text-[15px] font-semibold hover:border-[var(--input)] ${FOCUS_RING}`}
    />
  );
};
