import type { Ref } from "react";
import { m } from "../paraglide/messages";
import { CopyButton } from "./copy-button";
import { Input } from "./input";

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
  <div className="flex flex-wrap items-center gap-2">
    <Input
      ref={inputRef}
      readOnly
      aria-label={label}
      value={value}
      onFocus={(event) => event.currentTarget.select()}
      height="sm"
      className="flex-1"
    />
    <CopyButton text={value} label={m.access_tokens_copy({ label })} />
  </div>
);
