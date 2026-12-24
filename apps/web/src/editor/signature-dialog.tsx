import type { Stroke } from "@schreibzeug/editor-core";
import { useMemo, useRef, useState } from "react";
import { m } from "../paraglide/messages";
import { DrawingPad, PAD } from "../signature/drawing-pad";
import { TypedName } from "../signature/typed-name";
import { fitToPad, type TypedSignature, typedSignature } from "../signature/typed-signature";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";

/** Where the last signature is kept in this browser, to sign the next PDF with one click. */
const STORAGE_KEY = "schreibzeug:signature";

const isStrokes = (value: unknown): value is Stroke[] =>
  Array.isArray(value) &&
  value.every(
    (stroke) =>
      Array.isArray(stroke) &&
      stroke.every((point) => typeof point?.x === "number" && typeof point?.y === "number"),
  );

/** The last signature, or null when there is none or the browser keeps nothing. */
export const readStoredSignature = (): Stroke[] | null => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    return isStrokes(value) && value.some((stroke) => stroke.length > 0) ? value : null;
  } catch {
    return null;
  }
};

const storeSignature = (strokes: Stroke[]): void => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(strokes));
  } catch {
    // Private windows and blocked storage: the signature is used without being kept.
  }
};

export type SignatureDialogProps = {
  open: boolean;
  onClose: () => void;
  /** Puts the strokes as ink on the page in view. */
  onInsert: (strokes: Stroke[]) => void;
  /** What the dialog says above the pad, for drawing and typing, and on its button; the PDF editor's by default. */
  intro?: { draw: string; type: string };
  action?: string;
  /**
   * Whether the last signature of this browser is offered and the new one kept (the default). Not
   * for someone signing through a link: on a shared device they would get another person's
   * signature with one click, and theirs would stay behind.
   */
  remember?: boolean;
  /**
   * For an insert that waits on a server (signing through a link): while `pending` the dialog stays
   * open with the drawing, shows `failure` if it fails, and the caller closes it on success. Without
   * it, as in the PDF editor, the dialog closes as soon as the strokes are handed over.
   */
  pending?: boolean;
  failure?: string | null;
};

/**
 * A signature to put on a PDF: drawn with the mouse, a pen or a finger, typed, or the last one used in
 * this browser. It goes on the page as ink, sharp at any size; it is no digital signature.
 */
export const SignatureDialog = ({ open, onClose, ...pad }: SignatureDialogProps) => (
  <Dialog open={open} title={m.signature_dialog_title()} wide onClose={onClose}>
    {open && <SignaturePad onClose={onClose} {...pad} />}
  </Dialog>
);

type Mode = "draw" | "type";
const MODES: { mode: Mode; label: () => string }[] = [
  { mode: "draw", label: m.signature_dialog_draw },
  { mode: "type", label: m.signature_dialog_type },
];

/** Zeichnen oder tippen: native Radios, also mit den Pfeiltasten; am Handy so hoch wie ein Finger. */
const ModeChoice = ({ mode, onMode }: { mode: Mode; onMode: (mode: Mode) => void }) => (
  <fieldset className="m-0 flex gap-1 self-start rounded-md border border-[var(--border)] p-1">
    <legend className="sr-only">{m.signature_dialog_mode()}</legend>
    {MODES.map((option) => (
      <label
        key={option.mode}
        className="flex h-8 cursor-pointer items-center rounded px-3 text-sm font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] has-[:checked]:bg-[var(--border)] has-[:checked]:text-[var(--foreground)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--foreground)] max-sm:h-11"
      >
        <input
          type="radio"
          name="signature-mode"
          className="sr-only"
          checked={mode === option.mode}
          onChange={() => onMode(option.mode)}
        />
        {option.label()}
      </label>
    ))}
  </fieldset>
);

/** Warum aus dem getippten Namen keine Unterschrift wird, oder null. */
const problemOf = ({ missing, tooLong }: TypedSignature): string | null => {
  if (missing.length > 0) return m.signature_dialog_missing({ characters: missing.join(" ") });
  return tooLong ? m.signature_dialog_too_long() : null;
};

