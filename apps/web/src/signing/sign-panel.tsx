import type { PdfEditor, Stroke } from "@schreibzeug/editor-core";
import type { Signing } from "@schreibzeug/files-api";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Clock } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { isApiFailure, messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { SignatureDialog } from "../editor/signature-dialog";
import { formatDay } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { DeclineDialog } from "./decline-dialog";

type SignPanelProps = {
  token: string;
  signing: Signing;
  /** Die Ansicht des PDFs; bis sie offen ist, lässt sich nicht unterschreiben. */
  editor: PdfEditor | null;
  onSigned: () => void;
  onDeclined: () => void;
};

/** So lange wartet der Dialog gesperrt auf die Antwort; danach sagt er, woran man ist, und gibt frei. */
const ANSWER_WITHIN_MS = 30_000;

/**
 * `overdue`: Was unterwegs ist, braucht länger, als man gesperrt warten soll. `unsure`: Das kam auf dieser
 * Seite schon vor. Auch wenn ein neuer Versuch gleich scheitert, kann der alte noch gelungen sein.
 */
const useOverdue = ({ isPending, submittedAt }: { isPending: boolean; submittedAt: number }) => {
  const [late, setLate] = useState<number | null>(null);
  useEffect(() => {
    if (!isPending) return;
    const timer = setTimeout(() => setLate(submittedAt), ANSWER_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [isPending, submittedAt]);
  return { overdue: isPending && late === submittedAt, unsure: late !== null };
};

/** Ob niemand sagt, was aus der Anfrage wurde: Die Verbindung riss ab, oder ein Proxy gab das Warten auf. */
const isLost = (error: Error): boolean => !isApiFailure(error) || error.status === 504;

/** Der Hinweis, dass die Unterschrift gesetzt sein kann, darf mit der Fehlermeldung nicht verschwinden. */
const failureOf = (error: Error, unsure: boolean): string =>
  unsure && isLost(error) ? m.sign_page_connection_lost() : messageOf(error);

/** Das Unterschreiben: `start` sendet nur einmal, solange keine Antwort da ist. */
const useSign = (token: string, onSigned: () => void) => {
  const { signing: api } = useFiles();
  const queryClient = useQueryClient();
  const mutationKey = ["signing", token, "sign"];
  const sign = useMutation({
    mutationKey,
    mutationFn: (strokes: Stroke[]) => api.sign(token, strokes),
    onSuccess: onSigned,
    // Ohne Netz gleich scheitern: Sonst wartet die Mutation, der Dialog bleibt gesperrt, und unterschrieben
    // würde von selbst, sobald das Netz wieder da ist (TanStack Query, Network Mode).
    networkMode: "always",
  });
  const { overdue, unsure } = useOverdue(sign);
  const start = (strokes: Stroke[]) => {
    // `isMutating` gilt sofort, `isPending` erst nach dem nächsten Rendern: für den zweiten Klick zu spät.
    if (!queryClient.isMutating({ mutationKey })) sign.mutate(strokes);
  };
  return { sign, overdue, failure: sign.error && failureOf(sign.error, unsure), start };
};

/**
 * Der Stand auf der Seite, wenn der Dialog vor der Antwort zuging: dass sie fehlt, und lehnt der Server doch
 * noch ab, warum; sonst verschwände der Hinweis ohne ein Wort. Bei offenem Dialog steht beides dort. Die
 * Live-Region bleibt immer da, sonst sagte ein Screenreader den Text nicht an (WCAG 4.1.3).
 */
const LateAnswer = ({ overdue, failure }: { overdue: boolean; failure: string | null }) => (
  <>
    <p role="status" className="m-0 text-sm empty:sr-only">
      {overdue ? m.sign_page_no_answer() : ""}
    </p>
    {failure && (
      <p role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
        {failure}
      </p>
    )}
  </>
);

/** Was die Person liest und tut: wer bittet, ihre Seiten, Unterschreiben oder Ablehnen, die Stufe. */
export const SignPanel = ({ token, signing, editor, onSigned, onDeclined }: SignPanelProps) => {
  const { signing: api } = useFiles();
  const [dialog, setDialog] = useState<"sign" | "decline" | null>(null);
  const hint = useId();
  const { sign, overdue, failure, start } = useSign(token, onSigned);
  // An der Mutation, nicht an `mutate`: Schließt die Person den Dialog, während die Ablehnung
  // unterwegs ist, hängt `reset()` sie ab, doch der Server lehnt trotzdem ab.
  const decline = useMutation({
    mutationFn: (reason: string) => api.decline(token, reason),
    onSuccess: onDeclined,
    // Ohne Netz gleich scheitern, wie beim Unterschreiben: Sonst lehnt die Seite nach „Abbrechen“ noch ab.
    networkMode: "always",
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
          disabled={!editor}
          // Beim Senden nicht `disabled`: Schließt der Dialog ohne Antwort, kommt der Fokus hierher zurück.
          aria-disabled={waiting || busy || undefined}
          className={busy ? "opacity-40" : ""}
          aria-describedby={waiting ? `${hint}-waiting` : undefined}
          onClick={() => {
            if (!waiting && !busy) setDialog("sign");
          }}
        >
          {m.sign_page_sign()}
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => setDialog("decline")}>
          {m.sign_page_decline()}
        </Button>
        <LateAnswer overdue={overdue && !dialog} failure={dialog ? null : failure} />
      </div>
      <p className="m-0 text-xs text-[var(--muted-foreground)]">{m.sign_page_level()}</p>
      <SignatureDialog
        open={dialog === "sign"}
        onClose={() => {
          // Ein alter Fehler soll beim nächsten Öffnen nicht mehr dastehen; was unterwegs ist, bleibt: Chrome
          // vor 134 schließt den Dialog trotz `locked`, dann steht die Antwort beim nächsten Öffnen darin.
          if (!sign.isPending) sign.reset();
          setDialog(null);
        }}
        onInsert={start}
        intro={m.sign_page_pad_intro()}
        action={m.sign_page_sign_and_finish()}
        remember={false}
        pending={sign.isPending}
        overdue={overdue}
        failure={failure}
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
