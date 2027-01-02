import { hasUnsavedChanges, type PdfEditor, type SavedDocument } from "@schreibzeug/editor-core";
import { useState } from "react";
import { isChangedSince, messageOf } from "../api/client";
import { sayRefusal } from "../api/errors";
import type { MadeFrom } from "../api/files";
import { m } from "../paraglide/messages";
import { DigitalSignatureDialog, loadPdfSign, type SigningRequest } from "./digital-signature";
import { inEditor } from "./in-editor";
import type { ReplaceWith } from "./use-document-save";

type UseDigitalSigning = {
  editor: PdfEditor | null;
  /** Das PDF, wie es geöffnet wurde. */
  bytes: Uint8Array;
  readOnly: boolean;
  /** Speichert das PDF als neueste Version und öffnet sie (die Bearbeiten-Seite). */
  onReplace: ReplaceWith | undefined;
};

type SignedHere =
  | { ok: true; value: Uint8Array; from: MadeFrom; copy: SavedDocument }
  | { ok: false; problem: string };

/** „Digital signieren …“: der Dialog und was er tut, signieren mit dem Zertifikat der Person. */
export const useDigitalSigning = ({ editor, bytes, readOnly, onReplace }: UseDigitalSigning) => {
  const [open, setOpen] = useState(false);

  /**
   * Signiert, was der Editor zeigt: Ein schon signiertes PDF lässt er ohne Änderung, wie es ist, und hängt Änderungen
   * sonst an (editor-core pdf-saving.ts). Was andere speichern, weiß dieser Tab ohne Verbindung und während des
   * Hochladens nicht: Das prüft der Server mit `from`. Ist noch alles wie geöffnet, auch mit dem Hash, denn was ein
   * anderes Programm in den Ordner der Desktop-App schreibt, kennt die Sitzung nicht.
   */
  const signHere = async (pdfEditor: PdfEditor, request: SigningRequest): Promise<SignedHere> => {
    const { readIdentity, sha256Hex, signPdf } = await loadPdfSign();
    const identity = await readIdentity(request.certificate, request.password);
    if (!identity.ok) return { ok: false, problem: sayRefusal(identity) };
    const copy = await pdfEditor.save();
    const { bytes: pdf, session } = copy;
    const isOpened = pdf === bytes && !hasUnsavedChanges(pdfEditor.store.get());
    const signed = await signPdf(pdf, identity.value, {
      date: new Date(),
      ...(request.reason ? { reason: request.reason } : {}),
      ...(request.location ? { location: request.location } : {}),
    });
    if (!signed.ok) return { ok: false, problem: sayRefusal(signed) };
    return {
      ok: true,
      value: signed.value,
      from: { session, over: isOpened ? await sha256Hex(bytes) : undefined },
      copy,
    };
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
      await onReplace(signed.value, signed.from, signed.copy);
      return null;
    } catch (error) {
      if (isChangedSince(error)) return m.use_digital_signing_changed();
      return m.use_digital_signing_save_failed({ error: messageOf(error) });
    }
  };

  return {
    start: onReplace && !readOnly ? () => setOpen(true) : null,
    dialog: <DigitalSignatureDialog open={open} onClose={() => setOpen(false)} onSign={sign} />,
  };
};
