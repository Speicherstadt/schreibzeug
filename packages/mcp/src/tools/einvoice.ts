import { draftProblems, facturXml, type InvoiceDraft, UNITS, type UnitCode } from "@schreibzeug/einvoice";
import { nodeIdSchema, nodeNameSchema, nodeSchema } from "@schreibzeug/files-api";
import { z } from "zod";
import { failure, json, mapOutcome, withFile } from "../api";
import { asText, presentNode } from "../present";
import { defineTool } from "../tool";

/*
 * An e-invoice as Factur-X XML (CII, EN 16931), from the invoice's data. The amounts are given as a
 * person states them (euros, percent) and kept as integers (millionths, basis points), as
 * packages/einvoice reckons; draftProblems checks what EN 16931 needs before anything is written.
 * The PDF/A-3 with the XML inside needs the engine (phase 4); the XML alone is what XRechnung and
 * many portals take.
 */

const date = z.iso.date().describe("Datum JJJJ-MM-TT");
const party = z.object({
  name: z.string(),
  street: z.string(),
  postcode: z.string(),
  city: z.string(),
  country: z.string().length(2).default("DE").describe("Ländercode, z. B. DE"),
  vatId: z.string().optional().describe("USt-IdNr."),
  email: z.string().optional(),
});
const unitCodes = Object.keys(UNITS) as [UnitCode, ...UnitCode[]];

const micros = (value: number) => Math.round(value * 1e6);
/**
 * Höchstens sechs Nachkommastellen, wie der Entwurf sie hält; mehr wird abgelehnt statt gerundet. Nicht als
 * `multipleOf`: Das stünde im Schema, und ein Client, der es mit Gleitkomma prüft, lehnte 189.99 ab.
 */
const exactNumber = z
  .number()
  .refine((value) => Number(value.toFixed(6)) === value && Number.isSafeInteger(micros(value)), {
    error: "Höchstens sechs Nachkommastellen und höchstens 9 Milliarden.",
  });

export const einvoiceXml = defineTool({
  name: "einvoice_xml",
  title: "E-Rechnung (XML)",
  description: `Schreibt eine E-Rechnung als Factur-X-XML (EN 16931, wie ZUGFeRD und XRechnung sie lesen) aus den Rechnungsdaten und legt sie als .xml-Datei ab. Prüft vorher, was EN 16931 verlangt, und nennt, was fehlt. Beträge in Euro (netto je Einheit), Steuersätze in Prozent, Einheiten: ${unitCodes.map((code) => `${code} (${UNITS[code]})`).join(", ")}.`,
  input: {
    name: nodeNameSchema.describe("Der Dateiname; „.xml“ wird ergänzt"),
    parentId: nodeIdSchema.nullable().default(null).describe("Der Zielordner; leer für „Meine Dateien“"),
    number: z.string().describe("Rechnungsnummer"),
    issueDate: date,
    dueDate: date.optional(),
    serviceFrom: date.optional(),
    serviceTo: date.optional(),
    currency: z.string().length(3).default("EUR"),
    seller: party.extend({
      taxNumber: z.string().optional().describe("Steuernummer, wenn keine USt-IdNr."),
      iban: z.string().optional(),
      bic: z.string().optional(),
    }),
    buyer: party,
    buyerReference: z.string().optional().describe("Leitweg-ID oder Bestellnummer des Käufers"),
    lines: z
      .array(
        z.object({
          description: z.string(),
          quantity: exactNumber.describe("Bis zu sechs Nachkommastellen"),
          unit: z.enum(unitCodes).default("H87"),
          unitPrice: exactNumber.describe("Netto je Einheit in Euro, bis zu sechs Nachkommastellen"),
          taxRate: z.number().min(0).max(100).default(19).describe("Prozent"),
        }),
      )
      .min(1),
    smallBusiness: z.boolean().default(false).describe("Kleinunternehmer nach § 19 UStG: keine Umsatzsteuer"),
    paymentReference: z.string().optional(),
    note: z.string().optional(),
  },
  writes: true,
  run: async ({ api, origin }, { name, parentId, lines, smallBusiness, ...invoice }) => {
    const draft = {
      ...invoice,
      taxMode: smallBusiness ? "small-business" : "regular",
      lines: lines.map((line) => ({
        description: line.description,
        quantity: micros(line.quantity),
        unit: line.unit,
        unitPrice: micros(line.unitPrice),
        taxRate: Math.round(line.taxRate * 100),
      })),
    } satisfies InvoiceDraft;
    const problems = draftProblems(draft);
    if (problems.length > 0)
      return failure(
        `Die Rechnung ist noch nicht vollständig:\n- ${problems.map(({ text }) => text).join("\n- ")}`,
      );
    const fileName = name.toLowerCase().endsWith(".xml") ? name : `${name}.xml`;
    const xml = new TextEncoder().encode(facturXml(draft));
    return mapOutcome(await json(api("/api/files", withFile(fileName, xml, parentId)), nodeSchema), (node) =>
      asText(presentNode(origin, node)),
    );
  },
});
