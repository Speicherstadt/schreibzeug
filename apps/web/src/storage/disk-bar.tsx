import type { Storage } from "@schreibzeug/files-api";
import { diskLevel, type Tone } from "../lib/storage";

const FILL: Record<Tone, string> = {
  normal: "bg-[var(--primary)]",
  warn: "bg-[var(--warning)]",
  full: "bg-[var(--danger)]",
};

/**
 * Wie voll das Laufwerk ist, als schmaler Balken. Erzwungene Farben (Kontrastmodus) malen Füllung und Spur
 * gleich, außer es sind Systemfarben: Dort bekommt die Füllung die einer Auswahl und die Spur einen Rand.
 * Die Spur ist nicht `--muted`: So färbt sich der Link in der Navigation beim Überfahren (storage-meter.tsx).
 */
export const DiskBar = ({ disk, label }: { disk: NonNullable<Storage["disk"]>; label: string }) => {
  const { percent, tone } = diskLevel(disk);
  return (
    <>
      {/* A native meter for screen readers; the bar is drawn by hand, as browsers style <meter> each their own way. */}
      <meter className="sr-only" aria-label={label} min={0} max={100} value={Math.round(percent)} />
      <div
        aria-hidden
        data-testid="disk-bar"
        className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--border)] forced-colors:h-2 forced-colors:border forced-colors:border-[CanvasText]"
      >
        <div
          className={`h-full rounded-full forced-colors:bg-[Highlight] ${FILL[tone]}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </>
  );
};
