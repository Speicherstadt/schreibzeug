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
   * open with the drawing and cannot be closed, because the signature is set all the same. It shows
   * `failure` if it fails, and the caller closes it on success. Without
   * it, as in the PDF editor, the dialog closes as soon as the strokes are handed over.
   */
  pending?: boolean;
  /** Bei `pending`: Der Server antwortet schon lange nicht. Der Dialog sagt es und lässt sich schließen. */
  overdue?: boolean;
  failure?: string | null;
};

/**
 * A signature to put on a PDF: drawn with the mouse, a pen or a finger, typed, or the last one used in
 * this browser. It goes on the page as ink, sharp at any size; it is no digital signature.
 */
export const SignatureDialog = ({ open, onClose, ...pad }: SignatureDialogProps) => (
  <Dialog
    open={open}
    title={m.signature_dialog_title()}
    wide
    locked={Boolean(pad.pending && !pad.overdue)}
    onClose={onClose}
  >
    {open && <SignaturePad onClose={onClose} {...pad} />}
  </Dialog>
);

type Mode = "draw" | "type";
const MODES: { mode: Mode; label: () => string }[] = [
  { mode: "draw", label: m.signature_dialog_draw },
  { mode: "type", label: m.signature_dialog_type },
];

type ModeChoiceProps = {
  mode: Mode;
  onMode: (mode: Mode) => void;
  /** Solange gesendet wird: Zu sehen bleibt, was unterwegs ist. */
  locked: boolean | undefined;
};

/** Zeichnen oder tippen: native Radios, also mit den Pfeiltasten; am Handy so hoch wie ein Finger. */
const ModeChoice = ({ mode, onMode, locked }: ModeChoiceProps) => (
  <fieldset
    disabled={locked}
    className="m-0 flex gap-1 self-start rounded-md border border-[var(--border)] p-1 disabled:opacity-40"
  >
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
  overdue = false,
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
      <ModeChoice mode={signature.mode} onMode={signature.setMode} locked={pending} />
      <p className="m-0 text-sm text-[var(--muted-foreground)]">{intro[signature.mode]}</p>
      <DrawingPad key={round} {...pad} locked={pending} />
      {signature.mode === "type" && <TypedName {...signature.typed} locked={pending} />}
      <PadFooter
        failure={failure ?? refused}
        pending={pending}
        overdue={overdue}
        ready={signature.ready}
        clearable={signature.clearable}
        action={action}
        onClear={signature.clear}
        onStored={stored && (() => insert(stored))}
        onClose={onClose}
        onInsert={() => insert(signature.strokes())}
      />
    </div>
  );
};

type PadFooterProps = {
  onClose: () => void;
  /** Wie in `SignatureDialogProps`; undefined, wenn das Einfügen auf keinen Server wartet. */
  pending: boolean | undefined;
  overdue: boolean;
  failure: string | null;
  /** Ob es eine Unterschrift zum Einfügen gibt, gezeichnet oder getippt. */
  ready: boolean;
  /** Ob etwas zu löschen ist; auch ein Name, aus dem keine Unterschrift wird. */
  clearable: boolean;
  action: string;
  onClear: () => void;
  /** Fügt die letzte Unterschrift ein; null, wenn es keine gibt. */
  onStored: (() => void) | null;
  onInsert: () => void;
};

/**
 * Meldung und Knöpfe, unten festgehalten: Bei 200 % Zoom sind sie sonst nicht zugleich zu sehen. Auf noch
 * niedrigeren Bildschirmen nicht, dort bliebe vom Feld nichts übrig.
 */
const PadFooter = ({
  failure,
  pending,
  overdue,
  ready,
  clearable,
  action,
  onClear,
  onStored,
  onClose,
  onInsert,
}: PadFooterProps) => (
  <div className="bottom-0 -mx-5 -mb-5 flex flex-col gap-3 bg-[var(--background)] px-5 pt-2 pb-5 [@media(min-height:23rem)]:sticky">
    {failure && (
      <p role="alert" className="m-0 text-sm text-[var(--danger)]">
        {failure}
      </p>
    )}
    {pending !== undefined && (
      // Leer nur unsichtbar, nicht `hidden`: sonst fehlt die Region im Zugänglichkeitsbaum, wenn der Text kommt.
      <p role="status" className="m-0 text-sm text-[var(--muted-foreground)] empty:sr-only">
        {pending ? (overdue ? m.sign_page_no_answer() : m.sign_page_sending()) : ""}
      </p>
    )}
    {/* On a phone one under the other, so no label has to break inside its button. */}
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="flex gap-2">
        <Button
          variant="ghost"
          disabled={!clearable}
          aria-disabled={pending || undefined}
          className="aria-disabled:opacity-40"
          onClick={() => {
            if (!pending) onClear();
          }}
        >
          {m.common_delete()}
        </Button>
        {onStored && (
          <Button variant="outline" onClick={onStored}>
            {m.signature_dialog_last()}
          </Button>
        )}
      </div>
      <div className="flex flex-col-reverse gap-2 sm:ml-auto sm:flex-row">
        <Button
          variant="ghost"
          aria-disabled={(pending && !overdue) || undefined}
          className="aria-disabled:opacity-40"
          onClick={() => {
            if (!pending || overdue) onClose();
          }}
        >
          {m.common_cancel()}
        </Button>
        <Button
          variant="primary"
          disabled={!ready}
          aria-disabled={pending || undefined}
          aria-busy={pending || undefined}
          className="aria-disabled:opacity-40"
          onClick={onInsert}
        >
          {action}
        </Button>
      </div>
    </div>
  </div>
);
