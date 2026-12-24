import type { Stroke } from "@schreibzeug/editor-core";
import { type PointerEvent, useEffect, useId, useRef, useState } from "react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";

/** The drawing area in CSS pixels; drawn at the screen's pixel density so the strokes stay sharp. */
const WIDTH = 440;
const HEIGHT = 160;
const INK = "#1e3a8a";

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

/**
 * Where the pointer is, in the pad's own pixels: on a narrow screen the pad is shown smaller than it
 * draws (in the same proportion, `aspect-ratio`), so the point is scaled back, or the ink would land
 * beside the finger.
 */
export const padPoint = (
  client: { x: number; y: number },
  box: { left: number; top: number; width: number; height: number },
) => ({
  x: ((client.x - box.left) * WIDTH) / box.width,
  y: ((client.y - box.top) * HEIGHT) / box.height,
});

/** Draws strokes into the canvas, scaled from the size they were drawn at. */
const paint = (context: CanvasRenderingContext2D, strokes: Stroke[]) => {
  for (const stroke of strokes) {
    const [first, ...rest] = stroke;
    if (!first) continue;
    context.beginPath();
    context.moveTo(first.x, first.y);
    for (const point of rest) context.lineTo(point.x, point.y);
    context.stroke();
  }
};

export type SignatureDialogProps = {
  open: boolean;
  onClose: () => void;
  /** Puts the strokes as ink on the page in view. */
  onInsert: (strokes: Stroke[]) => void;
  /** What the dialog says above the pad, and on its button; the PDF editor's by default. */
  intro?: string;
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
 * A signature to put on a PDF: drawn with the mouse, a pen or a finger, or the last one used in
 * this browser. It goes on the page as ink, sharp at any size; it is no digital signature.
 */
export const SignatureDialog = ({ open, onClose, ...pad }: SignatureDialogProps) => {
  const introId = useId();
  return (
    <Dialog
      open={open}
      title={m.signature_dialog_title()}
      // Nur ein eigener Text nennt Folgen (über einen Link: danach ist das PDF abgeschlossen).
      describedBy={pad.intro && introId}
      wide
      locked={Boolean(pad.pending && !pad.overdue)}
      onClose={onClose}
    >
      {open && <SignaturePad introId={introId} onClose={onClose} {...pad} />}
    </Dialog>
  );
};

const SignaturePad = ({
  introId,
  onClose,
  onInsert,
  intro = m.signature_dialog_intro(),
  action = m.common_insert(),
  remember = true,
  pending,
  overdue = false,
  failure: refused = null,
}: Omit<SignatureDialogProps, "open"> & { introId: string }) => {
  const waits = pending !== undefined;
  const canvas = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Stroke[]>([]);
  const drawing = useRef(false);
  const [drawn, setDrawn] = useState(false);
  const [stored] = useState(() => (remember ? readStoredSignature() : null));
  const [failure, setFailure] = useState<string | null>(null);

  const context = () => canvas.current?.getContext("2d") ?? null;

  useEffect(() => {
    const element = canvas.current;
    const pen = element?.getContext("2d");
    if (!element || !pen) return;
    const ratio = window.devicePixelRatio || 1;
    element.width = WIDTH * ratio;
    element.height = HEIGHT * ratio;
    pen.scale(ratio, ratio);
    pen.lineWidth = 2.5;
    pen.lineCap = "round";
    pen.lineJoin = "round";
    pen.strokeStyle = INK;
  }, []);

  const point = (event: PointerEvent<HTMLCanvasElement>) =>
    padPoint({ x: event.clientX, y: event.clientY }, event.currentTarget.getBoundingClientRect());
  const start = (event: PointerEvent<HTMLCanvasElement>) => {
    // Was jetzt noch dazukäme, stünde hier, aber nicht im PDF.
    if (pending) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = true;
    strokes.current.push([point(event)]);
  };
  const move = (event: PointerEvent<HTMLCanvasElement>) => {
    const stroke = strokes.current.at(-1);
    const pen = context();
    if (!drawing.current || !stroke || !pen) return;
    stroke.push(point(event));
    paint(pen, [stroke.slice(-2)]);
    setDrawn(true);
  };
  const end = () => {
    drawing.current = false;
  };
  const clear = () => {
    const element = canvas.current;
    context()?.clearRect(0, 0, element?.width ?? 0, element?.height ?? 0);
    strokes.current = [];
    setDrawn(false);
  };

  const insert = (signature: Stroke[]) => {
    // Not `disabled` while sending: a disabled button would drop the focus to the page.
    if (pending) return;
    setFailure(null);
    try {
      onInsert(signature);
      if (remember) storeSignature(signature);
      if (!waits) onClose();
    } catch (error) {
      setFailure(
        m.signature_dialog_failed({ error: error instanceof Error ? error.message : String(error) }),
      );
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <p id={introId} className="m-0 text-sm text-[var(--muted-foreground)]">
        {intro}
      </p>
      <canvas
        ref={canvas}
        aria-label={m.signature_dialog_pad()}
        data-testid="signature-pad"
        // Narrower on a phone, but in proportion: a circle stays a circle in the PDF.
        style={{ width: "100%", maxWidth: WIDTH, aspectRatio: `${WIDTH} / ${HEIGHT}`, touchAction: "none" }}
        className="rounded-md border border-[var(--border)] bg-white forced-color-adjust-none forced-colors:border-[CanvasText]"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerLeave={end}
        onPointerCancel={end}
      />
      <PadFooter
        failure={failure ?? refused}
        pending={pending}
        overdue={overdue}
        drawn={drawn}
        action={action}
        onClear={clear}
        onStored={stored && (() => insert(stored))}
        onClose={onClose}
        onInsert={() => insert(strokes.current)}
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
  /** Ob etwas gezeichnet ist, das sich löschen und einfügen lässt. */
  drawn: boolean;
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
  drawn,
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
          disabled={!drawn}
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
          disabled={!drawn}
          aria-disabled={pending || undefined}
          aria-busy={pending || undefined}
          // Bei 320 px passt „Unterschreiben und abschließen“ trotzdem nicht in eine Zeile.
          className="aria-disabled:opacity-40 max-sm:h-auto max-sm:min-h-9 max-sm:py-1.5"
          onClick={onInsert}
        >
          {action}
        </Button>
      </div>
    </div>
  </div>
);
