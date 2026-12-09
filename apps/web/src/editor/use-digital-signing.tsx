import type { PdfEditor } from "@schreibzeug/editor-core";
import { useEffect, useState } from "react";
import { m } from "../paraglide/messages";
import { DigitalSignatureDialog, loadPdfSign, type SigningRequest } from "./digital-signature";

/**
 * Ob das PDF geändert wurde, seit diese Version geöffnet ist, gespeichert oder nicht: Nach dem
 * Speichern sind die geöffneten Bytes nicht mehr, was gespeichert ist.
 */
const useChangedSinceOpen = (bytes: Uint8Array, modified: boolean): boolean => {
  const [changed, setChanged] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: eine neue Version beginnt unverändert
  useEffect(() => setChanged(false), [bytes]);
  useEffect(() => {
    if (modified) setChanged(true);
  }, [modified]);
  return changed || modified;
};

type UseDigitalSigning = {
  editor: PdfEditor | null;
  /** Das PDF, wie es geöffnet wurde. */
  bytes: Uint8Array;
  /** Das PDF hat Änderungen, die noch nicht gespeichert sind. */
  modified: boolean;
  readOnly: boolean;
  /** Speichert das PDF als neueste Version und öffnet sie (die Bearbeiten-Seite). */
  onReplace: ((bytes: Uint8Array) => Promise<void>) | undefined;
};

/** „Digital signieren …“: der Dialog und was er tut, signieren mit dem Zertifikat der Person. */
export const useDigitalSigning = ({ editor, bytes, modified, readOnly, onReplace }: UseDigitalSigning) => {
  const [open, setOpen] = useState(false);
  const changedSinceOpen = useChangedSinceOpen(bytes, modified);

  /**
   * Signiert den gespeicherten Stand, speichert ihn als neueste Version und öffnet die. Ein
   * signiertes PDF wird signiert, wie es geöffnet wurde: Über die Engine gespeichert, wäre es neu
   * geschrieben und seine Signaturen ungültig; signPdf hängt die nächste als inkrementelles Update an.
   */
  const sign = async (request: SigningRequest): Promise<string | null> => {
    if (!editor || !onReplace) return m.use_digital_signing_unavailable();
    const { checkSignatures, readIdentity, signPdf } = await loadPdfSign();
    const alreadySigned = checkSignatures(bytes).length > 0;
    if (alreadySigned && changedSinceOpen) return m.use_digital_signing_signed_changed();
    const identity = await readIdentity(request.certificate, request.password);
    if (!identity.ok) return identity.error;
    try {
      const pdf = alreadySigned ? bytes : (await editor.save()).bytes;
      const signed = await signPdf(pdf, identity.value, {
        date: new Date(),
        ...(request.reason ? { reason: request.reason } : {}),
        ...(request.location ? { location: request.location } : {}),
      });
      if (!signed.ok) return signed.code === "linearized" ? m.use_digital_signing_linearized() : signed.error;
      await onReplace(signed.value);
      return null;
    } catch (error) {
      return m.use_digital_signing_save_failed({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  return {
    start: onReplace && !readOnly ? () => setOpen(true) : null,
    dialog: <DigitalSignatureDialog open={open} onClose={() => setOpen(false)} onSign={sign} />,
  };
};
