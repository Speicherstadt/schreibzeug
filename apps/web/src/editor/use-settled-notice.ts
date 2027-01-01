import type { SignatureRequest } from "@schreibzeug/files-api";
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
    const news = [...signers].flatMap(([key, signer]) => {
      const was = before?.get(key);
      return (was && newsOf(was, signer)) ?? [];
    });
    if (news.length > 0) announce(news.join(" "));
  }, [requests, announce]);
};

type Signer = SignatureRequest["signers"][number];

/** Was sich an einer Person geändert hat, als Satz; null, wenn nichts davon eine Ansage wert ist. */
const newsOf = (was: Signer, { name, status, mail }: Signer): string | null => {
  if (was.status === "pending" && status === "signed") return m.signature_request_dialog_signed({ name });
  if (was.status === "pending" && status === "declined") return m.signature_request_dialog_declined({ name });
  if (was.mail === mail) return null;
  if (mail === "sent") return m.signature_request_dialog_mail_sent({ name });
  return mail === "failed" ? m.signature_request_dialog_mail_not_sent({ name }) : null;
};
