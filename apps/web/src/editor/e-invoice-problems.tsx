import type { DraftField, DraftProblem } from "@schreibzeug/einvoice/draft";
import { createContext, useContext } from "react";
import { sayProblem } from "./e-invoice-words";

/** Die Meldungen zum Entwurf und der Anfang ihrer Ids; leer, solange noch niemand erstellen wollte. */
type Shown = { id: string; problems: DraftProblem[] };

const Problems = createContext<Shown>({ id: "", problems: [] });

export const ProblemsProvider = Problems.Provider;

/** Ein Teil des Formulars; seine Meldungen stehen unter seinen Feldern. */
type Group = "invoice" | "seller" | "buyer" | "lines";

const groupOf = ({ fields: [field] }: DraftProblem): Group | null => {
  if (!field) return null;
  const [start] = field.split(".");
  return start === "seller" || start === "buyer" || start === "lines" ? start : "invoice";
};

/** Markiert ein Feld als ungültig und verbindet es mit seinen Meldungen, für einen Screenreader. */
export const useFieldProblems = () => {
  const { id, problems } = useContext(Problems);
  return (field: DraftField | undefined) => {
    const ids = problems.flatMap(({ fields }, at) =>
      field && fields.includes(field) ? [`${id}-${at}`] : [],
    );
    return ids.length > 0 ? { "aria-invalid": true, "aria-describedby": ids.join(" ") } : {};
  };
};

/** Die Meldungen zu einem Teil des Formulars, oder mit `null` die zu keinem Feld. */
export const ProblemList = ({ of }: { of: Group | null }) => {
  const { id, problems } = useContext(Problems);
  const listed = problems.flatMap((problem, at) => (groupOf(problem) === of ? [{ ...problem, at }] : []));
  if (listed.length === 0) return null;
  return (
    <ul className="m-0 flex flex-col gap-0.5 p-0 text-sm text-[var(--danger)]">
      {listed.map(({ at, ...problem }) => (
        // Nicht der Platz: Er verschiebt sich, sobald eine andere Meldung wegfällt, und die Alert-Region läse neu vor.
        <li key={problem.text} id={`${id}-${at}`}>
          {sayProblem(problem)}
        </li>
      ))}
    </ul>
  );
};
