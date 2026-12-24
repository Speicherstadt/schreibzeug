import type { TextColor } from "@schreibzeug/editor-core";
import { Baseline, Check, Highlighter, PaintBucket } from "lucide-react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { popoverPanel, usePopover } from "../ui/use-popover";

/** Word's ten standard colours, so a colour picked here is one Word users know. */
const COLORS: Array<{ value: string; name: string }> = [
  { value: "#c00000", name: m.color_picker_dark_red() },
  { value: "#ff0000", name: m.color_picker_red() },
  { value: "#ffc000", name: m.color_picker_orange() },
  { value: "#ffff00", name: m.color_picker_yellow() },
  { value: "#92d050", name: m.color_picker_light_green() },
  { value: "#00b050", name: m.color_picker_green() },
  { value: "#00b0f0", name: m.color_picker_light_blue() },
  { value: "#0070c0", name: m.color_picker_blue() },
  { value: "#002060", name: m.color_picker_dark_blue() },
  { value: "#7030a0", name: m.color_picker_purple() },
];

/** Word's highlight colours, the first of web-apps' palette (editor-core HIGHLIGHT_COLORS). */
const HIGHLIGHTS: Array<{ value: string; name: string }> = [
  { value: "#ffff00", name: m.color_picker_yellow() },
  { value: "#00ff00", name: m.color_picker_light_green() },
  { value: "#00ffff", name: m.color_picker_turquoise() },
  { value: "#ff00ff", name: m.color_picker_pink() },
  { value: "#ff0000", name: m.color_picker_red() },
];

export type ColorPickerProps = {
  color: TextColor;
  disabled: boolean;
  onPick: (color: TextColor) => void;
  /** What is coloured: the text (default), a cell's fill, or the highlight behind text. */
  target?: "text" | "fill" | "highlight";
};

const TARGETS = {
  text: {
    label: m.color_picker_text_label(),
    palette: m.color_picker_text_palette(),
    none: m.color_picker_text_none(),
    Icon: Baseline,
    colors: COLORS,
  },
  fill: {
    label: m.color_picker_fill_label(),
    palette: m.color_picker_fill_palette(),
    none: m.color_picker_fill_none(),
    Icon: PaintBucket,
    colors: COLORS,
  },
  highlight: {
    label: m.color_picker_highlight_label(),
    palette: m.color_picker_highlight_palette(),
    none: m.color_picker_highlight_none(),
    Icon: Highlighter,
    colors: HIGHLIGHTS,
  },
} as const;

/** Hier ist die Farbe der Inhalt: Sie bleibt auch mit erzwungenen Farben, und ein Rand grenzt sie ab. */
const KEEPS_COLOR = "forced-color-adjust-none";

/**
 * Gewählt ist das Farbfeld mit dem Umriss außen, den Tastaturfokus hat das mit dem Ring innen; so ist auch beides
 * zugleich zu sehen. Der Ring ist hell und dunkel, damit er sich von jeder Farbe abhebt.
 */
const SWATCH =
  "size-6 rounded-sm outline-offset-1 hover:scale-110 aria-pressed:outline-2 aria-pressed:outline-[var(--foreground)] not-aria-pressed:focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--foreground),inset_0_0_0_4px_var(--background)]";

/**
 * A colour button: the icon with a bar in the current colour, opening Word's palette and the
 * colour-less choice ("Automatisch" for text, "Keine Füllung" for a fill).
 */
export const ColorPicker = ({ color, disabled, onPick, target = "text" }: ColorPickerProps) => {
  const { label, palette, none, Icon, colors } = TARGETS[target];
  const { open, toggle, close, ref } = usePopover();
  const pick = (value: TextColor) => {
    onPick(value);
    close();
  };

  return (
    <div ref={ref} className="relative">
      <Button
        variant="ghost"
        aria-label={label}
        aria-haspopup="true"
        aria-expanded={open}
        disabled={disabled}
        onClick={toggle}
        className="flex-col gap-0"
      >
        <Icon size={16} />
        <span
          aria-hidden
          className={`-mt-0.5 h-1 w-4 rounded-sm ${target === "text" ? "bg-[var(--foreground)] forced-colors:bg-[CanvasText]" : ""} ${KEEPS_COLOR} forced-colors:outline-1 forced-colors:outline-[CanvasText]`}
          style={{ background: color ?? undefined }}
        />
      </Button>
      {open && (
        <fieldset data-panel className={popoverPanel}>
          <legend className="sr-only">{palette}</legend>
          <button
            type="button"
            onClick={() => pick(null)}
            className="flex h-8 items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-[var(--muted)]"
          >
            <span
              className={`size-4 rounded-sm border border-[var(--border)] ${target === "text" ? "bg-[var(--foreground)] forced-colors:bg-[CanvasText]" : ""}`}
            />
            {none}
            {color === null && <Check size={14} className="ml-auto" aria-hidden />}
          </button>
          <div className="grid grid-cols-10 gap-1">
            {colors.map(({ value, name }) => (
              <button
                key={value}
                type="button"
                aria-label={name}
                aria-pressed={color === value}
                title={name}
                onClick={() => pick(value)}
                style={{ background: value }}
                className={`${SWATCH} ${KEEPS_COLOR} forced-colors:border forced-colors:border-[CanvasText]`}
              />
            ))}
          </div>
        </fieldset>
      )}
    </div>
  );
};
