import { ChevronDown } from "lucide-react";
import type { SelectHTMLAttributes } from "react";
import { FIELD, FIELD_TEXT } from "./input";

/**
 * The heights next to what is around it: xs in the pivot panel, bar in the toolbars, sm and md beside an
 * `Input` of that height, on a phone 44 px like it.
 */
type Height = "xs" | "bar" | "sm" | "md";

const heights: Record<Height, { select: string; chevron: number }> = {
  xs: { select: "h-7 pr-6 pl-2 text-xs", chevron: 12 },
  bar: { select: "h-8 pr-7 pl-2.5 text-sm", chevron: 14 },
  sm: { select: `h-11 sm:h-8 pr-7 pl-2.5 ${FIELD_TEXT}`, chevron: 14 },
  md: { select: `h-11 sm:h-9 pr-8 pl-2.5 ${FIELD_TEXT}`, chevron: 14 },
};

export type SelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, "size"> & {
  height?: Height;
  /** Classes for the frame around the select (width, alignment); the select fills it. */
  className?: string;
};

/**
 * A native select with a chevron of our own. The browser's arrow sits on the border and looks
 * different in every browser, so it is hidden and drawn here with room to the edge.
 */
export const Select = ({ height = "md", className = "", ...props }: SelectProps) => (
  <span className={`relative inline-flex items-center ${className}`}>
    <select {...props} className={`w-full appearance-none truncate ${FIELD} ${heights[height].select}`} />
    <ChevronDown
      size={heights[height].chevron}
      aria-hidden
      className="pointer-events-none absolute right-2 text-[var(--muted-foreground)]"
    />
  </span>
);
