import { useEffect, useRef, useState } from "react";
import { messageOf } from "../api/client";
import { m } from "../paraglide/messages";
import { FOCUS_RING } from "../ui/focus-ring";

/** "Angebot.docx" → ["Angebot", ".docx"]: people rename the part before the extension. */
export const splitExtension = (name: string): [string, string] => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
};

export type FileTitleProps = {
  name: string;
  /** Stores a new name; absent when the user may not rename. Rejects with the reason. */
  onRename?: ((name: string) => Promise<unknown>) | undefined;
  /**
   * Why the name in the field is not stored; null once it is, or the field shows the stored one again, and as soon
   * as the next try starts, so the same reason is a new message.
   */
  onError: (message: string | null) => void;
};

/**
 * The file's name at the top, editable in place as in Google Docs: Enter or leaving the field
 * renames, Escape goes back. A name that could not be stored stays in the field, to try again. The
 * extension stays as it is.
 */
export const FileTitle = ({ name, onRename, onError }: FileTitleProps) => {
  const [base, extension] = splitExtension(name);
  const [draft, setDraft] = useState(base);
  // Der gespeicherte Name rückt nach, außer im Feld steht schon etwas anderes, das noch nicht gespeichert ist.
  const shown = useRef(base);
  useEffect(() => {
    const before = shown.current;
    shown.current = base;
    setDraft((typed) => (typed === before || typed.trim() === base ? base : typed));
  }, [base]);
  // Nur der letzte Versuch meldet sich: Ein früherer, der später scheitert, sagt nichts über den Namen im Feld.
  const attempt = useRef(0);

  if (!onRename) {
    return <h1 className="m-0 truncate text-[15px] font-semibold">{base}</h1>;
  }
  const commit = async () => {
    const next = draft.trim();
    attempt.current += 1;
    const mine = attempt.current;
    onError(null);
    if (!next || next === base) return setDraft(base);
    try {
      await onRename(`${next}${extension}`);
    } catch (error) {
      if (mine === attempt.current) onError(m.file_title_failed({ reason: messageOf(error) }));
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
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          setDraft(base);
          // The blur after Escape finds the old name and changes nothing.
          requestAnimationFrame(() => (event.target as HTMLInputElement).blur());
        }
      }}
      className={`-mx-1 min-w-0 max-w-full truncate rounded-md [field-sizing:content] border border-transparent bg-transparent px-1 text-[15px] font-semibold hover:border-[var(--input)] ${FOCUS_RING}`}
    />
  );
};
