import type { SignatureRequest, SignatureRequestStatus, SignerStatus } from "@schreibzeug/files-api";
import { Link } from "@tanstack/react-router";
import { ExternalLink, TabletSmartphone } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { formatDay } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button, buttonClass, PHONE_WRAPPING } from "../ui/button";
import { CopyButton } from "../ui/copy-button";
import { FOCUS_RING } from "../ui/focus-ring";
import { Input } from "../ui/input";
import { useFocusLater } from "../ui/use-focus-later";
import { turnOf } from "./signature-fields";
import { RequestLog } from "./signature-request-log";
import { MailStatus } from "./signature-request-mail";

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
  /** Ob Schreibzeug Links verschicken kann, und wohin es das gerade noch einmal tut. */
  canMail: boolean;
  mailingAgain: { id: string; at: number } | null;
  onMailAgain: (request: SignatureRequest, at: number) => void;
};

/**
 * Ob die Person an der Stelle `at` jetzt unterschreiben kann, also auch an diesem Gerät: Ihr Link
 * gilt und ging nicht per E-Mail nur an sie, und der Reihe nach ist sie an der Reihe. Wer wartet, läse
 * am Gerät nur, dass er wartet.
 */
const canSignNow = (request: SignatureRequest, at: number): boolean => {
  const turn = turnOf(request);
  const signer = request.signers[at];
  return (
    request.status === "open" &&
    signer?.status === "pending" &&
    signer.token !== null &&
    (turn === null || turn === at)
  );
};

/** Wer seinen Link per E-Mail bekam und noch unterschreiben kann. */
const awaitsMailed = ({ status, signers }: SignatureRequest): boolean =>
  status === "open" && signers.some((signer) => signer.mail !== null && signer.status === "pending");

/**
 * Die Vorgänge der Datei, neueste zuerst: wie weit jeder ist, je Person ihr Stand und, solange sie
 * unterschreiben kann, ihr Link zum Kopieren und Weitergeben oder, wenn Schreibzeug ihn verschickt, wie
 * es um die E-Mail steht.
 * Kann jemand an diesem Gerät unterschreiben, sagt ein Hinweis davor, was das Weitergeben bedeutet:
 * Der Editor bleibt im Tab dahinter offen (docs/internals/pdf-signatures.md, „Signing on this device“).
 */
export const RequestList = ({ requests, ...actions }: RequestListProps) => {
  const here = requests.some((request) => request.signers.some((_, at) => canSignNow(request, at)));
  return (
    <>
      {here && (
        <p data-testid="sign-here-hint" className="m-0 text-sm text-[var(--muted-foreground)]">
          {m.signature_request_list_here_hint()}
        </p>
      )}
      {requests.some(awaitsMailed) && (
        <p data-testid="mail-hint" className="m-0 text-sm text-[var(--muted-foreground)]">
          {m.signature_request_list_mail_hint()}
        </p>
      )}
      <ul className="m-0 flex list-none flex-col gap-4 p-0" aria-label={m.signature_request_list_label()}>
        {requests.map((request) => (
          <RequestItem key={request.id} request={request} {...actions} />
        ))}
      </ul>
    </>
  );
};

type RequestItemProps = Omit<RequestListProps, "requests"> & { request: SignatureRequest };

/** Ein Vorgang; Abbrechen fragt erst nach, denn danach gilt keiner seiner Links mehr. */
const RequestItem = ({
  request,
  cancelling,
  downloading,
  onCancel,
  onDownload,
  canMail,
  mailingAgain,
  onMailAgain,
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
        <Button variant="ghost" className={PHONE_WRAPPING} busy={busy} onClick={() => onDownload(request)}>
          {busy ? m.signature_request_list_downloading() : m.signature_request_list_download()}
        </Button>
        {open && !confirming && (
          <Button
            ref={trigger}
            variant="ghost"
            className={PHONE_WRAPPING}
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
            // biome-ignore lint/suspicious/noArrayIndexKey: Die Personen eines Vorgangs und ihre Stelle stehen fest.
            key={at}
            signer={signer}
            number={request.ordered ? at + 1 : null}
            turn={turn === null ? null : at === turn}
            open={open}
            here={canSignNow(request, at)}
            mailing={mailingAgain?.id === request.id && mailingAgain.at === at}
            onMailAgain={canMail ? () => onMailAgain(request, at) : null}
          />
        ))}
      </People>
      <ResultLink fileId={request.resultFileId} label={m.signature_request_list_result()} />
      <ResultLink fileId={request.reportFileId} label={m.signature_request_list_report()} />
      <RequestLog request={request} />
    </li>
  );
};

/** Ein Link zu einer Datei, die am Ende des Vorgangs entstand; nichts, solange es sie nicht gibt. */
const ResultLink = ({ fileId, label }: { fileId: string | null; label: string }) =>
  fileId && (
    <Link
      to="/edit/$fileId"
      params={{ fileId }}
      className="self-start text-sm underline underline-offset-2 hover:text-[var(--muted-foreground)]"
    >
      {label}
    </Link>
  );

/**
 * Stand und Daten des Vorgangs. Ändert sich der Stand (abgebrochen, jemand hat unterschrieben oder
 * abgelehnt) und verschwindet dabei der Knopf oder Link, der den Fokus hatte, geht der Fokus hierher
 * (`tabIndex -1`), nicht auf die Seite (WCAG 2.4.3).
 */
