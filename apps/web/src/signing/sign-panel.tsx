import type { PdfEditor, Stroke } from "@schreibzeug/editor-core";
import type { Signing } from "@schreibzeug/files-api";
import { useMutation } from "@tanstack/react-query";
import { Clock } from "lucide-react";
import { useId, useState } from "react";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { SignatureDialog } from "../editor/signature-dialog";
import { formatDay } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { DeclineDialog } from "./decline-dialog";
import { reasonForSigner, sayToSigner } from "./guest-failure";

export const alertClass = "m-0 text-sm text-red-600 dark:text-red-400";

type SignPanelProps = {
  token: string;
  signing: Signing;
  /** Die Ansicht des PDFs; bis sie offen ist, lässt sich nicht unterschreiben. */
  editor: PdfEditor | null;
  onSigned: () => void;
  onDeclined: () => void;
};

/** Was die Person liest und tut: wer bittet, ihre Seiten, Unterschreiben oder Ablehnen, die Stufe. */
export const SignPanel = ({ token, signing, editor, onSigned, onDeclined }: SignPanelProps) => {
  const { signing: api } = useFiles();
  const [dialog, setDialog] = useState<"sign" | "decline" | null>(null);
  const hint = useId();
  const sign = useMutation({
    mutationFn: (strokes: Stroke[]) => api.sign(token, strokes),
    onSuccess: onSigned,
  });
  // An der Mutation, nicht an `mutate`: Schließt die Person den Dialog, während die Ablehnung
  // unterwegs ist, hängt `reset()` sie ab, doch der Server lehnt trotzdem ab.
  const decline = useMutation({
    mutationFn: (reason: string) => api.decline(token, reason),
    onSuccess: onDeclined,
  });
  const pages = [...new Set(signing.fields.map((field) => field.page))].sort((a, b) => a - b);
  const busy = sign.isPending || decline.isPending;
  // Der Reihe nach: Erst wenn alle davor unterschrieben haben (der Server prüft das noch einmal).
  const waiting = signing.waitingFor > 0;

  return (
    <>
      <div className="flex flex-col gap-1">
        <p className="m-0 text-sm" data-testid="signing-request">
          {m.sign_page_request({ requester: signing.requesterName, name: signing.fileName })}
        </p>
        <p className="m-0 text-sm">{m.sign_page_signing_as({ name: signing.signerName })}</p>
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
                onClick={() => {
                  editor?.pages.goTo(page);
                  // Am Handy liegt das PDF unter dem Text; ohne das sähe man nicht, was der Knopf tat.
                  if (!window.matchMedia("(min-width: 768px)").matches)
                    document.querySelector("[data-testid=signing-document]")?.parentElement?.scrollIntoView();
                }}
              >
                {m.sign_page_page({ page: String(page + 1) })}
              </Button>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-col gap-2">
        {waiting && (
          <p
            id={`${hint}-waiting`}
            className="m-0 flex items-start gap-2 rounded-md bg-[var(--muted)] p-3 text-sm font-medium"
            data-testid="signing-waiting"
          >
            <Clock size={16} aria-hidden className="mt-0.5 shrink-0" />
            <span>
              {signing.waitingFor === 1
                ? m.sign_page_waiting_one({ requester: signing.requesterName })
                : m.sign_page_waiting({
                    count: String(signing.waitingFor),
                    requester: signing.requesterName,
                  })}
            </span>
          </p>
        )}
        {/* Erst unterschreiben, wenn das PDF zu sehen ist. Wer noch nicht an der Reihe ist, erreicht den
            Knopf mit der Tastatur und hört den Grund (aria-describedby); er tut dann nichts. */}
        <Button
          variant={waiting ? "outline" : "primary"}
          disabled={busy || !editor}
          aria-disabled={waiting || undefined}
          aria-describedby={waiting ? `${hint}-waiting` : undefined}
          onClick={() => {
            if (waiting) return;
            // Kam der Fehler erst nach dem Schließen, steht er noch da; er spräche im leeren Dialog von
            // einer Zeichnung, die weg ist.
            sign.reset();
            setDialog("sign");
          }}
        >
          {m.sign_page_sign()}
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => setDialog("decline")}>
          {m.sign_page_decline()}
        </Button>
        {/* Immer da, damit ein Screenreader das Senden ansagt (WCAG 4.1.3). */}
        <p role="status" className="m-0 text-sm text-[var(--muted-foreground)] empty:hidden">
          {sign.isPending ? m.sign_page_sending() : ""}
        </p>
        {sign.error && (
          <p role="alert" className={alertClass}>
            {reasonForSigner(sign.error)}
          </p>
        )}
      </div>
      <p className="m-0 text-xs text-[var(--muted-foreground)]">{m.sign_page_level()}</p>
      <SignatureDialog
        open={dialog === "sign"}
        onClose={() => {
          // Ein alter Fehler soll beim nächsten Öffnen nicht mehr dastehen; was unterwegs ist, bleibt.
          if (!sign.isPending) sign.reset();
          setDialog(null);
        }}
        onInsert={(strokes) => sign.mutate(strokes)}
        intro={m.sign_page_pad_intro()}
        action={m.sign_page_sign_and_finish()}
        remember={false}
        pending={sign.isPending}
        failure={sign.error ? sayToSigner(sign.error) : null}
      />
      <DeclineDialog
        open={dialog === "decline"}
        requester={signing.requesterName}
        pending={decline.isPending}
        failure={decline.error ? messageOf(decline.error) : null}
        onClose={() => {
          decline.reset();
          setDialog(null);
        }}
        onDecline={(reason) => decline.mutate(reason)}
      />
    </>
  );
};
