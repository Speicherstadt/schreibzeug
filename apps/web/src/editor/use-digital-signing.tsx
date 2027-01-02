import type { PdfEditor } from "@schreibzeug/editor-core";
import { useRef, useState } from "react";
import { isApiFailure, messageOf } from "../api/client";
import { sayRefusal } from "../api/errors";
import { m } from "../paraglide/messages";
import { DigitalSignatureDialog, loadPdfSign, type SigningRequest } from "./digital-signature";
import { inEditor } from "./in-editor";

type UseDigitalSigning = {
  editor: PdfEditor | null;
  /** Das PDF, wie es geöffnet wurde. */
  bytes: Uint8Array;
  /** Das PDF ist gegenüber `bytes` geändert, von wem auch immer, gespeichert oder nicht. */
  modified: boolean;
  readOnly: boolean;
  /** Speichert das PDF als neueste Version und öffnet sie (die Bearbeiten-Seite). */
  onReplace: ((bytes: Uint8Array, over?: string) => Promise<void>) | undefined;
};

/** `over`: der Hash des signierten PDFs, über das allein die neue Version gespeichert werden darf; fehlt ohne Signatur. */
type SignedHere = { ok: true; value: Uint8Array; over: string | undefined } | { ok: false; problem: string };

/** „Digital signieren …“: der Dialog und was er tut, signieren mit dem Zertifikat der Person. */
export const useDigitalSigning = ({ editor, bytes, modified, readOnly, onReplace }: UseDigitalSigning) => {
  const [open, setOpen] = useState(false);
  // Signieren dauert: Was währenddessen jemand ändert, zählt auch.
  const modifiedNow = useRef(modified);
  modifiedNow.current = modified;

  /**
   * Signiert den gespeicherten Stand. Ein signiertes PDF wird signiert, wie es geöffnet wurde: Die Engine
   * hängte ihre Änderungen an, und die Signaturen deckten die nicht ab; signPdf hängt die nächste als
   * inkrementelles Update an.
   */
  const signHere = async (pdfEditor: PdfEditor, request: SigningRequest): Promise<SignedHere> => {
    const { checkSignatures, readIdentity, sha256Hex, signPdf } = await loadPdfSign();
    const alreadySigned = (await checkSignatures(bytes)).length > 0;
    if (alreadySigned && modifiedNow.current)
      return { ok: false, problem: m.use_digital_signing_signed_changed() };
    const identity = await readIdentity(request.certificate, request.password);
    if (!identity.ok) return { ok: false, problem: sayRefusal(identity) };
    const pdf = alreadySigned ? bytes : (await pdfEditor.save()).bytes;
    const signed = await signPdf(pdf, identity.value, {
      date: new Date(),
      ...(request.reason ? { reason: request.reason } : {}),
      ...(request.location ? { location: request.location } : {}),
    });
    if (!signed.ok) return { ok: false, problem: sayRefusal(signed) };
    // Was andere speichern, weiß dieser Tab ohne Verbindung und während des Hochladens nicht: Das prüft der Server.
    return { ok: true, value: signed.value, over: alreadySigned ? await sha256Hex(bytes) : undefined };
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
      // Direkt vor dem Speichern: Signieren dauert.
      if (signed.over !== undefined && modifiedNow.current) return m.use_digital_signing_signed_changed();
      await onReplace(signed.value, signed.over);
      return null;
    } catch (error) {
      if (isApiFailure(error) && error.error.code === "changed_since")
        return m.use_digital_signing_signed_changed();
      return m.use_digital_signing_save_failed({ error: messageOf(error) });
    }
  };

  return {
    start: onReplace && !readOnly ? () => setOpen(true) : null,
    dialog: <DigitalSignatureDialog open={open} onClose={() => setOpen(false)} onSign={sign} />,
  };
};
