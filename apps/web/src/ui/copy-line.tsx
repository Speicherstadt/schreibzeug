import { Check, Copy } from "lucide-react";
import { type Ref, useState } from "react";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "./button";

/** Copies a text, and says so for a moment. */
const CopyButton = ({ text, label }: { text: string; label: string }) => {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="ghost"
      className={TOUCH_SIZE}
      aria-label={label}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check size={15} /> : <Copy size={15} />}
    </Button>
  );
};

/** A line to copy: a token, the command that connects Claude Code, a link to reset a password. */
export const CopyLine = ({
  label,
  value,
  inputRef,
}: {
  label: string;
  value: string;
  /** Für den Fokus, wenn die Zeile gerade erschienen ist. */
  inputRef?: Ref<HTMLInputElement>;
}) => (
  <div className="flex items-center gap-2">
    <input
      ref={inputRef}
      readOnly
      aria-label={label}
      value={value}
      onFocus={(event) => event.currentTarget.select()}
      className="h-8 max-sm:h-11 min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--muted)] px-2 font-mono text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--foreground)]"
    />
    <CopyButton text={value} label={m.access_tokens_copy({ label })} />
  </div>
);
