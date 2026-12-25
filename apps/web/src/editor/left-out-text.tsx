import { X } from "lucide-react";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { ConfirmDialog } from "../ui/confirm-dialog";
import { CopyButton } from "../ui/copy-button";
import { FOCUS_RING } from "../ui/focus-ring";
import { useReturnFocus } from "../ui/return-focus";
import type { LeftOut } from "./use-left-out-text";

/**
 * Getippter Text, der nicht mehr ins Dokument kam (editor-core `textLeftOut`), etwa weil jemand anderes den
 * Absatz über eine Minute lang gesperrt hielt. Er steht nur noch hier und bleibt, bis die Person ihn
 * verwirft. Der Fokus bleibt, wo er ist: Wer gerade tippt, soll mit der nächsten Taste nichts auslösen.
 */
export const LeftOutText = ({ texts, discard, asked }: LeftOut) => {
  const isShown = texts.length > 0;
  useReturnFocus(isShown);
  if (!isShown) return null;
  return (
    // `data-region`: F6 führt hierher (regions.ts).
    <div
      data-region="left-out"
      className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-sm"
    >
      <div className="min-w-0 flex-[1_1_10rem]">
        {/* Der Schlüssel sagt weiteren Text neu an; den Text selbst liest ein Screenreader, wann die Person will. */}
        <p key={texts.length} role="alert" className="m-0">
          {m.left_out_text_reason()}
        </p>
        {/* biome-ignore lint/a11y/useSemanticElements: <fieldset> ist für Formularfelder. */}
        <div
          role="group"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: sonst ließe sich nur mit der Maus scrollen.
          tabIndex={0}
          aria-label={m.left_out_text_label()}
          className={`mt-1 max-h-[min(6rem,20vh)] overflow-y-auto overscroll-contain rounded-sm bg-[var(--background)] px-2 py-1 whitespace-pre-wrap [overflow-wrap:anywhere] ${FOCUS_RING}`}
        >
          {texts.join("\n")}
        </div>
      </div>
      <CopyButton text={texts.join("\n")} label={m.left_out_text_copy()} isLabelShown />
      <Button
        variant="ghost"
        className={TOUCH_SIZE}
        aria-label={m.left_out_text_discard()}
        title={m.left_out_text_discard()}
        onClick={discard}
      >
        <X size={15} />
      </Button>
      <ConfirmDialog
        asked={
          asked && {
            title: m.left_out_text_ask_title(),
            text: m.left_out_text_ask(),
            confirm: m.left_out_text_discard(),
          }
        }
        onCancel={() => asked?.stay()}
        onConfirm={() => asked?.go()}
      />
    </div>
  );
};
