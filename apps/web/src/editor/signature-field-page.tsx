import type { SignatureField } from "@schreibzeug/files-api";
import { X } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useRef } from "react";
import { m } from "../paraglide/messages";

/** Ein Feld auf der Seite und wem es gehört. */
export type PlacedField = { signer: number; index: number; field: SignatureField; name: string };

export type FieldPageProps = {
  /** Das Bild der Seite, wie ein Leser sie zeigt (page-image.ts). */
  image: string;
  page: number;
  fields: PlacedField[];
  /** Wessen Felder gerade gesetzt werden; ihre sind durchgezogen, die der anderen gestrichelt. */
  active: number;
  /** Ein neues Feld für die aktive Person, mit der Mitte an dieser Stelle (Anteile der Seite). */
  onAdd: (point: { x: number; y: number }) => void;
  onMove: (placed: PlacedField, dx: number, dy: number) => void;
  onRemove: (placed: PlacedField) => void;
};

/** Pfeiltasten schieben ein Feld um ein Hundertstel der Seite. */
const STEP = 0.01;
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-STEP, 0],
  ArrowRight: [STEP, 0],
  ArrowUp: [0, -STEP],
  ArrowDown: [0, STEP],
};

/**
 * Eine Seite mit den Feldern darauf: Ein Klick auf die Seite setzt ein Feld, ein Feld lässt sich
 * ziehen oder mit den Pfeiltasten schieben und mit Entf entfernen.
 */
export const FieldPage = ({ image, page, fields, active, onAdd, onMove, onRemove }: FieldPageProps) => {
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{ placed: PlacedField; x: number; y: number } | null>(null);

  const share = (event: PointerEvent) => {
    const box = area.current?.getBoundingClientRect();
    return box
      ? { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }
      : null;
  };

  const startDrag = (event: PointerEvent<HTMLButtonElement>, placed: PlacedField) => {
    const at = share(event);
    if (!at) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { placed, ...at };
  };
  const moveDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const at = share(event);
    const current = drag.current;
    if (!at || !current) return;
    onMove(current.placed, at.x - current.x, at.y - current.y);
    drag.current = { ...current, ...at };
  };
  const keys = (event: KeyboardEvent<HTMLButtonElement>, placed: PlacedField) => {
    const arrow = ARROWS[event.key];
    if (arrow) {
      event.preventDefault();
      onMove(placed, ...arrow);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      onRemove(placed);
    }
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Mit der Tastatur setzt „Feld hinzufügen“ ein Feld (signature-request-form.tsx).
    // biome-ignore lint/a11y/noStaticElementInteractions: Der Klick auf die Seite ist die Abkürzung zum selben Knopf.
    <div
      ref={area}
      data-testid="field-page"
      className="relative cursor-crosshair select-none border border-[var(--border)] bg-white"
      onClick={(event) => {
        if (event.target !== event.currentTarget && event.target !== area.current?.firstChild) return;
        const box = event.currentTarget.getBoundingClientRect();
        onAdd({ x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height });
      }}
    >
      <img
        src={image}
        alt={m.signature_field_page_image({ page: String(page + 1) })}
        className="block w-full"
        draggable={false}
      />
      {fields.map((placed) => {
        const { field } = placed;
        const mine = placed.signer === active;
        return (
          <div
            key={`${placed.signer}-${placed.index}`}
            className={`absolute flex items-stretch rounded-sm border-2 bg-[var(--background)]/70 ${mine ? "border-[var(--primary)]" : "border-dashed border-[var(--muted-foreground)]"}`}
            style={{
              left: `${field.x * 100}%`,
              top: `${field.y * 100}%`,
              width: `${field.width * 100}%`,
              height: `${field.height * 100}%`,
            }}
          >
            <button
              type="button"
              data-testid="signature-field"
              aria-label={m.signature_field_page_field({ name: placed.name, page: String(page + 1) })}
              className="min-w-0 flex-1 cursor-move truncate px-1 text-left text-xs text-[var(--foreground)]"
              onPointerDown={(event) => startDrag(event, placed)}
              onPointerMove={moveDrag}
              onPointerUp={() => {
                drag.current = null;
              }}
              onKeyDown={(event) => keys(event, placed)}
            >
              {placed.name}
            </button>
            <button
              type="button"
              aria-label={m.signature_field_page_remove({ name: placed.name })}
              className="flex items-center px-0.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              onClick={() => onRemove(placed)}
            >
              <X size={12} />
            </button>
          </div>
        );
      })}
    </div>
  );
};
