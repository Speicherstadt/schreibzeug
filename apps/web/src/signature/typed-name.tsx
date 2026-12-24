import type { Stroke } from "@schreibzeug/editor-core";
import { type RefObject, useId } from "react";
import { m } from "../paraglide/messages";
import { Input } from "../ui/input";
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
        <Input
          ref={input}
          id={id}
          value={name}
          // Nicht `readOnly`: So sieht ein Feld zum Kopieren aus, und der Name spränge beim Senden um.
          aria-readonly={locked || undefined}
          autoComplete="name"
          spellCheck={false}
          aria-invalid={problem !== null || undefined}
          aria-describedby={problem ? `${id}-problem` : undefined}
          onChange={(event) => {
            if (!locked) onName(event.target.value);
          }}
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
