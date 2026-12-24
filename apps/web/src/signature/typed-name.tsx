import type { Stroke } from "@schreibzeug/editor-core";
import { type RefObject, useId } from "react";
import { m } from "../paraglide/messages";
import { PAD, PEN, padStyle } from "./drawing-pad";

type TypedNameProps = {
  name: string;
  onName: (name: string) => void;
  /** Der Name als Striche im Feld (typed-signature.ts). */
  strokes: Stroke[];
  /** Warum aus diesem Namen keine Unterschrift wird; null, wenn eine wird. */
  problem: string | null;
  input: RefObject<HTMLInputElement | null>;
  /** Solange gesendet wird: Zu sehen bleibt, was unterwegs ist. */
  locked: boolean | undefined;
};

/**
 * Ein Feld für den Namen und darunter die Unterschrift, die daraus wird. Fehlt ein Zeichen in der
 * Schreibschrift oder ist der Name zu lang, steht das da und die Vorschau bleibt leer: Eine Unterschrift
 * mit Lücke gibt es nicht, und kein `maxLength` schneidet den Namen still ab.
 * Enter schließt nichts ab; über einen Link wäre das endgültig.
 */
export const TypedName = ({ name, onName, strokes, problem, input, locked }: TypedNameProps) => {
  const id = useId();
  return (
    <div className="flex flex-col gap-3" style={{ maxWidth: PAD.width }}>
      <div className="flex flex-col gap-1.5 text-sm">
        <label htmlFor={id} className="font-medium">
          {m.signature_dialog_name()}
        </label>
        {/* Am Handy 16 px, sonst vergrößert Safari die Seite. */}
        <input
          ref={input}
          id={id}
          value={name}
          readOnly={locked}
          autoComplete="name"
          spellCheck={false}
          aria-invalid={problem !== null || undefined}
          aria-describedby={problem ? `${id}-problem` : undefined}
          onChange={(event) => onName(event.target.value)}
          className="h-11 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 text-base outline-none focus:border-[var(--foreground)] sm:h-9 sm:text-sm"
        />
        {problem && (
          <p id={`${id}-problem`} role="alert" className="m-0 text-sm text-[var(--danger)]">
            {problem}
          </p>
        )}
      </div>
      <svg
        role="img"
        aria-label={m.signature_dialog_preview()}
        viewBox={`0 0 ${PAD.width} ${PAD.height}`}
        style={padStyle}
        className="rounded-md border border-[var(--border)] bg-[var(--paper)]"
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
