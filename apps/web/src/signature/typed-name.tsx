import type { Stroke } from "@schreibzeug/editor-core";
import { useId } from "react";
import { m } from "../paraglide/messages";
import { PAD, PEN, padStyle } from "./drawing-pad";

type TypedNameProps = {
  name: string;
  onName: (name: string) => void;
  /** Der Name als Striche im Feld (typed-signature.ts). */
  strokes: Stroke[];
  missing: string[];
};

/** Lang genug für jeden Namen, den man noch als Unterschrift lesen kann. */
const MAX_NAME = 60;

/**
 * Ein Feld für den Namen und darunter die Unterschrift, die daraus wird. Fehlt ein Zeichen in der
 * Schreibschrift, steht es da und die Vorschau bleibt leer: Eine Unterschrift mit Lücke gibt es nicht.
 * Enter schließt nichts ab; über einen Link wäre das endgültig.
 */
export const TypedName = ({ name, onName, strokes, missing }: TypedNameProps) => {
  const id = useId();
  return (
    <div className="flex flex-col gap-3" style={{ maxWidth: PAD.width }}>
      <div className="flex flex-col gap-1.5 text-sm">
        <label htmlFor={id} className="font-medium">
          {m.signature_dialog_name()}
        </label>
        {/* Am Handy 16 px, sonst vergrößert Safari die Seite. */}
        <input
          id={id}
          value={name}
          maxLength={MAX_NAME}
          autoComplete="name"
          spellCheck={false}
          aria-invalid={missing.length > 0 || undefined}
          aria-describedby={missing.length > 0 ? `${id}-missing` : undefined}
          onChange={(event) => onName(event.target.value)}
          className="h-11 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 text-base outline-none focus:border-[var(--foreground)] sm:h-9 sm:text-sm"
        />
        {missing.length > 0 && (
          <p id={`${id}-missing`} role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
            {m.signature_dialog_missing({ characters: missing.join(" ") })}
          </p>
        )}
      </div>
      <svg
        role="img"
        aria-label={m.signature_dialog_preview()}
        viewBox={`0 0 ${PAD.width} ${PAD.height}`}
        style={padStyle}
        className="rounded-md border border-[var(--border)] bg-white"
        fill="none"
        stroke={PEN.color}
        strokeWidth={PEN.width}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {strokes.map((stroke, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: Striche haben nur ihre Stelle und keinen Zustand.
          <polyline key={index} points={stroke.map(({ x, y }) => `${x},${y}`).join(" ")} />
        ))}
      </svg>
    </div>
  );
};
