import type { SignatureRequest, SignatureRequestStatus, SignerStatus } from "@schreibzeug/files-api";
import { Link } from "@tanstack/react-router";
import { TabletSmartphone } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { CopyButton } from "../files/invite-links";
import { formatDay } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button, buttonClass } from "../ui/button";
import { useFocusLater } from "../ui/use-focus-later";
import { turnOf } from "./signature-fields";

/** Wohin der Link führt: die Seite zum Unterschreiben dieser App (router.tsx /sign/$token). */
export const signUrl = (token: string): string => `${window.location.origin}/sign/${token}`;

const REQUEST_STATUS: Record<SignatureRequestStatus, () => string> = {
  open: m.signature_request_list_open,
  completed: m.signature_request_list_completed,
  declined: m.signature_request_list_declined,
  cancelled: m.signature_request_list_cancelled,
  expired: m.signature_request_list_expired,
};
const SIGNER_STATUS: Record<SignerStatus, () => string> = {
  pending: m.signature_request_list_pending,
  signed: m.signature_request_list_signed,
  declined: m.signature_request_list_signer_declined,
};

export type RequestListProps = {
  requests: SignatureRequest[];
  /** Der Vorgang, dessen Abbruch oder Download gerade unterwegs ist. */
  cancelling: string | null;
  downloading: string | null;
  onCancel: (request: SignatureRequest) => void;
  onDownload: (request: SignatureRequest) => void;
  /** Ein Link wurde kopiert (oder nicht): für die Live-Region des Dialogs. */
  onCopied: (name: string, copied: boolean) => void;
};

/**
 * Die Vorgänge der Datei, neueste zuerst: wie weit jeder ist, je Person ihr Stand und, solange sie
 * unterschreiben kann, ihr Link zum Kopieren und Weitergeben (Schreibzeug verschickt keine Mails).
 */
export const RequestList = ({ requests, ...actions }: RequestListProps) => (
  <ul className="m-0 flex list-none flex-col gap-4 p-0" aria-label={m.signature_request_list_label()}>
    {requests.map((request) => (
      <RequestItem key={request.id} request={request} {...actions} />
    ))}
  </ul>
);

type RequestItemProps = Omit<RequestListProps, "requests"> & { request: SignatureRequest };

/** Ein Vorgang; Abbrechen fragt erst nach, denn danach gilt keiner seiner Links mehr. */
const RequestItem = ({
  request,
  cancelling,
  downloading,
  onCancel,
  onDownload,
  onCopied,
}: RequestItemProps) => {
  const open = request.status === "open";
  const turn = turnOf(request);
  const busy = downloading === request.id;
  const [confirming, setConfirming] = useState(false);
  const focusLater = useFocusLater();
  const trigger = useRef<HTMLButtonElement>(null);
  const no = useRef<HTMLButtonElement>(null);
  return (
    <li
      data-testid="signature-request"
      className="flex flex-col gap-2 rounded-md border border-[var(--border)] p-3"
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <RequestState request={request} />
        <span className="flex-1" />
        {/* Nicht `disabled` beim Laden: sonst fiele der Fokus auf die Seite. */}
        <Button
          variant="ghost"
          aria-disabled={busy || undefined}
          onClick={() => {
            if (!busy) onDownload(request);
          }}
        >
          {busy ? m.signature_request_list_downloading() : m.signature_request_list_download()}
        </Button>
        {open && !confirming && (
          <Button
            ref={trigger}
            variant="ghost"
            onClick={() => {
              setConfirming(true);
              focusLater(() => no.current);
            }}
          >
            {m.signature_request_list_cancel()}
          </Button>
        )}
      </div>
      {open && confirming && (
        <ConfirmCancel
          no={no}
          pending={cancelling === request.id}
          onNo={() => {
            setConfirming(false);
            focusLater(() => trigger.current);
          }}
          onYes={() => onCancel(request)}
        />
      )}
      {/* Der Reihe nach eine nummerierte Liste: Ein Screenreader sagt dann „1 von 3“ (WCAG 1.3.1). */}
      <People ordered={request.ordered}>
        {request.signers.map((signer, at) => (
          <SignerItem
            key={signer.token}
            signer={signer}
            number={request.ordered ? at + 1 : null}
            turn={turn === null ? null : at === turn}
            open={open}
            onCopied={onCopied}
          />
        ))}
      </People>
      {request.resultFileId && (
        <Link
          to="/edit/$fileId"
          params={{ fileId: request.resultFileId }}
          className="self-start text-sm underline underline-offset-2 hover:text-[var(--muted-foreground)]"
        >
          {m.signature_request_list_result()}
        </Link>
      )}
    </li>
  );
};

/**
 * Stand und Daten des Vorgangs. Nach dem Abbruch geht der Fokus hierher (`tabIndex -1`): Der Knopf,
 * der ihn hatte, ist dann weg.
 */
