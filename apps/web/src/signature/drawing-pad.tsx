import type { Stroke } from "@schreibzeug/editor-core";
import { type PointerEvent, type RefObject, useEffect, useRef } from "react";
import { m } from "../paraglide/messages";

/** The drawing area in CSS pixels; drawn at the screen's pixel density so the strokes stay sharp. */
export const PAD = { width: 440, height: 160 };
/** The pen on the pad, for a drawn and a typed signature alike. */
export const PEN = { color: "#1e3a8a", width: 2.5 };

/** Narrower on a phone, but in proportion: a circle stays a circle in the PDF. */
export const padStyle = { width: "100%", maxWidth: PAD.width, aspectRatio: `${PAD.width} / ${PAD.height}` };

/**
 * Where the pointer is, in the pad's own pixels: on a narrow screen the pad is shown smaller than it
 * draws (in the same proportion, `aspect-ratio`), so the point is scaled back, or the ink would land
 * beside the finger.
 */
export const padPoint = (
  client: { x: number; y: number },
  box: { left: number; top: number; width: number; height: number },
) => ({
  x: ((client.x - box.left) * PAD.width) / box.width,
  y: ((client.y - box.top) * PAD.height) / box.height,
});

/** Draws the last bit of a stroke, as far as the pointer moved. */
const paint = (context: CanvasRenderingContext2D, stroke: Stroke) => {
  const [from, to] = stroke.slice(-2);
  if (!from || !to) return;
  context.beginPath();
  context.moveTo(from.x, from.y);
  context.lineTo(to.x, to.y);
  context.stroke();
};

type DrawingPadProps = {
  /** Was gezeichnet ist; das Feld hängt Punkte an. Geleert wird es mit einem neuen `key`. */
  strokes: RefObject<Stroke[]>;
  /** Beim Zeichnen: Es gibt etwas einzufügen. */
  onDrawn: () => void;
  /** Ausgeblendet statt entfernt: So übersteht die Zeichnung einen Blick auf „Tippen“. */
  hidden: boolean;
  /** Solange gesendet wird: Was jetzt noch dazukäme, stünde hier, aber nicht im PDF. */
  locked: boolean | undefined;
};

/** Das Feld, in dem man mit Maus, Stift oder Finger unterschreibt. */
export const DrawingPad = ({ strokes, onDrawn, hidden, locked }: DrawingPadProps) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  useEffect(() => {
    const element = canvas.current;
    const pen = element?.getContext("2d");
    if (!element || !pen) return;
    const ratio = window.devicePixelRatio || 1;
    element.width = PAD.width * ratio;
    element.height = PAD.height * ratio;
    pen.scale(ratio, ratio);
    pen.lineWidth = PEN.width;
    pen.lineCap = "round";
    pen.lineJoin = "round";
    pen.strokeStyle = PEN.color;
  }, []);

  const point = (event: PointerEvent<HTMLCanvasElement>) =>
    padPoint({ x: event.clientX, y: event.clientY }, event.currentTarget.getBoundingClientRect());
  const start = (event: PointerEvent<HTMLCanvasElement>) => {
    if (locked) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = true;
    strokes.current.push([point(event)]);
  };
  const move = (event: PointerEvent<HTMLCanvasElement>) => {
    const stroke = strokes.current.at(-1);
    const pen = canvas.current?.getContext("2d");
    if (!drawing.current || !stroke || !pen) return;
    stroke.push(point(event));
    paint(pen, stroke);
    onDrawn();
  };
  const end = () => {
    drawing.current = false;
  };

  return (
    <canvas
      ref={canvas}
      hidden={hidden}
      aria-label={m.signature_dialog_pad()}
      data-testid="signature-pad"
      style={{ ...padStyle, touchAction: "none" }}
      className="rounded-md border border-[var(--border)] bg-[var(--paper)]"
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerLeave={end}
      onPointerCancel={end}
    />
  );
};