const RequestState = ({ request }: { request: SignatureRequest }) => {
  const state = useRef<HTMLSpanElement>(null);
  const settled = request.signers.filter((signer) => signer.status !== "pending").length;
  const stand = `${request.status}:${settled}`;
  const before = useRef(stand);
  useEffect(() => {
    const lost = !document.activeElement || document.activeElement === document.body;
    if (before.current !== stand && lost) state.current?.focus();
    before.current = stand;
  }, [stand]);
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
        className={`${PHONE_WRAPPING} text-[var(--danger)]`}
        busy={pending}
        onClick={onYes}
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
 * und „Hier unterschreiben lassen“ (docs/internals/pdf-signatures.md, „Signing on this device“), oder wie es
 * um ihre E-Mail steht.
 */
const SignerItem = ({
  signer,
  number,
  turn,
  open,
  here,
  mailing,
  onMailAgain,
}: {
  signer: SignatureRequest["signers"][number];
  /** Der Reihe nach: die Stelle der Person; sonst null. */
  number: number | null;
  /** Der Reihe nach und offen: ob sie an der Reihe ist; sonst null. */
  turn: boolean | null;
  open: boolean;
  /** Ob sie jetzt an diesem Gerät unterschreiben kann (`canSignNow`). */
  here: boolean;
  /** Ob gerade noch eine E-Mail an sie angefragt wird. */
  mailing: boolean;
  /** Null, wo Schreibzeug nichts verschicken kann. */
  onMailAgain: (() => void) | null;
}) => {
  const pending = open && signer.status === "pending";
  return (
    <li className="flex flex-col gap-1 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4 sm:gap-y-1">
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <span data-testid="signer" className="min-w-0 [overflow-wrap:anywhere]">
          {number !== null && `${number}. `}
          {signer.name}
          {signer.email && <span className="text-[var(--muted-foreground)]"> {signer.email}</span>}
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
      {/* Link, Kopieren und „Hier unterschreiben lassen“ als eine Gruppe, immer rechts: Bricht die
          Zeile um, rückt die ganze Gruppe nach unten, nicht nur ein Teil (Tablet-Breite). */}
      {pending && signer.mail && (
        <MailStatus name={signer.name} mail={signer.mail} mailing={mailing} onAgain={onMailAgain} />
      )}
      {pending && signer.token !== null && (
        <span className="flex min-w-0 flex-col gap-1 sm:ml-auto sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
          <span className="flex min-w-0 flex-wrap items-center gap-1">
            <Input
              readOnly
              value={signUrl(signer.token)}
              aria-label={m.signature_request_list_link({ name: signer.name })}
              data-sign-link={signer.token}
              height="sm"
              className="flex-1 sm:w-56 sm:flex-none"
              onFocus={(event) => event.currentTarget.select()}
            />
            <CopyButton
              text={signUrl(signer.token)}
              label={m.signature_request_list_copy({ name: signer.name })}
              copiedText={m.signature_request_list_copied({ name: signer.name })}
            />
          </span>
          {here && <SignHere name={signer.name} token={signer.token} />}
        </span>
      )}
      {signer.declineReason && <DeclineReason reason={signer.declineReason} />}
    </li>
  );
};

/** Mit mehr Zeilen scrollt ein Grund in seiner Fläche (max-h-50 sind zehn), sonst schöben 500 Umbrüche alles weg. */
const REASON_LINES = 10;

/** Was jemand ohne Konto schrieb: abgesetzt in einer eigenen Fläche, damit es nicht wie ein Stand der Liste aussieht. */
const DeclineReason = ({ reason }: { reason: string }) => {
  const label = useId();
  const scrolls = reason.split("\n").length > REASON_LINES;
  return (
    <div className="flex w-full flex-col gap-1 rounded-md bg-[var(--muted)] p-2 forced-colors:outline-1 forced-colors:-outline-offset-1 forced-colors:outline-[CanvasText]">
      <span id={label} className="text-xs text-[var(--muted-foreground)]">
        {m.signature_request_list_reason()}
      </span>
      <p
        dir="auto"
        data-testid="decline-reason"
        className={`m-0 [overflow-wrap:anywhere] whitespace-pre-wrap [unicode-bidi:plaintext] ${scrolls ? `max-h-50 overflow-y-auto rounded-sm ${FOCUS_RING}` : ""}`}
        {...(scrolls && { tabIndex: 0, role: "group", "aria-labelledby": label })}
      >
        {reason}
      </p>
    </div>
  );
};

/**
 * Die Seite des Links in einem neuen Tab, um das Gerät der Person zu geben, die vor Ort unterschreibt
 * (issue #106): Sie sieht dort nur das PDF zum Lesen und Unterschreiben, nicht den Editor; wer das
 * Gerät zurückbekommt, schließt den Tab. Ein Link, kein Knopf: Er führt zu einer Seite. Der Name
 * beginnt mit dem sichtbaren Text (WCAG 2.5.3); Person und neuer Tab kommen für Screenreader dazu,
 * sehend zeigt das zweite Icon den neuen Tab.
 */
const SignHere = ({ name, token }: { name: string; token: string }) => (
  <a
    href={signUrl(token)}
    target="_blank"
    rel="noopener"
    className={`${buttonClass("ghost")} ${PHONE_WRAPPING} self-start sm:self-auto`}
  >
    <TabletSmartphone size={15} aria-hidden />
    {m.signature_request_list_here()}{" "}
    <span className="sr-only">{m.signature_request_list_here_detail({ name })}</span>
    <ExternalLink size={13} aria-hidden />
  </a>
);