const RequestState = ({ request }: { request: SignatureRequest }) => {
  const state = useRef<HTMLSpanElement>(null);
  const wasOpen = useRef(request.status === "open");
  useEffect(() => {
    // Der Knopf, der den Fokus hatte, ist mit dem Abbruch verschwunden; dann steht er hier.
    const lost = !document.activeElement || document.activeElement === document.body;
    if (wasOpen.current && request.status === "cancelled" && lost) state.current?.focus();
    wasOpen.current = request.status === "open";
  }, [request.status]);
  // Ein Vorgang, der nicht mehr läuft, hat keine Frist mehr, die zählt.
  const dates =
    request.status === "open" || request.status === "expired"
      ? m.signature_request_list_dates({
          created: formatDay(request.createdAt),
          until: formatDay(request.expiresAt),
        })
      : m.signature_request_list_created_on({ created: formatDay(request.createdAt) });
  return (
    <>
      <span
        ref={state}
        tabIndex={-1}
        className="font-medium outline-none"
        data-testid="signature-request-status"
      >
        {REQUEST_STATUS[request.status]()}
      </span>
      <span className="text-xs text-[var(--muted-foreground)]">
        {dates}
        {request.ordered && ` · ${m.signature_request_list_ordered()}`}
      </span>
    </>
  );
};

/**
 * Die Rückfrage vor dem Abbruch, mit dem Fokus auf „Nein“ (RequestItem). „Ja, abbrechen“ ist keine
 * zweite Hauptaktion und nimmt keinen zweiten Klick, solange der Abbruch unterwegs ist.
 */
const ConfirmCancel = ({
  no,
  pending,
  onNo,
  onYes,
}: {
  no: RefObject<HTMLButtonElement | null>;
  pending: boolean;
  onNo: () => void;
  onYes: () => void;
}) => (
  <div className="flex flex-col gap-2 rounded-md bg-[var(--muted)] p-2 text-sm sm:flex-row sm:items-center">
    <span className="flex-1">{m.signature_request_list_confirm()}</span>
    <div className="flex justify-end gap-2">
      <Button ref={no} variant="ghost" onClick={onNo}>
        {m.signature_request_list_confirm_no()}
      </Button>
      <Button
        variant="outline"
        className="text-red-700 dark:text-red-400"
        aria-disabled={pending || undefined}
        onClick={() => {
          if (!pending) onYes();
        }}
      >
        {m.signature_request_list_confirm_yes()}
      </Button>
    </div>
  </div>
);

const People = ({ ordered, children }: { ordered: boolean; children: ReactNode }) =>
  ordered ? (
    <ol className="m-0 flex list-none flex-col gap-2 p-0">{children}</ol>
  ) : (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">{children}</ul>
  );

/**
 * Eine Person: Name und Stand in einer Zeile, darunter ihr Link mit dem Knopf zum Kopieren daneben
 * und „An diesem Gerät unterschreiben“ (docs/pdf.md, „Signing on this device“).
 */
const SignerItem = ({
  signer,
  number,
  turn,
  open,
  onCopied,
}: {
  signer: SignatureRequest["signers"][number];
  /** Der Reihe nach: die Stelle der Person; sonst null. */
  number: number | null;
  /** Der Reihe nach und offen: ob sie an der Reihe ist; sonst null. */
  turn: boolean | null;
  open: boolean;
  onCopied: RequestListProps["onCopied"];
}) => {
  const pending = open && signer.status === "pending";
  return (
    <li className="flex flex-col gap-1 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <span className="min-w-0 truncate">
          {number !== null && `${number}. `}
          {signer.name} <span className="text-[var(--muted-foreground)]">{signer.email}</span>
        </span>
        {/* „offen“ nur, solange die Person noch unterschreiben kann. */}
        {(open || signer.status !== "pending") && (
          <span className={`text-xs ${turn ? "font-medium" : "text-[var(--muted-foreground)]"}`}>
            {turn === null || signer.status !== "pending"
              ? SIGNER_STATUS[signer.status]()
              : turn
                ? m.signature_request_list_turn()
                : m.signature_request_list_waiting()}
          </span>
        )}
      </span>
      <span className="hidden flex-1 sm:block" />
      {pending && (
        <span className="flex min-w-0 items-center gap-1">
          <input
            readOnly
            value={signUrl(signer.token)}
            aria-label={m.signature_request_list_link({ name: signer.name })}
            data-sign-link={signer.token}
            className="h-8 min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--muted)] px-2 font-mono text-xs sm:w-56 sm:flex-none"
            onFocus={(event) => event.currentTarget.select()}
          />
          <CopyButton
            url={signUrl(signer.token)}
            label={m.signature_request_list_copy({ name: signer.name })}
            onCopied={(copied) => onCopied(signer.name, copied)}
          />
        </span>
      )}
      {/* Wer der Reihe nach noch wartet, könnte an diesem Gerät nur lesen, dass er wartet. */}
      {pending && turn !== false && <SignHere signer={signer} />}
    </li>
  );
};

/**
 * Die Seite des Links in einem neuen Tab, um das Gerät der Person zu geben, die vor Ort unterschreibt
 * (issue #106): Sie sieht dort nur das PDF zum Lesen und Unterschreiben, nicht den Editor; wer das
 * Gerät zurückbekommt, schließt den Tab. Ein Link, kein Knopf: Er führt zu einer Seite.
 */
const SignHere = ({ signer }: { signer: SignatureRequest["signers"][number] }) => (
  <a
    href={signUrl(signer.token)}
    target="_blank"
    rel="noopener"
    aria-label={m.signature_request_list_here_label({ name: signer.name })}
    className={`${buttonClass("ghost")} self-start`}
  >
    <TabletSmartphone size={15} aria-hidden />
    {m.signature_request_list_here()}
  </a>
);
