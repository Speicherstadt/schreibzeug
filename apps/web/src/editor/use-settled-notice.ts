import type { SignatureRequest, SignerMail } from "@schreibzeug/files-api";
import { useEffect, useRef } from "react";
import { m } from "../paraglide/messages";

/**
 * Sagt an, wer seit dem letzten Laden unterschrieben oder abgelehnt hat, etwa zurück aus dem Tab, in
 * dem jemand an diesem Gerät unterschrieb (docs/internals/pdf-signatures.md, „Signing on this device“), und ob eine E-Mail
 * hinausging. Beim ersten Laden nichts: Da ist der Stand nichts Neues.
 */
export const useSettledNotice = (
  requests: SignatureRequest[] | undefined,
  announce: (text: string | null) => void,
) => {
  const seen = useRef<Map<string, Signer> | null>(null);
  useEffect(() => {
    if (!requests) return;
    const signers = new Map(
      requests.flatMap(({ id, signers }) => signers.map((signer, at) => [`${id} ${at}`, signer] as const)),
    );
    const before = seen.current;
    seen.current = signers;
    const changed = [...signers].flatMap(([key, now]) => {
      const was = before?.get(key);
      return was ? [{ was, now }] : [];
    });
    const news = [...changed.flatMap(answered), ...mailed(changed)];
    if (news.length > 0) announce(news.join(" "));
  }, [requests, announce]);
};

type Signer = SignatureRequest["signers"][number];
type Change = { was: Signer; now: Signer };

/** Ob die Person inzwischen unterschrieben oder abgelehnt hat, als Satz. */
const answered = ({ was, now: { name, status } }: Change): string[] => {
  if (was.status !== "pending" || status === "pending") return [];
  return [
    status === "signed"
      ? m.signature_request_dialog_signed({ name })
      : m.signature_request_dialog_declined({ name }),
  ];
};

/** Wie E-Mails ausgingen: mehrere verschickte als Zahl, gescheiterte mit Namen, denn da ist noch etwas zu tun. */
const mailed = (changed: Change[]): string[] => {
  const became = (status: SignerMail) =>
    changed.filter(({ was, now }) => was.mail !== now.mail && now.mail === status).map(({ now }) => now.name);
  const [sent, failed] = [became("sent"), became("failed")];
  const [name = ""] = sent;
  return [
    ...(sent.length === 1 ? [m.signature_request_dialog_mail_sent({ name })] : []),
    ...(sent.length > 1 ? [m.signature_request_dialog_mails_sent({ count: String(sent.length) })] : []),
    ...(failed.length > 0 ? [m.signature_request_dialog_mail_not_sent({ name: failed.join(", ") })] : []),
  ];
};
