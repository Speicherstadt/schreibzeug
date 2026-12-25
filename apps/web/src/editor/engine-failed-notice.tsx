import { useState } from "react";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";

export type EngineFailedNoticeProps = {
  /** Wer die Datei nur ansieht, verliert nichts und liest das auch so. */
  readOnly: boolean;
  /** Lädt den Stand dieses Editors herunter. */
  onDownload: () => unknown;
  /** Öffnet die Datei neu, ohne die Seite zu laden. */
  onReopen: () => void;
};

/**
 * Die Engine ist ausgefallen (editor-core `failed`): was das heißt und die Wege weiter. web-apps rät
 * hier ebenso zur Kopie (documenteditor/main Main.js, EditingError). Der Fokus bleibt, wo er ist: Wer
 * gerade tippt, soll mit der nächsten Taste nichts auslösen.
 */
export const EngineFailedNotice = ({ readOnly, onDownload, onReopen }: EngineFailedNoticeProps) => {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const downloadCopy = async () => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await onDownload();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setFailure(m.engine_failed_notice_copy_failed({ reason }));
    }
    setBusy(false);
  };

  return (
    // `data-region`: F6 führt hierher (regions.ts), am Handy außer der Blattleiste der einzige Weg aus dem Dokument.
    <div
      data-region="notice"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-[var(--border)] bg-[var(--muted)] px-3 py-2"
    >
      <div className="min-w-0 flex-[1_1_16rem] text-sm">
        <p role="alert" className="m-0">
          {readOnly ? m.engine_failed_notice_view() : m.engine_failed_notice_edit()}
        </p>
        {failure && (
          <p role="alert" className="m-0 mt-1 text-[var(--danger)]">
            {failure}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {/* aria-disabled statt disabled: sonst fiele der Fokus auf die Seite (password-section.tsx). */}
        <Button
          className={`${TOUCH_SIZE} aria-disabled:opacity-40`}
          aria-disabled={busy || undefined}
          onClick={() => void downloadCopy()}
        >
          {m.engine_failed_notice_copy()}
        </Button>
        {/* Über einer älteren Version ist „Wiederherstellen“ die Hauptaktion (version-bar.tsx). */}
        <Button
          variant={readOnly ? "outline" : "primary"}
          className={TOUCH_SIZE}
          disabled={busy}
          onClick={onReopen}
        >
          {m.engine_failed_notice_reload()}
        </Button>
      </div>
    </div>
  );
};
