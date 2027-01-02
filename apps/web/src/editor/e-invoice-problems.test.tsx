import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { overwriteGetLocale } from "../paraglide/runtime";
import { EInvoiceDialog, type EInvoiceStart } from "./e-invoice-dialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const party = { name: "", street: "", postcode: "", city: "", country: "DE", vatId: "", email: "" };
const start: EInvoiceStart = {
  form: {
    number: "",
    issueDate: "2026-10-01",
    dueDate: "2026-10-15",
    serviceFrom: "",
    serviceTo: "",
    taxMode: "regular",
    seller: { ...party, taxNumber: "", iban: "", bic: "" },
    buyer: party,
    buyerReference: "",
    lines: [],
  } as EInvoiceStart["form"],
  statedTotal: undefined,
};

const host = document.createElement("div");
let root: Root;
beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  overwriteGetLocale(() => "de");
});

/** Tippt in ein Feld, wie React es von einer Eingabe erfährt. */
const type = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

it.each([
  ["de", "E-Rechnung erstellen", "Die Rechnung hat keine Positionen."],
  ["en", "Create e-invoice", "The invoice has no items."],
] as const)(
  "says once that there are no items (%s), not again when another field is corrected",
  async (locale, button, message) => {
    overwriteGetLocale(() => locale);
    await act(async () =>
      root.render(<EInvoiceDialog start={start} onClose={() => {}} onCreate={async () => null} />),
    );
    const create = [...document.querySelectorAll("button")].find(({ textContent }) => textContent === button);
    await act(async () => create?.click());
    const said = () => document.querySelector('[role="alert"] li');
    const first = said();
    expect(first?.textContent).toBe(message);

    // Die Nummer stimmt jetzt; ein neues Element in der Alert-Region läse ein Screenreader noch einmal vor.
    const number = document.querySelector<HTMLInputElement>('input[aria-invalid="true"]');
    if (!number) throw new Error("no wrong field");
    await type(number, "2026-1");
    expect(number.getAttribute("aria-invalid")).toBeNull();
    expect(said()?.textContent).toBe(message);
    expect(said()).toBe(first);
  },
);
