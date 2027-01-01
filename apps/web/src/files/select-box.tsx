import { type Ref, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { FOCUS_RING } from "../ui/focus-ring";

/** Ein Kästchen, das am Handy rundum so groß wie ein Finger ist (44 px, WCAG 2.5.5); in px, damit große Schrift dem Namen nicht den Platz nimmt. */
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
}) => {
  const box = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => box.current as HTMLInputElement);
  // Gibt es nur als Eigenschaft, nicht als Attribut.
  useLayoutEffect(() => {
    if (box.current) box.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <label
      className="flex h-8 w-8 items-center justify-center max-sm:h-[44px] max-sm:w-[44px]"
      onMouseDown={(event) => event.shiftKey && event.preventDefault()}
    >
      <input
        ref={box}
        type="checkbox"
        aria-label={label}
        checked={checked}
        // React nimmt die Änderung vom Klick, und der weiß, ob Umschalt gedrückt war.
        onChange={({ target, nativeEvent }) =>
          onChange(target.checked, nativeEvent instanceof MouseEvent && nativeEvent.shiftKey)
        }
        className={`size-4 ${FOCUS_RING}`}
      />
    </label>
  );
};
