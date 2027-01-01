import type { SignatureEvent, SignatureRequest } from "@schreibzeug/files-api";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useId, useRef, useState } from "react";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { formatEventTime } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { NotLoaded } from "../ui/not-loaded";

/** Der Schlüssel der Vorgänge einer Datei; das Protokoll hängt darunter und lädt mit ihnen neu. */
export const requestsKey = (fileId: string) => ["files", "signature-requests", fileId] as const;

const EVENT: Record<SignatureEvent["kind"], (person: { name: string }) => string> = {
  created: () => m.signature_request_log_created(),
  mailed: m.signature_request_log_mailed,
  opened: m.signature_request_log_opened,
  signed: m.signature_request_log_signed,
  declined: m.signature_request_log_declined,
  cancelled: () => m.signature_request_log_cancelled(),
  expired: () => m.signature_request_log_expired(),
};

/**
 * „Protokoll“ unter einem Vorgang: wer was wann tat, mit welchem Stand des PDFs und, wenn der Server sie
 * speichert, von welcher IP-Adresse. Geladen wird es erst beim Aufklappen; sehen kann es nur, wem die Datei gehört.
 */
export const RequestLog = ({ request }: { request: SignatureRequest }) => {
  const [open, setOpen] = useState(false);
  const panel = useId();
  return (
    <div className="flex flex-col gap-2">
      <Button
        variant="ghost"
        className="self-start max-sm:h-11"
        aria-expanded={open}
        aria-controls={open ? panel : undefined}
        onClick={() => setOpen(!open)}
      >
        {open ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
        {m.signature_request_log_title()}
      </Button>
      {open && <LogPanel id={panel} request={request} />}
    </div>
  );
};

const LogPanel = ({ id, request }: { id: string; request: SignatureRequest }) => {
  const { signatureRequests: api } = useFiles();
  const shown = useRef<HTMLDivElement>(null);
  const events = useQuery({
    queryKey: [...requestsKey(request.fileId), request.id],
    queryFn: () => api.events(request.id),
    // Wie die Liste darüber: Zurück im Tab kann inzwischen jemand unterschrieben haben.
    staleTime: 0,
  });
  return (
    <div
      id={id}
      ref={shown}
      tabIndex={-1}
      data-testid="signature-request-log"
      className="flex flex-col gap-2 text-sm outline-none"
    >
      {events.isPending && (
        <NotLoaded query={events}>
          <p role="status" className="m-0 text-[var(--muted-foreground)]">
            {m.signature_request_dialog_loading()}
          </p>
        </NotLoaded>
      )}
      {events.isError && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="m-0 text-[var(--danger)]">
            {messageOf(events.error)}
          </p>
          <Button
            className="max-sm:h-11"
            busy={events.isFetching}
            onClick={() => {
              // Der Knopf verschwindet beim Laden; der Fokus bleibt im Protokoll.
              shown.current?.focus();
              void events.refetch();
            }}
          >
            {m.move_dialog_retry()}
          </Button>
        </div>
      )}
      {events.data && <Events events={events.data} />}
    </div>
  );
};

const Events = ({ events }: { events: SignatureEvent[] }) => (
  <>
    <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-label={m.signature_request_log_title()}>
      {events.map((event) => (
        <EventItem key={`${event.at} ${event.kind} ${event.signerName} ${event.byRequester}`} event={event} />
      ))}
    </ol>
    <p className="m-0 text-xs text-[var(--muted-foreground)]">
      {events.some(({ ip }) => ip) && `${m.signature_request_log_hint_ip()} `}
      {m.signature_request_log_hint()}
    </p>
  </>
);

const EventItem = ({ event }: { event: SignatureEvent }) => (
  <li className="flex flex-col gap-x-3 sm:flex-row">
    <time dateTime={event.at} className="shrink-0 text-[var(--muted-foreground)] tabular-nums sm:w-52">
      {formatEventTime(event.at)}
    </time>
    <span className="flex min-w-0 flex-col">
      <span className="break-words">
        {EVENT[event.kind]({ name: event.signerName ?? "" })}
        {event.signerName !== null && event.byRequester && ` ${m.signature_request_log_by_requester()}`}
      </span>
      {event.ip && (
        <span className="text-xs text-[var(--muted-foreground)]">
          {m.signature_request_log_ip()} <span className="font-mono break-all">{event.ip}</span>
        </span>
      )}
      {event.sha256 && (
        <span className="text-xs text-[var(--muted-foreground)]">
          {m.signature_request_log_sha256()} <span className="font-mono break-all">{event.sha256}</span>
        </span>
      )}
    </span>
  </li>
);
