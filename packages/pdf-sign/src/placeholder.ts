import {
  PDFArray,
  type PDFCatalog,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFPage,
  PDFRef,
  PDFString,
} from "pdf-lib";
import { refuse } from "./refusal";
import { appendUpdate, openForUpdate } from "./update";

/**
 * Platz für eine Signatur: ein Signaturfeld, dessen Wert ein Signaturwörterbuch mit einem /Contents
 * aus Nullen und einer /ByteRange aus Platzhaltern ist, so wie PDF-Signaturen gehen (ISO 32000-1
 * 12.8.1). Das Feld kommt als inkrementelles Update hinzu (update.ts), eine frühere Signatur behält
 * ihre Bytes; beim Signieren werden nur diese beiden Werte ausgefüllt, davor und danach ändert sich
 * nichts.
 */

/** Bytes kept for the CMS signature: room for a usual certificate with its chain, and for a timestamp with its own. */
export const SIGNATURE_BYTES = 16_384;

/** What the /ByteRange holds until the file is signed; the same length as the numbers after. */
export const BYTE_RANGE_PLACEHOLDER = "**********";

export type SignatureInfo = {
  /** Who signs, as the certificate names them. */
  name: string;
  reason?: string;
  location?: string;
  date: Date;
};

/** "Signatur1", "Signatur2", …: a name no other field of the form has. */
const fieldName = (form: PDFDict | undefined) =>
  `Signatur${(form?.lookupMaybe(PDFName.of("Fields"), PDFArray)?.size() ?? 0) + 1}`;

/**
 * Hängt die Anmerkung an /Annots der Seite, als eigenes, direktes Array aus den alten Einträgen und
 * ihr. Ein indirektes Array kann auch eine andere Seite nennen (7.3.10); es zu ändern, zeigte die
 * Anmerkung dort ebenso, an einer Stelle, für die niemand ein Feld gesehen hat.
 */
export const addToAnnots = (page: PDFPage, annotation: PDFRef): void => {
  const old = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [];
  page.node.set(PDFName.of("Annots"), page.doc.context.obj([...old, annotation]));
};

/** Die Referenz hinter dem Eintrag, falls er eine ist: das Objekt, das nach einer Änderung neu geschrieben wird. */
export const indirect = (dict: PDFDict, key: string): PDFRef[] => {
  const value = dict.get(PDFName.of(key));
  return value instanceof PDFRef ? [value] : [];
};

/**
 * Die DocMDP-Berechtigung einer Zertifizierung (ISO 32000-1 12.8.2.2, Tabelle 254): /Perms /DocMDP
 * zeigt auf die Signatur, deren /Reference die Transformation DocMDP mit /P trägt; ohne /P gilt 2.
 * Null, wenn das PDF nicht zertifiziert ist.
 */
export const docMdpPermission = (catalog: PDFCatalog): number | null => {
  const signature = catalog
    .lookupMaybe(PDFName.of("Perms"), PDFDict)
    ?.lookupMaybe(PDFName.of("DocMDP"), PDFDict);
  const references = signature?.lookupMaybe(PDFName.of("Reference"), PDFArray)?.asArray() ?? [];
  for (const entry of references) {
    const reference = signature?.context.lookupMaybe(entry, PDFDict);
    if (reference?.get(PDFName.of("TransformMethod")) !== PDFName.of("DocMDP")) continue;
    const params = reference.lookupMaybe(PDFName.of("TransformParams"), PDFDict);
    return params?.lookupMaybe(PDFName.of("P"), PDFNumber)?.asNumber() ?? 2;
  }
  return null;
};

/**
 * Das PDF mit einem leeren, unsichtbaren Signaturfeld auf der ersten Seite, als inkrementelles
 * Update angehängt; `complete` füllt die Signatur in das Wörterbuch ab `signatureAt` ein, bevor
 * `appendUpdate` das Ergebnis prüft. Ein zertifiziertes PDF mit DocMDP P 1 erlaubt keine Änderung,
 * auch keine Signatur; P 2 und 3 erlauben Signieren.
 */
export const addSignaturePlaceholder = async (
  pdf: Uint8Array,
  info: SignatureInfo,
  complete?: (prepared: Uint8Array, signatureAt: number) => Promise<Uint8Array>,
): Promise<Uint8Array> => {
  const opened = await openForUpdate(pdf);
  const { context, catalog } = opened.doc;
  if (docMdpPermission(catalog) === 1) {
    refuse(
      "Das PDF ist so zertifiziert, dass es nicht mehr geändert werden darf; eine weitere Signatur würde die Zertifizierung ungültig machen.",
      "certified_no_change",
    );
  }
  const placeholder = PDFName.of(BYTE_RANGE_PLACEHOLDER);

  const signature = context.obj({
    Type: "Sig",
    Filter: "Adobe.PPKLite",
    // PAdES (ETSI EN 319 142-1 V1.2.1, 6.3 l): eine CAdES-Signatur (cms.ts), die Zeit in /M (g).
    SubFilter: "ETSI.CAdES.detached",
    ByteRange: [PDFNumber.of(0), placeholder, placeholder, placeholder],
    Contents: PDFHexString.of("0".repeat(SIGNATURE_BYTES * 2)),
    // Text strings in UTF-16BE (ISO 32000-1 7.9.2.2), as hex: any name or reason, no escaping.
    // PDFString.of writes its value between parentheses as it is, so ")" or "\" broke the
    // dictionary, and a character beyond Latin-1 lost its high byte.
    Name: PDFHexString.fromText(info.name),
    M: PDFString.fromDate(info.date),
    ...(info.reason ? { Reason: PDFHexString.fromText(info.reason) } : {}),
    ...(info.location ? { Location: PDFHexString.fromText(info.location) } : {}),
  });
  const signatureRef = context.register(signature);

  const page = opened.doc.getPage(0);
  let form = catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
  const widget = context.obj({
    Type: "Annot",
    Subtype: "Widget",
    FT: "Sig",
    // Invisible: readers list it in their signature panel. Print and Locked (ISO 32000-1 12.5.3).
    Rect: [0, 0, 0, 0],
    F: 132,
    T: PDFString.of(fieldName(form)),
    V: signatureRef,
    P: page.ref,
  });
  const widgetRef = context.register(widget);

  addToAnnots(page, widgetRef);

  if (!form) {
    form = context.obj({ Fields: [] });
    catalog.set(PDFName.of("AcroForm"), context.register(form));
  }
  const fields = form.lookupMaybe(PDFName.of("Fields"), PDFArray);
  if (fields) fields.push(widgetRef);
  else form.set(PDFName.of("Fields"), context.obj([widgetRef]));
  // SignaturesExist and AppendOnly: readers keep later changes as incremental updates.
  form.set(PDFName.of("SigFlags"), PDFNumber.of(3));

  // Was sich geändert hat: die neuen Objekte, die Seite (oder ihr Array /Annots), das Formular (oder
  // der Katalog, der es hält) und sein Array /Fields. Ein unverändertes Objekt noch einmal zu
  // schreiben schadet nicht. Jedes Objekt wird als Klartext geschrieben, damit sich das
  // Signaturwörterbuch ausfüllen lässt.
  const root = context.trailerInfo.Root;
  const changed = [
    signatureRef,
    widgetRef,
    page.ref,
    ...(root instanceof PDFRef ? [root] : []),
    ...indirect(catalog, "AcroForm"),
    ...indirect(form, "Fields"),
  ];
  return appendUpdate(
    pdf,
    opened,
    changed,
    complete && ((updated, offsetOf) => complete(updated, offsetOf(signatureRef))),
  );
};
