import type { Ref } from "react";

/** A box with a finger's size around it on a phone (44 px, WCAG 2.5.5) and a ring for the keyboard. */
export const SelectBox = ({
  label,
  checked,
  indeterminate = false,
  onChange,
  ref,
}: {
  label: string;
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean, shift: boolean) => void;
  ref?: Ref<HTMLInputElement>;
}) => (
  <label className="flex h-8 w-8 cursor-pointer items-center justify-center max-sm:h-11 max-sm:w-11">
    <input
      ref={(input) => {
        if (input) input.indeterminate = indeterminate;
        if (typeof ref === "function") ref(input);
        else if (ref) ref.current = input;
      }}
      type="checkbox"
      aria-label={label}
      checked={checked}
      onChange={(event) =>
        // React takes the change from the click, so the click's keys come with it.
        onChange(event.target.checked, "shiftKey" in event.nativeEvent && Boolean(event.nativeEvent.shiftKey))
      }
      className="size-4 cursor-pointer accent-[var(--foreground)] dark:[color-scheme:dark] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--foreground)]"
    />
  </label>
);
