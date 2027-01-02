import { initialPdfState, openPdfDocument, type PdfEditor } from "@schreibzeug/editor-core";
import { useEffect, useMemo, useRef } from "react";
import { UserProvider } from "../account/context";
import type { Unopened } from "../editor/open-failure";
import type { OpenedFile } from "../editor/opened-file";
import { useEngineEditor } from "../editor/use-engine-editor";
import { m } from "../paraglide/messages";

export type GuestPdfProps = {
  name: string;
  bytes: Uint8Array;
  /** Wer es ansieht: Die Engine zeigt den Namen, ein Konto steht nicht dahinter. */
  signerName: string;
  /** Die Ansicht des PDFs, sobald es offen ist: um eine Seite zu zeigen. */
  onReady: (editor: PdfEditor | null) => void;
};

/**
 * Das PDF des Vorgangs zum Ansehen, in der Engine wie jedes PDF, aber nur lesend und ohne Sitzung:
 * keine Werkzeuge, kein Speichern, keine gemeinsame Bearbeitung.
 */
export const GuestPdf = ({ name, bytes, signerName, onReady }: GuestPdfProps) => {
  const user = useMemo(() => ({ id: "signer", name: signerName, email: "" }), [signerName]);
  return (
    <UserProvider user={user}>
      <GuestPdfFrame name={name} bytes={bytes} onReady={onReady} />
    </UserProvider>
  );
};

/** Was hilft, wenn es am PDF liegt: Ändern kann es nur, wer um die Unterschrift bittet. */
const UNOPENED: Unopened = { lead: m.guest_pdf_failed, unreadable: m.guest_pdf_unreadable };

const GuestPdfFrame = ({ name, bytes, onReady }: Omit<GuestPdfProps, "signerName">) => {
  const container = useRef<HTMLDivElement>(null);
  const file = useMemo<OpenedFile>(() => ({ name, bytes, readOnly: true }), [name, bytes]);
  const { editor, failure } = useEngineEditor(
    container,
    { file },
    "pdf",
    openPdfDocument,
    initialPdfState,
    UNOPENED,
  );
  useEffect(() => onReady(editor), [editor, onReady]);
  const status = failure ? "failed" : editor ? "ready" : "loading";
  return (
    // Am Handy hat `main` keine feste Höhe; ohne eigene greift `height: 100%` des Frames nicht (150 px, #193).
    <div className="flex h-[85svh] shrink-0 flex-col md:h-auto md:min-h-0 md:flex-1 md:shrink">
      <p
        data-testid="signing-document"
        data-status={status}
        // Ein Screenreader hört, wenn das PDF offen ist und „Unterschreiben …“ geht.
        role={failure ? "alert" : "status"}
        className={
          status === "ready"
            ? "sr-only"
            : `m-0 px-4 py-2 text-sm ${failure ? "text-[var(--danger)]" : "text-[var(--muted-foreground)]"}`
        }
      >
        {failure ? failure : status === "ready" ? m.guest_pdf_ready() : m.guest_pdf_loading()}
      </p>
      <div ref={container} className="min-h-0 flex-1 bg-[var(--muted)]" />
    </div>
  );
};
