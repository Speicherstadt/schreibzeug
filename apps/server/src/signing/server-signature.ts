import { type SigningIdentity, signPdf, type Timestamp } from "@schreibzeug/pdf-sign";
import { fail, failWith, ok, type Result } from "../result";

/**
 * Die Signatur des Servers nach jeder Unterschrift einer Person (#81, Schritt 3): als inkrementelles
 * Update, frühere bleiben gültig. Ändert jemand danach signierte Bytes, ist sie ungültig (#106); hängt
 * jemand etwas an, bleibt sie gültig, deckt aber nicht mehr die ganze Datei ab, und Leser zeigen das.
 *
 * Kann der Server nicht signieren, gibt es kein PDF, sondern einen Grund: Die Unterschrift ist dann
 * nicht festgehalten, die Person sieht das und kann es mit demselben Link noch einmal versuchen. Ein
 * PDF ohne Signatur oder ohne den Zeitstempel, den der Betrieb eingerichtet hat, geht nicht hinaus.
 */
export type ServerSignature = {
  sign: (pdf: Uint8Array, details: { reason: string; date: Date }) => Promise<Result<Uint8Array>>;
  /**
   * Ob sich dieses PDF jetzt signieren ließe, bevor ein Vorgang beginnt. Ohne Zeitstempel, denn manche
   * Dienste rechnen jeden ab.
   */
  rehearse: (pdf: Uint8Array, date: Date) => Promise<Result<null>>;
};

type ServerSignatureDeps = {
  identity: SigningIdentity;
  /** SCHREIBZEUG_TSA_URL; ohne ihn gibt es keinen Zeitstempel. */
  timestamp?: Timestamp | undefined;
  log: (message: string) => void;
};

/** Ob das Zertifikat zu dieser Zeit gilt (RFC 5280, 4.1.2.5: beide Grenzen eingeschlossen). */
export const isValidAt = ({ certificate }: SigningIdentity, date: Date): boolean =>
  certificate.validity.notBefore <= date && date <= certificate.validity.notAfter;

/** Für das Protokoll: welches Zertifikat, und von wann bis wann es gilt. */
export const describeIdentity = ({ name, certificate: { validity } }: SigningIdentity): string =>
  `“${name}”, valid from ${validity.notBefore.toISOString()} to ${validity.notAfter.toISOString()}`;

export const createServerSignature = ({ identity, timestamp, log }: ServerSignatureDeps): ServerSignature => {
  const signWith = async (
    pdf: Uint8Array,
    details: Parameters<typeof signPdf>[2],
  ): Promise<Result<Uint8Array>> => {
    if (!isValidAt(identity, details.date)) {
      log(`[signing] Not signed, the certificate is not valid now: ${describeIdentity(identity)}`);
      return fail("internal", "signing_certificate_expired");
    }
    const signed = await signPdf(pdf, identity, details);
    if (signed.ok) return signed;
    const noTimestamp = signed.code === "no_timestamp";
    // Warum der Dienst keinen Zeitstempel gab, steht schon im Protokoll (timestamp.ts).
    if (!noTimestamp || signed.detail)
      log(`[signing] Not signed: ${[signed.code, signed.detail].filter(Boolean).join(", ")}`);
    return failWith(noTimestamp ? "upstream_failed" : "invalid", {
      message: signed.error,
      code: signed.code,
    });
  };
  return {
    sign: (pdf, details) => signWith(pdf, { ...details, timestamp }),
    rehearse: async (pdf, date) => {
      const signed = await signWith(pdf, { date });
      return signed.ok ? ok(null) : signed;
    },
  };
};
