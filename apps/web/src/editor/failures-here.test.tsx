import type { MailMergeCommands, PageCommands, PdfEditor } from "@schreibzeug/editor-core";
import type { InvoiceDraft } from "@schreibzeug/einvoice/draft";
import { makeP12 } from "@schreibzeug/pdf-sign/testing";
import { PDFDocument } from "pdf-lib";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { overwriteGetLocale } from "../paraglide/runtime";
import { DigitalSignatureDialog } from "./digital-signature";
import { SignatureDialog } from "./signature-dialog";
import { useDigitalSigning } from "./use-digital-signing";
import { useEInvoice } from "./use-e-invoice";
import { useMailMerge } from "./use-mail-merge";
import { useOcr } from "./use-ocr";
import { usePageFiles } from "./use-page-files";
import { usePdf } from "./use-pdf";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Scheitert die Engine, sagt jeder Ablauf das, statt den Server zu nennen oder ihren Text zu zeigen (#462). */

const SAYS = "Im Editor ist ein Fehler aufgetreten. Versuche es noch einmal.";
const broken = () => {
  throw new Error("The engine failed.");
};
const failing = async () => broken();

const host = document.createElement("div");
let root: Root;
const notify = vi.fn<(message: string) => void>();
const logged = vi.spyOn(console, "error");

const Probe = ({ use }: { use: () => void }) => {
  use();
  return null;
};
const Append = () =>
  usePageFiles({ pages: null, name: "a.pdf", onCreateFile: async () => "x", notify }).input;
/** Was ein Hook zurückgibt, zuletzt gerendert. */
const render = async <T,>(use: () => T): Promise<{ now: T }> => {
  const result = {} as { now: T };
  const keep = () => {
    result.now = use();
  };
  await act(async () => root.render(<Probe key={use.toString()} use={keep} />));
  return result;
};
/** Ruft auf, was der Dialog des Hooks aufriefe. */
const ask = async (dialog: ReactElement, name: string, ...input: unknown[]): Promise<unknown> => {
  const props = dialog.props as Record<string, (...given: unknown[]) => Promise<unknown>>;
  return act(async () => props[name]?.(...input));
};

beforeEach(() => {
  notify.mockReset();
  logged.mockReset().mockImplementation(() => {});
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
  overwriteGetLocale(() => "de");
});

it("a PDF", async () => {
  const pdf = await render(() => usePdf({ exportPdf: failing }, "Brief.docx", notify));
  await act(async () => pdf.now?.download?.());
  expect(notify).toHaveBeenLastCalledWith(`Das PDF konnte nicht erstellt werden: ${SAYS}`);
  expect(logged).toHaveBeenCalledWith(new Error("The engine failed."));
});

it("a mail merge", async () => {
  const mailMerge = {
    endPreview: () => {},
    setRecipients: () => {},
    fieldsInDocument: () => [],
    mergedDocx: failing,
  } as unknown as MailMergeCommands;
  const merge = await render(() =>
    useMailMerge({ mailMerge, name: "Brief.docx", onCreateFile: async () => "x", notify }),
  );
  await act(async () => merge.now.choose({ source: "a.csv", rows: [["Name"], ["Anna"]] }));
  await act(async () => merge.now.menu.onCreate());
  expect(notify).toHaveBeenLastCalledWith(`Der Serienbrief konnte nicht erstellt werden: ${SAYS}`);
});

it.each([
  [[0], "Seite 1 konnte"],
  [[0, 1], "Seiten 1–2 konnten"],
])("pages %j as a PDF of their own", async (selected, whatCould) => {
  const pages = { selected: () => selected, extract: broken } as unknown as PageCommands;
  const files = await render(() =>
    usePageFiles({ pages, name: "a.pdf", onCreateFile: async () => "x", notify }),
  );
  await act(async () => files.now.extract?.());
  expect(notify).toHaveBeenLastCalledWith(`${whatCould} nicht gespeichert werden: ${SAYS}`);
});

it("an e-invoice, when it is read and when it is made", async () => {
  const invoice = await render(() =>
    useEInvoice({ save: failing, exportPdf: failing }, "Rechnung.docx", notify),
  );
  await act(async () => invoice.now.item.onSelect?.());
  await vi.waitFor(() =>
    expect(notify).toHaveBeenLastCalledWith(`Die Rechnung ließ sich nicht lesen: ${SAYS}`),
  );
  expect(await ask(invoice.now.dialog, "onCreate", {}, {}, false)).toBe(
    `Die E-Rechnung konnte nicht erstellt werden: ${SAYS}`,
  );
});

it("an e-invoice whose PDF is no PDF/A, in the interface's language", async () => {
  const plain = await PDFDocument.create();
  plain.addPage();
  const bytes = await plain.save();
  const invoice = await render(() =>
    useEInvoice({ save: failing, exportPdf: async () => bytes }, "Rechnung.docx", notify),
  );
  const party = { name: "Anna", street: "Weg 1", postcode: "12345", city: "Ort", country: "DE" };
  const line = { description: "x", quantity: 1e6, unit: "H87" as const, unitPrice: 1e6, taxRate: 1900 };
  const draft: InvoiceDraft = {
    number: "1",
    issueDate: "2026-10-01",
    dueDate: "2026-10-15",
    currency: "EUR",
    seller: { ...party, vatId: "DE123456789" },
    buyer: party,
    lines: [line],
    taxMode: "regular",
  };
  for (const [locale, says] of [
    ["de", "Die E-Rechnung konnte nicht erstellt werden: Das erzeugte PDF ist kein PDF/A-2 oder PDF/A-3."],
    ["en", "The e-invoice could not be created: the exported PDF is not PDF/A-2 or PDF/A-3."],
  ] as const) {
    overwriteGetLocale(() => locale);
    expect(await ask(invoice.now.dialog, "onCreate", draft, {}, false)).toBe(says);
  }
});

it("text recognition and a digital signature", async () => {
  const empty = await PDFDocument.create();
  empty.addPage();
  const bytes = await empty.save();
  const editor = { save: failing } as unknown as PdfEditor;
  const shared = { editor, bytes, readOnly: false, onReplace: async () => {} };
  const ocr = await render(() => useOcr({ ...shared, signed: false }));
  expect(await ask(ocr.now.dialog, "onRun", () => {})).toBe(`Der Text konnte nicht erkannt werden: ${SAYS}`);
  const signing = await render(() => useDigitalSigning(shared));
  const request = {
    certificate: new Uint8Array(makeP12("Anna", "geheim")),
    password: "geheim",
    reason: "",
    location: "",
  };
  expect(await ask(signing.now.dialog, "onSign", request)).toBe(
    `Das PDF konnte nicht signiert werden: ${SAYS}`,
  );
});

it("a drawn signature", async () => {
  localStorage.setItem("schreibzeug:signature", JSON.stringify([[{ x: 1, y: 1 }]]));
  await act(async () => root.render(<SignatureDialog open onClose={() => {}} onInsert={broken} />));
  const last = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Letzte Unterschrift",
  );
  await act(async () => last?.click());
  expect(last).toBeDefined();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    `Die Unterschrift konnte nicht eingefügt werden: ${SAYS}`,
  );
});

it("names the file from the computer that is gone", async () => {
  const gone = new File(["x"], "anna.pdf");
  gone.arrayBuffer = () => Promise.reject(new DOMException("gone", "NotFoundError"));
  const says =
    "„anna.pdf“: Die Datei ließ sich nicht öffnen. Vielleicht wurde sie verschoben oder gelöscht. Wähle sie noch einmal aus.";
  const choose = (input: Element | null) =>
    act(async () => {
      Object.defineProperty(input, "files", { value: [gone] });
      input?.dispatchEvent(new Event("change", { bubbles: true }));
    });

  await act(async () => root.render(<Append />));
  await choose(document.querySelector('input[type="file"]'));
  expect(notify).toHaveBeenLastCalledWith(says);

  const onSign = vi.fn(async () => null);
  await act(async () => root.render(<DigitalSignatureDialog open onClose={() => {}} onSign={onSign} />));
  await choose(document.querySelector('input[type="file"]'));
  await act(async () =>
    document.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(says);
  expect(onSign).not.toHaveBeenCalled();
});
