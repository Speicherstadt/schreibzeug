import type { Signing } from "@schreibzeug/files-api";
import { m } from "../paraglide/messages";

/**
 * Was der Server über die Person speichert, wer es sieht und wie lange es bleibt (Art. 13 DSGVO). Eine Liste,
 * weil sie am Handy schneller zu lesen ist; E-Mail- und IP-Adresse stehen nur darin, wo es sie gibt.
 */
export const StoredNotice = ({ signing }: { signing: Signing }) => (
  <div className="flex flex-col gap-1.5 text-xs text-[var(--muted-foreground)]" data-testid="signing-stored">
    <p className="m-0">{m.sign_page_stored_intro()}</p>
    <ul className="m-0 flex list-disc flex-col gap-0.5 pl-4">
      <li>
        {[
          m.sign_page_stored_name(),
          signing.hasEmail && m.sign_page_stored_email(),
          signing.logsIp && m.sign_page_stored_ip(),
        ]
          .filter(Boolean)
          .join(", ")}
      </li>
      {signing.mailed && <li>{m.sign_page_stored_mailed()}</li>}
      <li>{m.sign_page_stored_opened()}</li>
      <li>{m.sign_page_stored_answer()}</li>
    </ul>
    {signing.mailed && <p className="m-0">{m.sign_page_stored_mail_server()}</p>}
    <p className="m-0">{m.sign_page_stored_readers()}</p>
    <p className="m-0">{m.sign_page_stored_result()}</p>
  </div>
);
