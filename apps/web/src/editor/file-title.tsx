import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { isApiFailure } from "../api/client";
import { fieldProps, type InputError, sendingFailed } from "../api/input-error";
import { wasLost } from "../api/lost";
import { shortName } from "../files/table-notice";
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
  /**
   * Why the name in the field is not stored; null once it is, or the field shows the stored one again, and as soon
   * as the next try starts, so the same reason is a new message.
   */
  onError: (error: InputError | null) => void;
  error: InputError | null;
  /** The element with the message, which describes the field when the name is the reason. */
  errorId: string;
};

type Renaming = Pick<FileTitleProps, "onRename" | "onError"> & { name: string };

/** Der Name im Feld und was beim Umbenennen daraus wird. */
const useRenaming = ({ name, onRename, onError }: Renaming) => {
  const [base, extension] = splitExtension(name);
  const [draft, setDraft] = useState(base);
  // Der gespeicherte Name rückt nach, außer im Feld steht schon etwas anderes, das noch nicht gespeichert ist.
  const shown = useRef(base);
  /** Der Name des letzten Versuchs. */
  const tried = useRef<string | null>(null);
  /** Ein Versuch läuft noch oder blieb ohne Antwort: Vielleicht heißt die Datei nicht mehr `base`. */
  const isOpen = useRef(false);
  /** Ob jemand den Namen im Feld getippt hat; wer nur hinein- und hinausgeht, ändert nichts. */
  const isTyped = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: nur wenn ein anderer Name gespeichert ist
  useEffect(() => {
    const before = shown.current;
    shown.current = base;
    isOpen.current = false;
    setDraft((typed) => (typed === before || typed.trim() === base ? base : typed));
    // Im Feld steht jetzt der gespeicherte Name: Es ging nur die Antwort verloren, oder das Feld rückte nach.
    // Oder er kam doch an, während schon weitergetippt wird.
    if (draft === before || draft.trim() === base || tried.current === base) onError(null);
  }, [base]);
  // Nur der letzte Versuch meldet sich: Ein früherer, der später scheitert, sagt nichts über den Namen im Feld.
  const attempt = useRef(0);

  const commit = async () => {
    const next = draft.trim();
    attempt.current += 1;
    const mine = attempt.current;
    onError(null);
    // Ist offen, ob ein anderer Name gilt, geht auch der alte hinaus, wenn ihn jemand getippt hat.
    const isBack = next === base;
    if (!onRename || !next || (isBack && !(isOpen.current && isTyped.current))) {
      isTyped.current = false;
      return setDraft(base);
    }
    tried.current = next;
    const wasOpen = isOpen.current;
    isOpen.current = true;
    try {
      await onRename(`${next}${extension}`);
      if (mine === attempt.current) {
        // Kam die neue Liste nicht an, zeigt das Feld beim nächsten Zurück noch den alten Namen.
        isOpen.current = next !== shown.current;
        isTyped.current = false;
      }
    } catch (failure) {
      // `shown`: Ein früherer Versuch kann denselben Namen schon gespeichert haben.
      if (!isBack && next === shown.current) return;
      if (mine !== attempt.current) return;
      if (!wasLost(failure)) isOpen.current = wasOpen;
      const { message, input } = sendingFailed(failure);
      // Ohne Netz ging dieser Versuch nicht hinaus, und der davor bleibt offen.
      const isUnsure = wasLost(failure) || (isOpen.current && !isApiFailure(failure));
      onError({
        message: isUnsure
          ? m.node_actions_rename_unsure({ name: shortName(name) })
          : m.file_title_failed({ reason: message }),
        input,
      });
    }
  };
  /** Zurück zum gespeicherten Namen, ohne etwas zu senden. */
  const discard = () => {
    isTyped.current = false;
    setDraft(base);
  };
  const change = (text: string) => {
    isTyped.current = true;
    setDraft(text);
  };
  return { base, draft, change, commit, discard };
};

/**
 * The file's name at the top, editable in place as in Google Docs: Enter or leaving the field
 * renames, Escape goes back; after both, typing goes on in the document. A name that could not be stored
 * stays in the field, to try again. The extension stays as it is.
 */
export const FileTitle = ({ name, onRename, onError, error, errorId }: FileTitleProps) => {
  const { base, draft, change, commit, discard } = useRenaming({ name, onRename, onError });
  const leaveToDocument = useLeaveToDocument();

  if (!onRename) {
    return <h1 className="m-0 truncate text-[15px] font-semibold">{base}</h1>;
  }
  return (
    <input
      aria-label={m.file_title_label()}
      value={draft}
      {...fieldProps(error, errorId)}
      size={Math.max(4, draft.length)}
      onChange={(event) => change(event.target.value)}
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
          // Sofort und nicht erst im nächsten Bild: Was gleich danach getippt wird, käme sonst noch in den Namen.
          // Das Verlassen findet so den alten Namen und ändert nichts.
          flushSync(discard);
          event.currentTarget.blur();
          leaveToDocument({ escaped: true });
        }
      }}
      className={`-mx-1 min-w-0 max-w-full truncate rounded-md [field-sizing:content] border border-transparent bg-transparent px-1 text-[15px] font-semibold hover:border-[var(--input)] aria-invalid:border-[var(--danger)] ${FOCUS_RING}`}
    />
  );
};
