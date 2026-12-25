import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "./button";
import { useNotice } from "./use-notice";

const SHOWN_MS = 1500;

type Announcement = { text: string; failed: boolean; id: number };

/**
 * The one button that copies a link or a token. `label` is required, as it is all a screenreader
 * hears: in a list every button needs its own (“Link für Clara kopieren”). The button says by
 * itself what happened, in a live region of its own that is always in the DOM (a region that
 * appears with its text is not announced) and that sits beside the button, so the focus stays on
 * it. `copiedText` tells what was copied where the label does not say enough; it never contains
 * the copied text, which may be a token. A clipboard that refuses (plain http, no permission)
 * is not an error of the page: the failure is shown and announced, and the text can still be
 * selected and copied by hand.
 */
export const CopyButton = ({
  text,
  label,
  copiedText = m.copy_button_copied(),
  isLabelShown = false,
}: {
  text: string;
  label: string;
  copiedText?: string;
  /** Mit sichtbarem Text, wo Kopieren die Hauptsache ist (editor/left-out-text.tsx). */
  isLabelShown?: boolean;
}) => {
  const [announcement, announce] = useNotice<Announcement>();
  const [checked, setChecked] = useState(false);
  const copy = async () => {
    // Without a secure context `navigator.clipboard` is missing and the call itself throws.
    const written = await Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => true,
        () => false,
      );
    announce({
      text: written ? copiedText : m.copy_button_failed(),
      failed: !written,
      id: (announcement?.id ?? 0) + 1,
    });
    setChecked(written);
    if (written) setTimeout(() => setChecked(false), SHOWN_MS);
  };
  return (
    <>
      <Button
        variant={isLabelShown ? "outline" : "ghost"}
        className={TOUCH_SIZE}
        aria-label={label}
        onClick={() => void copy()}
      >
        {checked ? <Check size={15} /> : <Copy size={15} />}
        {isLabelShown && label}
      </Button>
      {/* The failure is shown to everyone, on a line of its own under the row (the row wraps), so
          it hides no other button the focus can go to (WCAG 2.4.11); “copied” is already told by
          the check mark. `w-0 min-w-full`: as wide as the row, but its text does not widen a row
          that is only as wide as link and button (the signature list), so nothing moves. */}
      <span
        role="status"
        className={
          announcement?.failed ? "order-last w-0 min-w-full text-xs text-[var(--danger)]" : "sr-only"
        }
      >
        {/* A new element for every message, so the same text twice is heard twice. */}
        {announcement && <span key={announcement.id}>{announcement.text}</span>}
      </span>
    </>
  );
};
