import type { UnitCode } from "@schreibzeug/einvoice/draft";
import { Plus, Trash2 } from "lucide-react";
import { type FocusEvent, useRef } from "react";
import { m } from "../paraglide/messages";
import { Button, PHONE_WRAPPING } from "../ui/button";
import { Input } from "../ui/input";
import { Select } from "../ui/select";
import { useNotice } from "../ui/use-notice";
import type { LineForm } from "./e-invoice";
import { Amount } from "./e-invoice-parts";
import { useFieldProblems } from "./e-invoice-problems";
import { UNIT_NAMES } from "./e-invoice-words";

/** Eine Auswahlliste rollt Chromium bei Tastaturfokus nicht von selbst ins Bild. */
const showFocused = ({ currentTarget }: FocusEvent<HTMLSelectElement>) => {
  if (currentTarget.matches(":focus-visible"))
    currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
};

/** Was nach dem Entfernen einer Position angesagt wird: Die nächste rückt nach und heißt danach genauso. */
const removedText = (number: number, left: number): string => {
  if (left === 0) return m.e_invoice_lines_removed_last({ number });
  return left === 1
    ? m.e_invoice_lines_removed_one({ number })
    : m.e_invoice_lines_removed_other({ number, left });
};

type LinesProps = {
  lines: LineForm[];
  /** The net amount of each line, formatted. */
  totals: string[];
  showRate: boolean;
  onChange: (lines: LineForm[]) => void;
  onAdd: () => void;
};

/** The invoice's lines: description, quantity and unit, net unit price, VAT rate, net total. */
export const LinesTable = ({ lines, totals, showRate, onChange, onAdd }: LinesProps) => {
  const problemsOf = useFieldProblems();
  const update = (index: number, patch: Partial<LineForm>) =>
    onChange(lines.map((line, at) => (at === index ? { ...line, ...patch } : line)));
  const addButton = useRef<HTMLButtonElement>(null);
  const [removed, notifyRemoved] = useNotice();
  const add = () => {
    // Sonst bliebe dieselbe Meldung nach dem nächsten Entfernen stumm.
    notifyRemoved(null);
    onAdd();
  };
  const remove = (index: number) => {
    // Sonst rückt die nächste Position an diese Stelle und behält den Fokus; nach der letzten kommt keine.
    if (index === lines.length - 1) addButton.current?.focus();
    onChange(lines.filter((_, at) => at !== index));
    notifyRemoved(removedText(index + 1, lines.length - 1));
  };
  const cell = "px-1 py-1 align-top";

  return (
    <div className="relative flex flex-col gap-2">
      <p role="status" data-testid="removed-line" className="sr-only">
        {removed}
      </p>
      {/* Auf dem Handy breiter als der Dialog: Dann rollt nur die Tabelle, nicht das ganze Formular. */}
      <div className="scroll-px-1 overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead className="text-left text-[var(--muted-foreground)]">
            <tr>
              <th className={`${cell} w-[36%] font-normal`}>{m.e_invoice_lines_description()}</th>
              <th className={`${cell} font-normal`}>{m.e_invoice_lines_quantity()}</th>
              <th className={`${cell} font-normal`}>{m.e_invoice_lines_unit()}</th>
              <th className={`${cell} font-normal`}>{m.e_invoice_lines_unit_price_net()}</th>
              {showRate && <th className={`${cell} font-normal`}>{m.e_invoice_lines_vat_percent()}</th>}
              <th className={`${cell} whitespace-nowrap text-right font-normal`}>
                {m.e_invoice_lines_total_net()}
              </th>
              <th className={cell} />
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => {
              const position = { number: index + 1 };
              return (
                // Lines have no identity of their own; their place is it.
                // biome-ignore lint/suspicious/noArrayIndexKey: see above
                <tr key={index}>
                  <td className={cell}>
                    <Input
                      aria-label={m.e_invoice_lines_description_of(position)}
                      height="sm"
                      className="w-full min-w-36"
                      value={line.description}
                      onChange={(event) => update(index, { description: event.target.value })}
                      {...problemsOf(`lines.${index}.description`)}
                    />
                  </td>
                  <td className={cell}>
                    <Input
                      aria-label={m.e_invoice_lines_quantity_of(position)}
                      height="sm"
                      className="w-full min-w-14 text-right"
                      inputMode="decimal"
                      value={line.quantity}
                      onChange={(event) => update(index, { quantity: event.target.value })}
                      {...problemsOf(`lines.${index}.quantity`)}
                    />
                  </td>
                  <td className={cell}>
                    <Select
                      height="sm"
                      aria-label={m.e_invoice_lines_unit_of(position)}
                      className="w-28"
                      onFocus={showFocused}
                      value={line.unit}
                      onChange={(event) => update(index, { unit: event.target.value as UnitCode })}
                    >
                      {Object.entries(UNIT_NAMES).map(([code, name]) => (
                        <option key={code} value={code}>
                          {name()}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td className={cell}>
                    <Input
                      aria-label={m.e_invoice_lines_unit_price_of(position)}
                      height="sm"
                      className="w-full min-w-24 text-right"
                      inputMode="decimal"
                      value={line.unitPrice}
                      onChange={(event) => update(index, { unitPrice: event.target.value })}
                      {...problemsOf(`lines.${index}.unitPrice`)}
                    />
                  </td>
                  {showRate && (
                    <td className={cell}>
                      <Input
                        aria-label={m.e_invoice_lines_vat_of(position)}
                        height="sm"
                        className="w-full min-w-14 text-right"
                        inputMode="decimal"
                        value={line.taxRate}
                        onChange={(event) => update(index, { taxRate: event.target.value })}
                        {...problemsOf(`lines.${index}.taxRate`)}
                      />
                    </td>
                  )}
                  <td className={`${cell} pt-2 text-right tabular-nums`}>
                    <Amount text={totals[index] ?? ""} />
                  </td>
                  <td className={cell}>
                    <Button
                      variant="ghost"
                      aria-label={m.e_invoice_lines_remove(position)}
                      onClick={() => remove(index)}
                    >
                      <Trash2 size={14} />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div>
        <Button ref={addButton} variant="ghost" className={PHONE_WRAPPING} onClick={add}>
          <Plus size={14} />
          {m.e_invoice_lines_add()}
        </Button>
      </div>
    </div>
  );
};
