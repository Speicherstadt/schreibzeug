import type { Signing } from "@schreibzeug/files-api";
import { m } from "../paraglide/messages";
import { FOCUS_RING_INSIDE } from "../ui/focus-ring";

/**
 * Was der Server über die Person speichert, wer es sieht und wie lange es bleibt. Das Wichtigste steht immer da;
 * die Einzelheiten klappen auf, sonst schöbe der Hinweis das PDF am Handy aus dem Bild (e2e/sign-notice.spec.ts).
 * E-Mail- und IP-Adresse nennt er nur, wo es sie gibt.
 */
export const StoredNotice = ({ signing }: { signing: Signing }) => (
  <div
    className="flex flex-col gap-1 text-xs break-words text-[var(--muted-foreground)]"
    data-testid="signing-stored"
  >
    <p className="m-0">
      {m.sign_page_stored({
        person: [
          m.sign_page_stored_name(),
          signing.hasEmail && m.sign_page_stored_email(),
          signing.logsIp && m.sign_page_stored_ip(),
        ]
          .filter(Boolean)
          .join(", "),
      })}
    </p>
    {/* Am Handy 44 px hoch zum Antippen; der Rand nimmt zurück, was davon leer aussähe, und der Ring steht innen,
        sonst liefe er durch die Zeile darüber. */}
    <details className="-mt-1 -mb-2.5 open:mb-0 md:my-0">
      <summary
        className={`cursor-pointer rounded-sm py-3.5 underline hover:text-[var(--foreground)] md:py-1 ${FOCUS_RING_INSIDE}`}
      >
        {m.sign_page_stored_more()}
      </summary>
      <div className="flex flex-col gap-1.5">
        {signing.mailed && <p className="m-0">{m.sign_page_stored_mailed()}</p>}
        <p className="m-0">
          {m.sign_page_stored_browser()} {m.sign_page_stored_reason()}
        </p>
        <p className="m-0">{m.sign_page_stored_readers()}</p>
        <p className="m-0">{m.sign_page_stored_until()}</p>
        <p className="m-0">{m.sign_page_stored_result()}</p>
      </div>
    </details>
  </div>
);
