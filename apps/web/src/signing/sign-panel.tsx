import type { PdfEditor, Stroke } from "@schreibzeug/editor-core";
import type { Signing } from "@schreibzeug/files-api";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Clock } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useFiles } from "../api/context";
import { SignatureDialog } from "../editor/signature-dialog";
import { formatDay } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { DeclineDialog } from "./decline-dialog";
import { reasonForSigner, sayToSigner } from "./guest-failure";
import { useLostAnswer } from "./lost-answer";

type SignPanelProps = {
  token: string;
  signing: Signing;
  /** Die Ansicht des PDFs; bis sie offen ist, lässt sich nicht unterschreiben. */
  editor: PdfEditor | null;
  onSigned: () => void;
  onDeclined: () => void;
};

/** So lange heißt es nur, dass gesendet wird; danach steht da, woran man ist, und ein gesperrter Dialog gibt frei. */
const ANSWER_WITHIN_MS = 30_000;

/** Ob etwas schon länger unterwegs ist, als man ohne Auskunft warten soll. */
const useOverdue = (pending: boolean): boolean => {
  const [overdue, setOverdue] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setOverdue(true), ANSWER_WITHIN_MS);
    return () => {
      clearTimeout(timer);
      setOverdue(false);
    };
  }, [pending]);
  return overdue;
};

/** Das Unterschreiben: `start` sendet nur einmal, solange keine Antwort da ist. */
const useSign = (token: string, onSigned: () => void) => {
  const { signing: api } = useFiles();
  const queryClient = useQueryClient();
  const mutationKey = ["signing", token, "sign"];
  const { sending, messageFor } = useLostAnswer(m.sign_page_connection_lost);
  const sign = useMutation({
    mutationKey,
    mutationFn: (strokes: Stroke[]) => api.sign(token, strokes),
    onSuccess: onSigned,
    ...sending,
  });
  const overdue = useOverdue(sign.isPending);
  const start = (strokes: Stroke[]) => {
    // `isMutating` gilt sofort, `isPending` erst nach dem nächsten Rendern: für den zweiten Klick zu spät.
    if (!queryClient.isMutating({ mutationKey })) sign.mutate(strokes);
  };
  return { sign, overdue, messageFor, start };
};

/** Das Ablehnen: Wie beim Unterschreiben sendet `start` nur einmal, solange keine Antwort da ist. */
const useDecline = (token: string, onDeclined: () => void) => {
  const { signing: api } = useFiles();
  const queryClient = useQueryClient();
  const mutationKey = ["signing", token, "decline"];
  const { sending, messageFor } = useLostAnswer(m.sign_page_decline_lost);
  // An der Mutation, nicht an `mutate`: Auch wenn die Person den Dialog schließt, während die Ablehnung
  // unterwegs ist, lehnt der Server ab.
  const decline = useMutation({
    mutationKey,
    mutationFn: (reason: string) => api.decline(token, reason),
    onSuccess: onDeclined,
    ...sending,
  });
  const start = (reason: string) => {
    if (!queryClient.isMutating({ mutationKey })) decline.mutate(reason);
  };
  const overdue = useOverdue(decline.isPending);
  return { decline, overdue, failure: decline.error && messageFor(decline.error), start };
};

/**
 * Der Stand auf der Seite, wenn ein Dialog vor der Antwort zuging: was noch unterwegs ist, und scheitert es
 * doch noch, warum; sonst verschwände der Hinweis ohne ein Wort. Bei offenem Dialog steht beides dort. Die
 * Live-Region bleibt immer da, sonst sagte ein Screenreader den Text nicht an (WCAG 4.1.3).
 */
const LateAnswer = ({ status, failures }: { status: string; failures: (string | null)[] }) => (
  <>
    <p role="status" className="m-0 text-sm empty:sr-only">
      {status}
    </p>
    {[...new Set(failures)].map(
      (failure) =>
        failure && (
          <p key={failure} role="alert" className="m-0 text-sm text-[var(--danger)]">
            {failure}
          </p>
        ),
    )}
  </>
);

/** Was die Person liest und tut: wer bittet, ihre Seiten, Unterschreiben oder Ablehnen, die Stufe. */
export const SignPanel = ({ token, signing, editor, onSigned, onDeclined }: SignPanelProps) => {
  const [dialog, setDialog] = useState<"sign" | "decline" | null>(null);
  const hint = useId();
  const { sign, overdue, messageFor, start } = useSign(token, onSigned);
  const {
    decline,
    overdue: declineOverdue,
    failure: declineFailure,
    start: startDecline,
  } = useDecline(token, onDeclined);
  const pages = [...new Set(signing.fields.map((field) => field.page))].sort((a, b) => a - b);
  const busy = sign.isPending || decline.isPending;
  const declining = declineOverdue ? m.sign_page_decline_no_answer() : m.sign_page_sending();
  const underWay = overdue ? m.sign_page_no_answer() : decline.isPending ? declining : "";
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
          disabled={!editor}
          // Beim Senden nicht `disabled`: Schließt der Dialog ohne Antwort, kommt der Fokus hierher zurück.
          aria-disabled={waiting || busy || undefined}
          className={busy ? "opacity-40" : ""}
          aria-describedby={waiting ? `${hint}-waiting` : undefined}
          onClick={() => {
            if (waiting || busy) return;
            // Kam der Fehler erst nach dem Schließen, steht er auf der Seite; im leeren Dialog spräche er von
            // einer Zeichnung, die weg ist. Erst nach der Prüfung: Sonst ginge verloren, was unterwegs ist.
            sign.reset();
            setDialog("sign");
          }}
        >
          {m.sign_page_sign()}
        </Button>
        <Button
          variant="outline"
          // Wie oben: Schließt der Dialog vor der Antwort, kommt der Fokus hierher zurück.
          aria-disabled={busy || undefined}
          className={busy ? "opacity-40" : ""}
          onClick={() => {
            if (!busy) setDialog("decline");
          }}
        >
          {m.sign_page_decline()}
        </Button>
        <LateAnswer
          status={dialog ? "" : underWay}
          failures={dialog ? [] : [sign.error && messageFor(sign.error, reasonForSigner), declineFailure]}
        />
      </div>
      <p className="m-0 text-xs text-[var(--muted-foreground)]">{m.sign_page_level()}</p>
      <SignatureDialog
        open={dialog === "sign"}
        onClose={() => {
          // Im Dialog gelesen, soll der Fehler nicht noch einmal auf der Seite stehen; was unterwegs ist,
          // bleibt, und die Antwort steht dann auf der Seite (LateAnswer).
          if (!sign.isPending) sign.reset();
          setDialog(null);
        }}
        onInsert={start}
        intro={m.sign_page_pad_intro()}
        action={m.sign_page_sign_and_finish()}
        remember={false}
        pending={sign.isPending}
        overdue={overdue}
        failure={sign.error && messageFor(sign.error, sayToSigner)}
      />
      <DeclineDialog
        open={dialog === "decline"}
        requester={signing.requesterName}
        pending={decline.isPending}
        failure={declineFailure}
        onClose={() => {
          // Was unterwegs ist, bleibt: Kommt keine Antwort, muss die Seite es sagen.
          if (!decline.isPending) decline.reset();
          setDialog(null);
        }}
        onDecline={startDecline}
      />
    </>
  );
};
