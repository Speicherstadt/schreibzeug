import type { PdfEditor } from "@schreibzeug/editor-core";
import type { Signing } from "@schreibzeug/files-api";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { Brand } from "../account/brand";
import { isApiFailure, messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { m } from "../paraglide/messages";
import { GuestPdf } from "./guest-pdf";
import { SignPanel } from "./sign-panel";

const alertClass = "m-0 text-sm text-red-600 dark:text-red-400";

export type Done = { kind: "signed" | "declined"; signing: Signing };

/** Der Titel des Tabs, solange die Seite offen ist. */
const useDocumentTitle = (title: string) => {
  useEffect(() => {
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
};

/**
 * Die Seite hinter einem Link zum Unterschreiben, ohne Konto und ohne Anmeldung: wer bittet, welches
 * PDF, wo die eigenen Felder liegen, das PDF selbst, und Unterschreiben oder Ablehnen. Danach gilt der
 * Link nicht mehr; was die Seite dann sagt, steht nur noch in ihr.
 */
export const SignPage = ({ token }: { token: string }) => {
  const { signing: api } = useFiles();
  // Einmal gelesen: Neue Bytes öffneten das PDF in der Engine neu (beim Wechsel zurück in den Tab).
  const signing = useQuery({
    queryKey: ["signing", token],
    queryFn: () => api.read(token),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const content = useQuery({
    queryKey: ["signing", token, "content"],
    queryFn: () => api.content(token),
    enabled: signing.isSuccess,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const [done, setDone] = useState<Done | null>(null);
  const [editor, setEditor] = useState<PdfEditor | null>(null);
  const onReady = useCallback((opened: PdfEditor | null) => setEditor(opened), []);
  // Der Tab sagt, was die Seite sagt: auch „Unterschrieben“ oder „Link nicht gültig“.
  useDocumentTitle(titleOf(done, signing.error));

  if (!signing.data || done)
    return <EndPage done={done} failure={signing.error} pending={signing.isPending} />;
  const current = signing.data;
  return (
    <main className="flex min-h-full flex-col md:h-full md:flex-row">
      <aside className="flex flex-col gap-5 border-b border-[var(--border)] p-4 md:w-80 md:shrink-0 md:overflow-y-auto md:border-r md:border-b-0 md:p-6">
        <Brand />
        <h1 className="m-0 text-xl font-semibold">{m.sign_page_title()}</h1>
        <SignPanel
          token={token}
          signing={current}
          editor={editor}
          onSigned={() => setDone({ kind: "signed", signing: current })}
          onDeclined={() => setDone({ kind: "declined", signing: current })}
        />
      </aside>
      {content.data && (
        <GuestPdf
          name={current.fileName}
          bytes={content.data}
          signerName={current.signerName}
          onReady={onReady}
        />
      )}
      {content.isPending && (
        <p className="m-0 flex-1 p-4 text-sm text-[var(--muted-foreground)]">{m.guest_pdf_loading()}</p>
      )}
      {content.isError && (
        <p role="alert" className={`${alertClass} p-4`}>
          {messageOf(content.error)}
        </p>
      )}
    </main>
  );
};

/** Ein Link, der nicht gilt: 404 vom Server, gleich aus welchem Grund. */
const isInvalidLink = (failure: unknown) => isApiFailure(failure) && failure.status === 404;

const titleOf = (done: Done | null, failure: unknown): string => {
  if (done) return done.kind === "signed" ? m.sign_page_signed_title() : m.sign_page_declined_title();
  return isInvalidLink(failure) ? m.sign_page_invalid_title() : m.sign_page_title();
};

/**
 * Laden, ein Link, der nicht gilt, und das Ende: schmal in der Mitte, wie die Seite einer Einladung.
 * Am Ende bekommt die Überschrift den Fokus, damit ein Screenreader sagt, was geschehen ist.
 */
const EndPage = ({ done, failure, pending }: { done: Done | null; failure: unknown; pending: boolean }) => {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (done) heading.current?.focus();
  }, [done]);
  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Brand />
        <h1 ref={heading} tabIndex={-1} className="m-0 text-xl font-semibold outline-none">
          {titleOf(done, failure)}
        </h1>
        {pending && <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.sign_page_loading()}</p>}
        {failure && !done ? (
          <div className="flex flex-col gap-2">
            <p role="alert" className={alertClass}>
              {messageOf(failure)}
            </p>
            {isInvalidLink(failure) && <p className="m-0 text-sm">{m.sign_page_invalid_hint()}</p>}
          </div>
        ) : null}
        {done && <DoneNote done={done} />}
      </div>
    </main>
  );
};

const DoneNote = ({ done }: { done: Done }) => (
  <div className="flex flex-col gap-2">
    <p data-testid="signing-done" className="m-0 text-sm">
      {done.kind === "signed"
        ? m.sign_page_signed({ name: done.signing.signerName })
        : m.sign_page_declined({ requester: done.signing.requesterName })}
    </p>
    {done.kind === "signed" && (
      <p className="m-0 text-sm text-[var(--muted-foreground)]">
        {m.sign_page_signed_next({ requester: done.signing.requesterName })}
      </p>
    )}
  </div>
);
