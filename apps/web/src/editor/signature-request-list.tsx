import type { SignatureRequest, SignatureRequestStatus, SignerStatus } from "@schreibzeug/files-api";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { CopyButton } from "../files/invite-links";
import { formatDay } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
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
  onCancel: (request: SignatureRequest) => void;
  onDownload: (request: SignatureRequest) => void;
};

/**
 * Die Vorgänge der Datei, neueste zuerst: wie weit jeder ist, je Person ihr Stand und, solange sie
 * unterschreiben kann, ihr Link zum Kopieren und Weitergeben (Schreibzeug verschickt keine Mails).
 */
export const RequestList = ({ requests, onCancel, onDownload }: RequestListProps) => (
  <ul className="m-0 flex list-none flex-col gap-4 p-0" aria-label={m.signature_request_list_label()}>
    {requests.map((request) => (
      <RequestItem key={request.id} request={request} onCancel={onCancel} onDownload={onDownload} />
    ))}
  </ul>
);

type RequestItemProps = Omit<RequestListProps, "requests"> & { request: SignatureRequest };

/** Ein Vorgang; Abbrechen fragt erst nach, denn danach gilt keiner seiner Links mehr. */
const RequestItem = ({ request, onCancel, onDownload }: RequestItemProps) => {
  const [confirming, setConfirming] = useState(false);
  const open = request.status === "open";
  const turn = turnOf(request);
  return (
    <li
      data-testid="signature-request"
      className="flex flex-col gap-2 rounded-md border border-[var(--border)] p-3"
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium" data-testid="signature-request-status">
          {REQUEST_STATUS[request.status]()}
        </span>
        <span className="text-xs text-[var(--muted-foreground)]">
          {m.signature_request_list_dates({
            created: formatDay(request.createdAt),
            until: formatDay(request.expiresAt),
          })}
          {request.ordered && ` · ${m.signature_request_list_ordered()}`}
        </span>
        <span className="flex-1" />
        <Button variant="ghost" onClick={() => onDownload(request)}>
          {m.signature_request_list_download()}
        </Button>
        {open && !confirming && (
          <Button variant="ghost" onClick={() => setConfirming(true)}>
            {m.signature_request_list_cancel()}
          </Button>
        )}
      </div>
      {open && confirming && (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-[var(--muted)] p-2 text-sm">
          <span className="flex-1">{m.signature_request_list_confirm()}</span>
          <Button variant="ghost" onClick={() => setConfirming(false)}>
            {m.signature_request_list_confirm_no()}
          </Button>
          <Button variant="primary" onClick={() => onCancel(request)}>
            {m.signature_request_list_confirm_yes()}
          </Button>
        </div>
      )}
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {request.signers.map((signer, at) => (
          <li key={signer.token} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="min-w-0 truncate">
              {request.ordered && `${at + 1}. `}
              {signer.name} <span className="text-[var(--muted-foreground)]">{signer.email}</span>
            </span>
            {/* „offen“ nur, solange die Person noch unterschreiben kann. */}
            {(open || signer.status !== "pending") && (
              <span className={`text-xs ${at === turn ? "font-medium" : "text-[var(--muted-foreground)]"}`}>
                {turn === null || signer.status !== "pending"
                  ? SIGNER_STATUS[signer.status]()
                  : at === turn
                    ? m.signature_request_list_turn()
                    : m.signature_request_list_waiting()}
              </span>
            )}
            <span className="flex-1" />
            {open && signer.status === "pending" && (
              <>
                <input
                  readOnly
                  value={signUrl(signer.token)}
                  aria-label={m.signature_request_list_link({ name: signer.name })}
                  data-sign-link={signer.token}
                  className="h-8 w-56 min-w-0 max-w-full rounded-md border border-[var(--border)] bg-[var(--muted)] px-2 font-mono text-xs"
                  onFocus={(event) => event.currentTarget.select()}
                />
                <CopyButton url={signUrl(signer.token)} />
              </>
            )}
          </li>
        ))}
      </ul>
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
