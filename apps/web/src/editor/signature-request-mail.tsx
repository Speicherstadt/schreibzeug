import type { SignerMail } from "@schreibzeug/files-api";
import { m } from "../paraglide/messages";
import { Button, PHONE_WRAPPING } from "../ui/button";

const MAIL_STATUS: Record<SignerMail, () => string> = {
  planned: m.signature_request_list_mail_planned,
  sending: m.signature_request_list_mail_sending,
  sent: m.signature_request_list_mail_sent,
  failed: m.signature_request_list_mail_failed,
};

/**
 * Wie es um die E-Mail mit dem Link steht, und „Erneut senden“. Der Knopf bleibt stehen, während sie unterwegs ist:
 * Sonst verlöre, wer ihn drückt, den Fokus.
 */
export const MailStatus = ({
  name,
  mail,
  mailing,
  onAgain,
}: {
  name: string;
  mail: SignerMail;
  mailing: boolean;
  onAgain: (() => void) | null;
}) => (
  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:ml-auto">
    <span data-testid="signer-mail" className={mail === "failed" ? "text-[var(--danger)]" : ""}>
      {MAIL_STATUS[mailing ? "sending" : mail]()}
    </span>
    {onAgain && mail !== "planned" && (
      <Button
        variant="outline"
        className={PHONE_WRAPPING}
        busy={mailing || mail === "sending"}
        onClick={onAgain}
      >
        {m.signature_request_list_mail_again()}{" "}
        <span className="sr-only">{m.signature_request_list_mail_again_detail({ name })}</span>
      </Button>
    )}
  </span>
);
