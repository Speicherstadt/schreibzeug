import { X } from "lucide-react";
import { useState } from "react";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { CopyButton } from "../ui/copy-button";

/**
 * Getippter Text, der nicht mehr ins Dokument kam (editor-core `textLeftOut`), etwa weil jemand anderes den
 * Absatz über eine Minute lang gesperrt hielt. Er steht nur noch hier und bleibt, bis die Person ihn
 * schließt. Der Fokus bleibt, wo er ist: Wer gerade tippt, soll mit der nächsten Taste nichts auslösen.
 */
export const LeftOutText = ({ texts }: { texts: readonly string[] }) => {
  const [closed, setClosed] = useState(0);
  const text = texts.slice(closed).join("\n");
  if (!text) return null;
  return (
    // `data-region`: F6 führt hierher (regions.ts).
    <div
      data-region="notice"
      className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-sm"
    >
      <div className="min-w-0 flex-[1_1_16rem]">
        <p role="alert" className="m-0">
          {m.left_out_text_reason()}
        </p>
        <p className="m-0 mt-1 max-h-24 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
          {text}
        </p>
      </div>
      <CopyButton text={text} label={m.left_out_text_copy()} />
      <Button
        variant="ghost"
        className={TOUCH_SIZE}
        aria-label={m.left_out_text_close()}
        onClick={() => setClosed(texts.length)}
      >
        <X size={15} />
      </Button>
    </div>
  );
};
