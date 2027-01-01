import { hasUnsavedChanges, type PdfEditor } from "@schreibzeug/editor-core";
import { useState } from "react";
import { isChangedSince, messageOf } from "../api/client";
import { sayRefusal } from "../api/errors";
import type { MadeFrom } from "../api/files";
import { m } from "../paraglide/messages";
import { DigitalSignatureDialog, loadPdfSign, type SigningRequest } from "./digital-signature";
import { inEditor } from "./in-editor";
import type { EditorViewProps, OnReplace } from "./props";

type UseDigitalSigning = {
  editor: PdfEditor | null;
  /** Das PDF, wie es geöffnet wurde. */
  bytes: Uint8Array;
  readOnly: boolean;
  /** Speichert das offene PDF; false, wenn es nicht gelang. */
  save: () => Promise<unknown>;
  loadNewest: EditorViewProps["loadNewest"];
  /** Speichert das PDF als neueste Version und öffnet sie (die Bearbeiten-Seite). */
  onReplace: OnReplace | undefined;
};

type SignedHere = { ok: true; value: Uint8Array; from: MadeFrom } | { ok: false; problem: string };

/** „Digital signieren …“: der Dialog und was er tut, signieren mit dem Zertifikat der Person. */
export const useDigitalSigning = (props: UseDigitalSigning) => {
  const { editor, bytes, readOnly, save, loadNewest, onReplace } = props;
  const [open, setOpen] = useState(false);

  /**
   * Was signiert wird. Ein schon signiertes PDF, wie es gespeichert ist: Die Engine schriebe es neu oder hängte ihre
   * Änderungen an, und die nächste Signatur kommt als eigenes inkrementelles Update dahinter (signPdf). Was andere
   * speichern, weiß dieser Tab ohne Verbindung und während des Hochladens nicht: Das prüft der Server mit `from`.
   */
  const contentOf = async (pdfEditor: PdfEditor): Promise<SignedHere> => {
    const { checkSignatures, sha256Hex } = await loadPdfSign();
    if (!loadNewest || checkSignatures(bytes).length === 0) {
      const { bytes: value, session } = await pdfEditor.save();
      return { ok: true, value, from: { session } };
    }
    if (hasUnsavedChanges(pdfEditor.store.get())) await save();
    const { session } = await pdfEditor.save();
    if (hasUnsavedChanges(pdfEditor.store.get())) return { ok: false, problem: m.errors_not_all_saved() };
    const value = await loadNewest();
    return { ok: true, value, from: { session, over: await sha256Hex(value) } };
  };

  const signHere = async (pdfEditor: PdfEditor, request: SigningRequest): Promise<SignedHere> => {
    const { readIdentity, signPdf } = await loadPdfSign();
    const identity = await readIdentity(request.certificate, request.password);
    if (!identity.ok) return { ok: false, problem: sayRefusal(identity) };
    const content = await contentOf(pdfEditor);
    if (!content.ok) return content;
    const signed = await signPdf(content.value, identity.value, {
      date: new Date(),
      ...(request.reason ? { reason: request.reason } : {}),
      ...(request.location ? { location: request.location } : {}),
    });
    return signed.ok ? { ...content, value: signed.value } : { ok: false, problem: sayRefusal(signed) };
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
      await onReplace(signed.value, signed.from);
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
