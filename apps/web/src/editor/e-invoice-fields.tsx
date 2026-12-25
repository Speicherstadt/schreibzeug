import type { DraftField } from "@schreibzeug/einvoice/draft";
import type { ReactNode } from "react";
import { Input } from "../ui/input";
import { useFieldProblems } from "./e-invoice-problems";

/** A labelled input; the label names it for assistive technology and the tests. */
export const Field = ({
  label,
  value,
  onChange,
  type = "text",
  className = "",
  placeholder,
  field,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "date" | "email";
  className?: string;
  placeholder?: string;
  /** Welches Feld des Entwurfs es ist, wenn eine Prüfung es beanstanden kann. */
  field?: DraftField;
}) => {
  const problemsOf = useFieldProblems();
  return (
    <label className={`flex min-w-0 flex-col gap-1 text-xs ${className}`}>
      <span className="text-[var(--muted-foreground)]">{label}</span>
      <Input
        height="sm"
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        {...problemsOf(field)}
      />
    </label>
  );
};

/** A group of fields with its heading, a fieldset so its fields are found by the group's name. */
export const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
    <legend className="mb-1 p-0 text-sm font-medium">{title}</legend>
    {children}
  </fieldset>
);
