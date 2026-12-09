import type { PdfEditor, Stroke } from "@schreibzeug/editor-core";
import type { Signing } from "@schreibzeug/files-api";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { Brand } from "../account/brand";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { SignatureDialog } from "../editor/signature-dialog";
import { formatDay } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { DeclineDialog } from "./decline-dialog";
import { GuestPdf } from "./guest-pdf";

type Done = { kind: "signed" | "declined"; signing: Signing };

const alertClass = "m-0 text-sm text-red-600 dark:text-red-400";

/**
 * Die Seite hinter einem Link zum Unterschreiben, ohne Konto und ohne Anmeldung: wer bittet, welches
 * PDF, wo die eigenen Felder liegen, das PDF selbst, und Unterschreiben oder Ablehnen. Danach gilt der
 * Link nicht mehr; was die Seite dann sagt, steht nur noch in ihr.
 */
export const SignPage = ({ token }: { token: string }) => {
  const { signing: api } = useFiles();
  const signing = useQuery({ queryKey: ["signing", token], queryFn: () => api.read(token), retry: false });
  const content = useQuery({
    queryKey: ["signing", token, "content"],
    queryFn: () => api.content(token),
    enabled: signing.isSuccess,
    retry: false,
  });
  const [done, setDone] = useState<Done | null>(null);
  const [editor, setEditor] = useState<PdfEditor | null>(null);
  const onReady = useCallback((opened: PdfEditor | null) => setEditor(opened), []);

  if (!signing.data || done) {
    return (
      <main className="flex min-h-full items-center justify-center p-4">
        <div className="flex w-full max-w-sm flex-col gap-6">
          <Brand />
          <h1 className="m-0 text-xl font-semibold">{m.sign_page_title()}</h1>
          {signing.isPending && (
            <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.sign_page_loading()}</p>
          )}
          {signing.isError && !done && (
            <p role="alert" className={alertClass}>
              {messageOf(signing.error)}
            </p>
          )}
          {done && <DoneNote done={done} />}
        </div>
      </main>
    );
  }
  const current = signing.data;
  return (
    <main className="flex h-full flex-col md:flex-row">
      <aside className="flex flex-col gap-5 overflow-y-auto border-b border-[var(--border)] p-4 md:w-80 md:shrink-0 md:border-r md:border-b-0 md:p-6">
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
      {content.isError && (
        <p role="alert" className={`${alertClass} p-4`}>
          {messageOf(content.error)}
        </p>
      )}
    </main>
  );
};

const DoneNote = ({ done }: { done: Done }) => (
  <p data-testid="signing-done" role="status" className="m-0 text-sm">
    {done.kind === "signed"
      ? m.sign_page_signed({ name: done.signing.signerName })
      : m.sign_page_declined({ requester: done.signing.requesterName })}
  </p>
);

type SignPanelProps = {
  token: string;
  signing: Signing;
  editor: PdfEditor | null;
  onSigned: () => void;
  onDeclined: () => void;
};

const SignPanel = ({ token, signing, editor, onSigned, onDeclined }: SignPanelProps) => {
  const { signing: api } = useFiles();
  const [dialog, setDialog] = useState<"sign" | "decline" | null>(null);
  const sign = useMutation({
    mutationFn: (strokes: Stroke[]) => api.sign(token, strokes),
    onSuccess: onSigned,
  });
  const decline = useMutation({
    mutationFn: (reason: string) => api.decline(token, reason),
    onSuccess: onDeclined,
  });
  const pages = [...new Set(signing.fields.map((field) => field.page))].sort((a, b) => a - b);
  const busy = sign.isPending || decline.isPending;
  const failure = sign.error ?? decline.error;

  return (
    <>
      <div className="flex flex-col gap-1">
        <p className="m-0 text-sm" data-testid="signing-request">
          {m.sign_page_request({ requester: signing.requesterName, name: signing.fileName })}
        </p>
        <p className="m-0 text-xs text-[var(--muted-foreground)]">
          {m.sign_page_valid_until({ date: formatDay(signing.expiresAt) })}
        </p>
      </div>
      <div className="flex flex-col gap-2" data-testid="signing-fields">
        <p className="m-0 text-sm">{m.sign_page_fields()}</p>
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {pages.map((page) => (
            <li key={page}>
              <Button
                variant="outline"
                disabled={!editor}
                aria-label={m.sign_page_show_page({ page: String(page + 1) })}
                onClick={() => editor?.pages.goTo(page)}
              >
                {m.sign_page_page({ page: String(page + 1) })}
              </Button>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-col gap-2">
        <Button variant="primary" disabled={busy} onClick={() => setDialog("sign")}>
          {m.sign_page_sign()}
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => setDialog("decline")}>
          {m.sign_page_decline()}
        </Button>
        {busy && <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.sign_page_sending()}</p>}
        {failure && (
          <p role="alert" className={alertClass}>
            {messageOf(failure)}
          </p>
        )}
      </div>
      <p className="m-0 text-xs text-[var(--muted-foreground)]">{m.sign_page_level()}</p>
      <SignatureDialog
        open={dialog === "sign"}
        onClose={() => setDialog(null)}
        onInsert={(strokes) => sign.mutate(strokes)}
        intro={m.sign_page_pad_intro()}
        action={m.sign_page_sign_and_finish()}
      />
      <DeclineDialog
        open={dialog === "decline"}
        requester={signing.requesterName}
        onClose={() => setDialog(null)}
        onDecline={(reason) => {
          setDialog(null);
          decline.mutate(reason);
        }}
      />
    </>
  );
};
