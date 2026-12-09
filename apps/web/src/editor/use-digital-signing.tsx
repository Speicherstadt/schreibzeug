import type { PdfEditor } from "@schreibzeug/editor-core";
import { useEffect, useState } from "react";
import { m } from "../paraglide/messages";
import { DigitalSignatureDialog, loadPdfSign, type SigningRequest } from "./digital-signature";

/**
 * Whether the PDF was changed since this version was opened, saved or not: once saved, the bytes
 * as opened are no longer what is stored.
 */
const useChangedSinceOpen = (bytes: Uint8Array, modified: boolean): boolean => {
  const [changed, setChanged] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new version starts unchanged
  useEffect(() => setChanged(false), [bytes]);
  useEffect(() => {
    if (modified) setChanged(true);
  }, [modified]);
  return changed || modified;
};

type UseDigitalSigning = {
  editor: PdfEditor | null;
  /** The PDF as opened. */
  bytes: Uint8Array;
  /** The PDF has changes that are not saved yet. */
  modified: boolean;
  readOnly: boolean;
  /** Stores the PDF as the newest version and opens it (the edit page). */
  onReplace: ((bytes: Uint8Array) => Promise<void>) | undefined;
};

/** "Digital signieren …": the dialog and what it does, signing with the person's certificate. */
export const useDigitalSigning = ({ editor, bytes, modified, readOnly, onReplace }: UseDigitalSigning) => {
  const [open, setOpen] = useState(false);
  const changedSinceOpen = useChangedSinceOpen(bytes, modified);

  /**
   * Signs what is saved now, stores it as the newest version and opens that. A signed PDF is
   * signed as opened: saving it through the engine would write it anew and break its signatures,
   * while signPdf appends the next one as an incremental update.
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
      if (!signed.ok) return signed.error;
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