/** Was eingefügt würde, gezeichnet oder getippt; beides bleibt beim Wechsel stehen. */
const useSignature = () => {
  const [mode, setMode] = useState<Mode>("draw");
  const drawing = useRef<Stroke[]>([]);
  // Der Schlüssel des Felds: Ein neuer leert es.
  const [round, setRound] = useState(0);
  const [drawn, setDrawn] = useState(false);
  const [name, setName] = useState("");
  const typed = useMemo(() => {
    const signature = typedSignature(name);
    const problem = problemOf(signature);
    return { problem, strokes: problem ? [] : fitToPad(signature.strokes, PAD) };
  }, [name]);
  const input = useRef<HTMLInputElement>(null);
  const clear = () => {
    if (mode === "type") {
      setName("");
      // „Löschen“ wird damit gesperrt; der Fokus fiele sonst auf die Seite.
      input.current?.focus();
      return;
    }
    drawing.current = [];
    setDrawn(false);
    setRound(round + 1);
  };
  return {
    mode,
    setMode,
    clear,
    pad: { key: round, strokes: drawing, onDrawn: () => setDrawn(true), hidden: mode !== "draw" },
    typed: { name, onName: setName, input, ...typed },
    ready: mode === "draw" ? drawn : typed.strokes.length > 0,
    clearable: mode === "draw" ? drawn : name !== "",
    strokes: () => (mode === "draw" ? drawing.current : typed.strokes),
  };
};

const SignaturePad = ({
  onClose,
  onInsert,
  intro = { draw: m.signature_dialog_intro(), type: m.signature_dialog_type_intro() },
  action = m.common_insert(),
  remember = true,
  pending,
  failure: refused = null,
}: Omit<SignatureDialogProps, "open">) => {
  const waits = pending !== undefined;
  const signature = useSignature();
  const { key: round, ...pad } = signature.pad;
  const [stored] = useState(() => (remember ? readStoredSignature() : null));
  const [failure, setFailure] = useState<string | null>(null);

  const insert = (strokes: Stroke[]) => {
    // Not `disabled` while sending: a disabled button would drop the focus to the page.
    if (pending) return;
    setFailure(null);
    try {
      onInsert(strokes);
      if (remember) storeSignature(strokes);
      if (!waits) onClose();
    } catch (error) {
      setFailure(
        m.signature_dialog_failed({ error: error instanceof Error ? error.message : String(error) }),
      );
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <ModeChoice mode={signature.mode} onMode={signature.setMode} />
      <p className="m-0 text-sm text-[var(--muted-foreground)]">{intro[signature.mode]}</p>
      <DrawingPad key={round} {...pad} />
      {signature.mode === "type" && <TypedName {...signature.typed} />}
      {(failure ?? refused) && (
        <p role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
          {failure ?? refused}
        </p>
      )}
      {waits && (
        <p role="status" className="m-0 text-sm text-[var(--muted-foreground)] empty:hidden">
          {pending ? m.sign_page_sending() : ""}
        </p>
      )}
      {/* On a phone one under the other, so no label has to break inside its button. */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex gap-2">
          <Button variant="ghost" disabled={!signature.clearable} onClick={signature.clear}>
            {m.common_delete()}
          </Button>
          {stored && (
            <Button variant="outline" onClick={() => insert(stored)}>
              {m.signature_dialog_last()}
            </Button>
          )}
        </div>
        <div className="flex flex-col-reverse gap-2 sm:ml-auto sm:flex-row">
          <Button variant="ghost" onClick={onClose}>
            {m.common_cancel()}
          </Button>
          <Button
            variant="primary"
            disabled={!signature.ready}
            aria-busy={pending || undefined}
            onClick={() => insert(signature.strokes())}
          >
            {action}
          </Button>
        </div>
      </div>
    </div>
  );
};
