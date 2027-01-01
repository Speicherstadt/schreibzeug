import type { PdfEditor } from "@schreibzeug/editor-core";
import { useEffect, useState } from "react";
import { messageOf } from "../api/client";
import { sayRefusal } from "../api/errors";
import { m } from "../paraglide/messages";
import { DigitalSignatureDialog, loadPdfSign, type SigningRequest } from "./digital-signature";
import { inEditor } from "./in-editor";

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

type SignedHere = { ok: true; value: Uint8Array } | { ok: false; problem: string };

/** „Digital signieren …“: der Dialog und was er tut, signieren mit dem Zertifikat der Person. */
export const useDigitalSigning = ({ editor, bytes, modified, readOnly, onReplace }: UseDigitalSigning) => {
  const [open, setOpen] = useState(false);
  const changedSinceOpen = useChangedSinceOpen(bytes, modified);

  /**
   * Signiert den gespeicherten Stand. Ein signiertes PDF wird signiert, wie es geöffnet wurde: Die Engine
   * hängte ihre Änderungen an, und die Signaturen deckten die nicht ab; signPdf hängt die nächste als
   * inkrementelles Update an.
   */
  const signHere = async (pdfEditor: PdfEditor, request: SigningRequest): Promise<SignedHere> => {
    const { checkSignatures, readIdentity, signPdf } = await loadPdfSign();
    const alreadySigned = checkSignatures(bytes).length > 0;
    if (alreadySigned && changedSinceOpen)
      return { ok: false, problem: m.use_digital_signing_signed_changed() };
    const identity = await readIdentity(request.certificate, request.password);
    if (!identity.ok) return { ok: false, problem: sayRefusal(identity) };
    const pdf = alreadySigned ? bytes : (await pdfEditor.save()).bytes;
    const signed = await signPdf(pdf, identity.value, {
      date: new Date(),
      ...(request.reason ? { reason: request.reason } : {}),
      ...(request.location ? { location: request.location } : {}),
    });
    return signed.ok ? signed : { ok: false, problem: sayRefusal(signed) };
  };

  /** Speichert das signierte PDF als neueste Version und öffnet sie. */
  const sign = async (request: SigningRequest): Promise<string | null> => {
    if (!editor || !onReplace) return m.use_digital_signing_unavailable();
    const signed = await inEditor(() => signHere(editor, request)).catch((error: unknown) => ({
      ok: false as const,
      problem: m.use_digital_signing_failed({ error: messageOf(error) }),
    }));
    if (!signed.ok) return signed.problem;
    try {
      await onReplace(signed.value);
      return null;
    } catch (error) {
      return m.use_digital_signing_save_failed({ error: messageOf(error) });
    }
  };

  return {
    start: onReplace && !readOnly ? () => setOpen(true) : null,
    dialog: <DigitalSignatureDialog open={open} onClose={() => setOpen(false)} onSign={sign} />,
  };
};
