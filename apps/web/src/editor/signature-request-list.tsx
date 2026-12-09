import type { SignatureRequest, SignatureRequestStatus, SignerStatus } from "@schreibzeug/files-api";
import { Link } from "@tanstack/react-router";
import { CopyButton } from "../files/invite-links";
import { formatDay } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";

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
      <li
        key={request.id}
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
          </span>
          <span className="flex-1" />
          <Button variant="ghost" onClick={() => onDownload(request)}>
            {m.signature_request_list_download()}
          </Button>
          {request.status === "open" && (
            <Button variant="outline" onClick={() => onCancel(request)}>
              {m.signature_request_list_cancel()}
            </Button>
          )}
        </div>
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {request.signers.map((signer) => (
            <li key={signer.token} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-0 truncate">
                {signer.name} <span className="text-[var(--muted-foreground)]">{signer.email}</span>
              </span>
              <span className="text-xs text-[var(--muted-foreground)]">{SIGNER_STATUS[signer.status]()}</span>
              <span className="flex-1" />
              {request.status === "open" && signer.status === "pending" && (
                <>
                  <input
                    readOnly
                    value={signUrl(signer.token)}
                    aria-label={m.signature_request_list_link({ name: signer.name })}
                    data-sign-link={signer.token}
                    className="h-8 w-56 min-w-0 rounded-md border border-[var(--border)] bg-[var(--muted)] px-2 font-mono text-xs"
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  <CopyButton url={signUrl(signer.token)} />
                </>
              )}
            </li>
          ))}
        </ul>
        {request.resultFileId && (
          <Link to="/edit/$fileId" params={{ fileId: request.resultFileId }} className="text-sm">
            {m.signature_request_list_result()}
          </Link>
        )}
      </li>
    ))}
  </ul>
);
