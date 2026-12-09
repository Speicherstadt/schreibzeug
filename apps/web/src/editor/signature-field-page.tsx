import { X } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, type RefObject, useRef } from "react";
import { m } from "../paraglide/messages";
import type { PlacedField } from "./signature-fields";

export type { PlacedField };

export type FieldPageProps = {
  /** Das Bild der Seite, wie ein Leser sie zeigt (signature-page-image.ts); null: weiße Fläche. */
  image: string | null;
  /** Breite durch Höhe der Seite, wie ein Leser sie zeigt: die Fläche, wenn es kein Bild gibt. */
  aspect: number;
  page: number;
  fields: PlacedField[];
  /** Wessen Felder gerade gesetzt werden; ihre sind durchgezogen, die der anderen gestrichelt. */
  active: number;
  /** Ein neues Feld für die aktive Person, mit der Mitte an dieser Stelle (Anteile der Seite). */
  onAdd: (point: { x: number; y: number }) => void;
  onMove: (placed: PlacedField, dx: number, dy: number) => void;
  onRemove: (placed: PlacedField) => void;
};

/** Pfeiltasten schieben ein Feld um ein Hundertstel der Seite, mit Umschalt um ein Zehntel. */
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Wo der Zeiger auf der Seite ist, als Anteil von oben links. */
const shareOf = (area: HTMLElement | null, event: { clientX: number; clientY: number }) => {
  const box = area?.getBoundingClientRect();
  return box
    ? { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }
    : null;
};

/**
 * Eine Seite mit den Feldern darauf: Ein Klick auf die Seite setzt ein Feld, ein Feld lässt sich
 * ziehen oder mit den Pfeiltasten schieben und mit Entf entfernen. Die Seite ist höchstens so hoch,
 * dass Personen und Absenden im Blick bleiben.
 */
export const FieldPage = ({
  image,
  aspect,
  page,
  fields,
  active,
  onAdd,
  onMove,
  onRemove,
}: FieldPageProps) => {
  const area = useRef<HTMLDivElement>(null);
  const label = m.signature_field_page_image({ page: String(page + 1) });
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Mit der Tastatur setzt „Feld hinzufügen“ ein Feld (signature-request-form.tsx).
    // biome-ignore lint/a11y/noStaticElementInteractions: Der Klick auf die Seite ist die Abkürzung zum selben Knopf.
    <div
      ref={area}
      data-testid="field-page"
      className="relative mx-auto w-fit max-w-full cursor-crosshair select-none border border-[var(--border)] bg-[var(--paper)]"
      onClick={(event) => {
        const target = event.target as HTMLElement;
        if (target !== event.currentTarget && target.dataset.page === undefined) return;
        const at = shareOf(area.current, event);
        if (at) onAdd(at);
      }}
    >
      {image ? (
        <img
          src={image}
          alt={label}
          data-page=""
          // Das Verhältnis der Seite, schon bevor das Bild geladen ist.
          width={Math.round(1000 * aspect)}
          height={1000}
          className="block h-auto max-h-[60vh] w-auto max-w-full"
          draggable={false}
        />
      ) : (
        // Eine Seite, die die Engine nicht malt (im selben Lauf eingefügt): weiß, im Format der Seite.
        <div
          role="img"
          aria-label={label}
          data-page=""
          className="max-w-full"
          style={{ width: `${60 * aspect}vh`, aspectRatio: String(aspect) }}
        />
      )}
      {fields.map((placed) => (
        <FieldBox
          key={`${placed.signer}-${placed.index}`}
          placed={placed}
          page={page}
          mine={placed.signer === active}
          area={area}
          onMove={onMove}
          onRemove={onRemove}
        />
      ))}
    </div>
  );
};

type FieldBoxProps = {
  placed: PlacedField;
  page: number;
  mine: boolean;
  area: RefObject<HTMLDivElement | null>;
  onMove: FieldPageProps["onMove"];
  onRemove: FieldPageProps["onRemove"];
};

/** Ein Feld: mit Maus, Stift oder Finger zu ziehen (`touch-none`, sonst scrollte der Dialog). */
const FieldBox = ({ placed, page, mine, area, onMove, onRemove }: FieldBoxProps) => {
  const drag = useRef<{ x: number; y: number } | null>(null);
  const { field } = placed;
  const moveBy = (event: PointerEvent<HTMLButtonElement>) => {
    const at = shareOf(area.current, event);
    const from = drag.current;
    if (!at || !from) return;
    onMove(placed, at.x - from.x, at.y - from.y);
    drag.current = at;
  };
  const keys = (event: KeyboardEvent<HTMLButtonElement>) => {
    const arrow = ARROWS[event.key];
    if (arrow) {
      event.preventDefault();
      const step = event.shiftKey ? 0.1 : 0.01;
      onMove(placed, arrow[0] * step, arrow[1] * step);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      onRemove(placed);
    }
  };
  const stop = () => {
    drag.current = null;
  };
  return (
    <div
      className={`absolute flex items-stretch rounded-sm border-2 bg-[var(--paper)]/70 ${mine ? "border-[var(--paper-ink)]" : "border-dashed border-[var(--paper-muted)]"}`}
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
        // Am Handy ist das Feld nur gut 1 cm hoch: oben und unten eine unsichtbar größere Fläche zum Greifen.
        className="relative min-w-0 flex-1 cursor-move touch-none truncate px-1 text-left text-xs text-[var(--paper-ink)] before:absolute before:inset-x-0 before:-inset-y-3 before:content-['']"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = shareOf(area.current, event);
        }}
        onPointerMove={moveBy}
        onPointerUp={stop}
        onPointerCancel={stop}
        onLostPointerCapture={stop}
        onKeyDown={keys}
      >
        {placed.name}
      </button>
      <button
        type="button"
        aria-label={m.signature_field_page_remove({ name: placed.name })}
        className="flex min-h-6 min-w-6 items-center justify-center text-[var(--paper-muted)] hover:text-[var(--paper-ink)]"
        onClick={() => onRemove(placed)}
      >
        <X size={14} />
      </button>
    </div>
  );
};
